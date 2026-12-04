// apps/server/src/modules/jobs/alerts/advertiser-verification-incomplete/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsVerificationService, AlertableStatus, Severity } from './services/google-ads';

const SLACK_CHANNEL = 'C081R7ZJ00Z';
const DEV_SLACK_TAG = '<@U09BANKH6Q7>';
const ALERT_RULE_ID = 'advertiser_verification_incomplete';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface IssueRecord {
  accountId: string;
  clientName: string;
  websiteName: string;
  siteId: string;
  status: AlertableStatus;
  daysRemaining: number | null;
  deadline: string | null;
  severity: Severity | null;
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      w.id as site_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  return rows.map(row => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
  }));
}

async function getAnalystTag(siteId: string): Promise<string> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    'SELECT csm_slack_id, sem_analyst_slack_id FROM website_account_team WHERE website_id = ? LIMIT 1',
    [siteId],
  );
  const row = rows[0];
  if (!row) return DEV_SLACK_TAG;
  if (row.csm_slack_id) return `${DEV_SLACK_TAG} | <@${row.csm_slack_id}>`;
  if (row.sem_analyst_slack_id) return `${DEV_SLACK_TAG} | <@${row.sem_analyst_slack_id}>`;
  return DEV_SLACK_TAG;
}

function buildAlertMessage(issue: IssueRecord, slackTag: string) {
  const deadlineText =
    issue.deadline !== null && issue.daysRemaining !== null
      ? `*Deadline:* ${issue.deadline} (${issue.daysRemaining < 0 ? 'overdue' : `${issue.daysRemaining} days remaining`})\n`
      : '';

  let emoji: string;
  let title: string;
  let statusLine: string;
  let bodyText: string;

  if (issue.status === 'PENDING_USER_ACTION') {
    emoji = '⚠️';
    title = `Advertiser Verification Incomplete (Google Ads) — ${issue.clientName}`;
    statusLine = `*Status:* Verification not started\n`;
    bodyText = `Client has not yet started advertiser verification. Contact them immediately — failure to complete by the deadline will result in account suspension.`;
  } else if (issue.status === 'PENDING_REVIEW') {
    emoji = 'ℹ️';
    title = `Advertiser Verification In Review (Google Ads) — ${issue.clientName}`;
    statusLine = `*Status:* Submitted — under Google review\n`;
    bodyText = `Client has submitted verification. Google is currently reviewing. No client action needed — monitor until review completes.`;
  } else {
    emoji = '🚨';
    title = `Advertiser Verification Failed (Google Ads) — ${issue.clientName}`;
    statusLine = `*Status:* Verification rejected by Google\n`;
    bodyText = `Google rejected the client's verification submission. Client must resubmit immediately — contact them and guide them to complete resubmission in their Google Ads account.`;
  }

  const messageText =
    `${emoji} *${title}*\n\n` +
    `${slackTag}\n\n` +
    `*Website:* ${issue.websiteName}\n` +
    `*Account ID:* ${issue.accountId}\n` +
    statusLine +
    deadlineText +
    `\n${bodyText}`;

  return {
    channel: SLACK_CHANNEL,
    text: `${title} — ${issue.status}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: messageText,
        },
      },
    ],
  };
}

export const advertiserVerificationIncompleteHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/advertiser-verification-incomplete',
    'uat',
  );
  console.log(`[${new Date().toISOString()}] Starting Advertiser Verification Incomplete check...`);

  const issues: IssueRecord[] = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter((site, index, self) =>
      index === self.findIndex(s => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const { status: accountStatus } = await googleAdsVerificationService.getAccountStatus(
          website.google_account_id,
        );
        const rawStatus = String(accountStatus ?? '');
        if (rawStatus !== 'ENABLED' && rawStatus !== '2') {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${rawStatus || 'unknown'} (not ENABLED)`,
          );
          continue;
        }

        const result = await googleAdsVerificationService.checkVerification(
          website.google_account_id,
        );

        if (!result.hasIssue) {
          console.log(`✅ OK: ${website.website_name} (${website.google_account_id})`);
          continue;
        }

        console.log(
          `🚨 Verification issue: ${website.website_name} (${website.google_account_id}) — status: ${result.status}, days remaining: ${result.daysRemaining ?? 'unknown'}`,
        );

        issues.push({
          accountId: website.google_account_id,
          clientName: website.client_name,
          websiteName: website.website_name,
          siteId: website.site_id,
          status: result.status,
          daysRemaining: result.daysRemaining,
          deadline: result.deadline,
          severity: result.severity,
        });
      } catch (error: any) {
        const msg: string = `${error?.message ?? ''} ${JSON.stringify(error?.errors ?? '')}`;
        if (msg.includes('BILLING_NOT_ON_MONTHLY_INVOICING')) {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — billing not on monthly invoicing`,
          );
        } else {
          console.warn(
            `⚠️ Verification check failed for ${website.website_name} (${website.google_account_id}): ${msg || 'Unknown error'}`,
          );
        }
      }
    }

    // TODO (before production): wrap this block in `if (process.env.NODE_ENV !== 'production')` to suppress the dev summary in prod
    await slackClient.chat.postMessage({
      channel: SLACK_CHANNEL,
      text: `Advertiser Verification Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} issues found`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: '🔍 Advertiser Verification Incomplete Check — Google Ads (Dev Run)',
            emoji: true,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text:
              `*Timestamp:* ${new Date().toISOString()}\n` +
              `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} with verification issues`,
          },
        },
      ],
    });

    if (issues.length === 0) {
      console.log('✅ No advertiser verification issues found.');
      const body = {
        success: true,
        message: 'No advertiser verification issues found',
        accountsChecked: accountsToCheck.length,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: accountsToCheck.length,
        issuesFound: 0,
        errorsCount: 0,
      });
      return res.status(200).json(body);
    }

    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!shouldPost) continue;

      const slackTag = await getAnalystTag(issue.siteId);
      const message = buildAlertMessage(issue, slackTag);
      const postResult = await slackClient.chat.postMessage(message as any);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          SLACK_CHANNEL,
          postResult.ts,
        );
      }
    }

    console.log(`✅ Advertiser verification alerts sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Advertiser verification alerts sent for ${issues.length} account(s)`,
      issues: issues.map(i => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        status: i.status,
        daysRemaining: i.daysRemaining,
        severity: i.severity,
      })),
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accountsToCheck.length,
      issuesFound: issues.length,
      errorsCount: 0,
    });
    return res.status(200).json(body);

  } catch (error: any) {
    console.error('❌ Advertiser verification incomplete alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Advertiser verification incomplete alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Advertiser verification incomplete alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
