// apps/server/src/modules/jobs/alerts/gmc-account-warning/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { gmcService } from './services/gmc';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'gmc_account_warning';
const DELAY_BETWEEN_CALLS_MS = 200;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface GmcAccount {
  merchant_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface GmcIssue {
  merchantId: string;
  clientName: string;
  websiteName: string;
  severity: 'CRITICAL' | 'HIGH' | 'LOW';
  highPriorityIssues: Array<{ title: string; detail: string; destination: string }>;
  lowPriorityIssues: Array<{ title: string; detail: string; destination: string }>;
  websiteUnclaimed: boolean;
  siteId: string;
}

async function getGmcAccounts(): Promise<GmcAccount[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      g.merchant_id,
      w.name AS website_name,
      c.name AS client_name,
      w.id AS site_id
    FROM gmc_accounts g
    JOIN websites w ON g.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    JOIN google_accounts ga ON ga.site_id = w.id
    WHERE g.merchant_id IS NOT NULL
      AND c.status = 'Active'
      AND ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
  `);

  const allAccounts = rows.map((row) => ({
    merchant_id: row.merchant_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
  }));

  return allAccounts.filter(
    (account, index, self) =>
      index === self.findIndex((a) => a.merchant_id === account.merchant_id),
  );
}

export const gmcAccountWarningHandler = async (_req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/gmc-account-warning',
    'live',
  );
  console.log(`[${new Date().toISOString()}] Starting GMC account warning check...`);

  const issues: GmcIssue[] = [];
  const errors: Array<{ merchantId: string; error: string }> = [];
  const accountResults: Array<{
    merchantId: string;
    client: string;
    website: string;
    status: string;
  }> = [];

  try {
    const slackClient = getSlackClient();

    const accountsToCheck = await getGmcAccounts();
    console.log(`📊 Found ${accountsToCheck.length} GMC accounts to check`);

    for (const account of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const status = await gmcService.getAccountStatus(account.merchant_id);

        if (!status) {
          console.log(
            `✅ OK: ${account.website_name} (${account.merchant_id}) — no account-level issues`,
          );
          accountResults.push({
            merchantId: account.merchant_id,
            client: account.client_name,
            website: account.website_name,
            status: 'ok',
          });
          continue;
        }

        if (status.highPriorityIssues.length > 0 || status.lowPriorityIssues.length > 0) {
          const allIssues = [...status.highPriorityIssues, ...status.lowPriorityIssues];
          console.log(
            `[GMC Issues] ${account.website_name} (${account.merchant_id}): ${allIssues
              .map((i) => `"${i.title}"`)
              .join(', ')}`,
          );
        }

        if (!status.websiteClaimed) {
          console.log(
            `🚨 CRITICAL: ${account.website_name} (${account.merchant_id}) — website not claimed`,
          );
        } else {
          const icon =
            status.severity === 'CRITICAL' ? '🚨' : status.severity === 'HIGH' ? '⚠️' : 'ℹ️';
          const totalIssues = status.highPriorityIssues.length + status.lowPriorityIssues.length;
          console.log(
            `${icon} ${status.severity}: ${account.website_name} (${account.merchant_id}) — ${totalIssues} account-level issue(s)`,
          );
        }

        issues.push({
          merchantId: account.merchant_id,
          clientName: account.client_name,
          websiteName: account.website_name,
          severity: status.severity,
          highPriorityIssues: status.highPriorityIssues,
          lowPriorityIssues: status.lowPriorityIssues,
          websiteUnclaimed: !status.websiteClaimed,
          siteId: account.site_id,
        });

        accountResults.push({
          merchantId: account.merchant_id,
          client: account.client_name,
          website: account.website_name,
          status: status.severity,
        });
      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${account.website_name} (${account.merchant_id}):`,
          errorMessage,
        );
        errors.push({ merchantId: account.merchant_id, error: errorMessage });
        accountResults.push({
          merchantId: account.merchant_id,
          client: account.client_name,
          website: account.website_name,
          status: 'error',
        });
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      const criticalCount = issues.filter((i) => i.severity === 'CRITICAL').length;
      const highCount = issues.filter((i) => i.severity === 'HIGH').length;
      const lowCount = issues.filter((i) => i.severity === 'LOW').length;

      const firstAccount = accountsToCheck[0];
      const devRouting = firstAccount
        ? await getSlackRouting(firstAccount.site_id, undefined, 'product_data_analyst')
        : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `GMC Account Warning Check (Dev Run): ${accountsToCheck.length} accounts checked — ${criticalCount} CRITICAL · ${highCount} HIGH · ${lowCount} LOW`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 GMC Account Warning Check (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*Timestamp:* ${new Date().toISOString()}\n*Result:* ${accountsToCheck.length} accounts checked — ${criticalCount} CRITICAL · ${highCount} HIGH · ${lowCount} LOW`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[GMC Account Warning] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No GMC account-level issues found.');
      const responseBody = {
        success: true,
        message: 'No GMC account-level issues found',
        accountsChecked: accountsToCheck.length,
        accounts: accountResults,
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: responseBody,
        accountsChecked: accountsToCheck.length,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(responseBody);
    }

    const slackMessages: Array<{ merchantId: string; website: string; text: string }> = [];

    for (const [idx, issue] of issues.entries()) {
      if (idx > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.merchantId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!shouldPost) continue;

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(
        issue.siteId,
        undefined,
        'product_data_analyst',
      );
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[GMC Account Warning] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      let accountSection: any;

      if (issue.severity === 'CRITICAL') {
        const issueLines =
          issue.highPriorityIssues.length > 0
            ? `*Issues:*\n${issue.highPriorityIssues.map((i) => `- ${i.title} — ${i.destination}`).join('\n')}\n\n`
            : '';
        const lowSummary =
          issue.lowPriorityIssues.length > 0
            ? `_+ ${issue.lowPriorityIssues.length} minor issue${issue.lowPriorityIssues.length !== 1 ? 's' : ''} (low priority)_\n\n`
            : '';
        const unclaimedLine = issue.websiteUnclaimed
          ? '⛔ Website not claimed in GMC — Shopping ads cannot serve.\n\n'
          : '';

        accountSection = {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              `🚨 *GMC Account Warning — ${issue.clientName}*\n\n` +
              `*Website:* ${issue.websiteName}\n` +
              `*Merchant ID:* ${issue.merchantId}\n\n` +
              `${issueLines}` +
              `${lowSummary}` +
              `${unclaimedLine}` +
              (slackTags ? `${slackTags}\n` : '') +
              `> Escalate to AM and CSM immediately. Log in GMC to review warning details and deadline.`,
          },
        };
      } else if (issue.severity === 'HIGH') {
        const issueLines =
          issue.highPriorityIssues.length > 0
            ? `*Issues:*\n${issue.highPriorityIssues.map((i) => `- ${i.title} — ${i.destination}`).join('\n')}\n`
            : '';
        const lowSummary =
          issue.lowPriorityIssues.length > 0
            ? `_+ ${issue.lowPriorityIssues.length} minor issue${issue.lowPriorityIssues.length !== 1 ? 's' : ''} (low priority)_\n`
            : '';

        accountSection = {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              `⚠️ *GMC Account Warning — ${issue.clientName}*\n\n` +
              `*Website:* ${issue.websiteName}\n` +
              `*Merchant ID:* ${issue.merchantId}\n\n` +
              `${issueLines}` +
              `${lowSummary}` +
              `${lowSummary ? '\n' : ''}` +
              (slackTags ? `${slackTags}\n` : '') +
              `> Review in GMC and begin resolution. Check warning deadline before requesting review.`,
          },
        };
      } else {
        const issueLines =
          issue.lowPriorityIssues.length > 0
            ? `*Minor issues noted (low priority):*\n${issue.lowPriorityIssues.map((i) => `_- ${i.title} — ${i.destination}_`).join('\n')}\n\n`
            : '';

        accountSection = {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              `ℹ️ *GMC Account Notice — ${issue.clientName}*\n\n` +
              `*Website:* ${issue.websiteName}\n` +
              `*Merchant ID:* ${issue.merchantId}\n\n` +
              `${issueLines}` +
              (slackTags ? `${slackTags}\n` : '') +
              `> No immediate action required — monitor in GMC.`,
          },
        };
      }

      const messageText = accountSection?.text?.text || '';
      slackMessages.push({
        merchantId: issue.merchantId,
        website: issue.websiteName,
        text: messageText,
      });

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `GMC Account Warning — ${issue.clientName} (${issue.merchantId})`,
        blocks: [accountSection],
      });

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );
      }

      console.log(`✅ Alert sent for ${issue.websiteName} (${issue.merchantId})`);
    }

    console.log(`✅ GMC account warning alert sent for ${issues.length} account(s)`);

    const responseBody = {
      success: true,
      message: `GMC account warning alert sent for ${issues.length} account(s)`,
      accountsChecked: accountsToCheck.length,
      accounts: accountResults,
      issues: issues.map((i) => ({
        merchantId: i.merchantId,
        client: i.clientName,
        website: i.websiteName,
        severity: i.severity,
        highPriorityIssueCount: i.highPriorityIssues.length,
        lowPriorityIssueCount: i.lowPriorityIssues.length,
        websiteUnclaimed: i.websiteUnclaimed,
      })),
      slackMessages,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: responseBody,
      accountsChecked: accountsToCheck.length,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(responseBody);
  } catch (error: any) {
    console.error('❌ GMC account warning alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'GMC account warning alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'GMC account warning alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
