// apps/server/src/modules/jobs/alerts/missing-negative-lists-microsoft/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { getSlackRouting } from '../../services/slack/routing';
import { bingAdsNegativeListService } from './services/bing-ads';
import { detectMissingLists } from './services/detection';
import { buildMissingListBlocks, buildDevRunBlocks } from './services/slack-formatting';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'missing_negative_lists_microsoft';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveAccount {
  bing_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

async function getActiveAccounts(): Promise<ActiveAccount[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      b.id AS bing_account_id,
      w.name AS website_name,
      c.name AS client_name,
      w.id AS site_id
    FROM bing_accounts b
    JOIN websites w ON b.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    JOIN google_accounts ga ON ga.site_id = w.id
    WHERE ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
      AND c.status = 'Active'
      AND b.id IS NOT NULL
    ORDER BY c.name, w.name
  `);

  return rows.map((row) => ({
    bing_account_id: row.bing_account_id.toString().replace(/-/g, ''),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
  }));
}

interface MissingNegativeListIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  missingLists: string[];
  siteId: string;
}

export const missingNegativeListsMicrosoftHandler = async (req: Request, res: Response) => {
  console.log(
    `[${new Date().toISOString()}] Starting Missing Required Negative Lists (Microsoft Ads) check...`,
  );
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/missing-negative-lists-microsoft',
    'live',
  );

  const issues: MissingNegativeListIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();
    const websites = await getActiveAccounts();
    console.log(`📊 Found ${websites.length} Microsoft Ads accounts to check`);

    // Deduplicate by bing_account_id
    const accountsToCheck = websites.filter(
      (acc, index, self) =>
        index === self.findIndex((a) => a.bing_account_id === acc.bing_account_id),
    );
    console.log(`📊 ${accountsToCheck.length} unique accounts after deduplication`);

    for (const account of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const listNames = await bingAdsNegativeListService.getNegativeKeywordListNames(
          account.bing_account_id,
        );

        const missingLists = detectMissingLists(listNames);

        if (missingLists.length > 0) {
          console.log(
            `🚨 ${account.website_name} (${account.bing_account_id}) — missing: ${missingLists.join(', ')}`,
          );
          issues.push({
            accountId: account.bing_account_id,
            clientName: account.client_name,
            websiteName: account.website_name,
            missingLists,
            siteId: account.site_id,
          });
        } else {
          console.log(`✅ OK: ${account.website_name} (${account.bing_account_id})`);
        }
      } catch (error: any) {
        const errorMsg = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${account.website_name} (${account.bing_account_id}):`,
          errorMsg,
        );
        errors.push({ accountId: account.bing_account_id, error: errorMsg });
      }
    }

    // Dev-run confirmation (always fires in non-production)
    if (process.env.NODE_ENV !== 'production') {
      const firstAccount = accountsToCheck[0];
      const devRouting = firstAccount ? await getSlackRouting(firstAccount.site_id) : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        const devMsg = buildDevRunBlocks(accountsToCheck.length, issues.length);
        await slackClient.chat.postMessage({
          channel: devChannel,
          ...devMsg,
        });
      } else {
        console.warn(
          '[MissingNegativeListsMicrosoft] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No missing negative list issues found across all Microsoft Ads accounts.');
      const body = {
        success: true,
        message: 'No missing negative list issues found',
        accountsChecked: accountsToCheck.length,
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: accountsToCheck.length,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(body);
    }

    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
      if (!shouldPost) continue;

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(issue.siteId);
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[MissingNegativeListsMicrosoft] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const message = buildMissingListBlocks({
        clientName: issue.clientName,
        websiteName: issue.websiteName,
        accountId: issue.accountId,
        missingLists: issue.missingLists,
        slackTag: slackTags,
      });

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        ...message,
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
    }

    console.log(`✅ Missing negative list alerts sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Missing negative list alerts sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        missingLists: i.missingLists,
      })),
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accountsToCheck.length,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Missing negative lists alert job (Microsoft Ads) failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Missing negative lists alert job (Microsoft Ads) failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Missing negative lists alert job (Microsoft Ads) failed',
      timestamp: new Date().toISOString(),
    });
  }
};
