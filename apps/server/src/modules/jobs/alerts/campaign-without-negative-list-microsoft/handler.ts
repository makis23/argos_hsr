// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-microsoft/handler.ts
import { alertRunLogger } from '../../services/alertRunLogger';
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';
import { bingAdsCampaignNegativeListService } from './services/bing-ads';
import { detectCampaignsWithoutNegativeList, FlaggedCampaign } from './services/detection';
import {
  buildCampaignWithoutNegativeListBlocks,
  buildDevRunBlocks,
} from './services/slack-formatting';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'campaign_without_negative_list_microsoft';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveAccount {
  bing_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface CampaignWithoutNegativeListIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  campaigns: FlaggedCampaign[];
  siteId: string;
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

export const campaignWithoutNegativeListMicrosoftHandler = async (_req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/campaign-without-negative-list-microsoft',
    'live',
  );
  console.log(
    `[${new Date().toISOString()}] Starting Campaign Without Negative List (Microsoft Ads) check...`,
  );

  const issues: CampaignWithoutNegativeListIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];
  const accountResults: Array<{
    accountId: string;
    client: string;
    website: string;
    status: string;
    flaggedCount: number;
  }> = [];
  const slackMessages: Array<{ accountId: string; website: string; text: string }> = [];

  try {
    const slackClient = getSlackClient();
    const websites = await getActiveAccounts();
    console.log(`📊 Found ${websites.length} Microsoft Ads accounts to check`);

    const accountsToCheck = websites.filter(
      (acc, index, self) =>
        index === self.findIndex((a) => a.bing_account_id === acc.bing_account_id),
    );
    console.log(`📊 ${accountsToCheck.length} unique accounts after deduplication`);

    for (const account of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const campaigns = await bingAdsCampaignNegativeListService.getActiveSbCampaigns(
          account.bing_account_id,
        );

        if (campaigns.length === 0) {
          console.log(
            `⏭️ Skipping ${account.website_name} (${account.bing_account_id}) — no active [SB] campaigns found`,
          );
          accountResults.push({
            accountId: account.bing_account_id,
            client: account.client_name,
            website: account.website_name,
            status: 'no_sb_campaigns',
            flaggedCount: 0,
          });
          continue;
        }

        const campaignIds = campaigns.map((c) => c.id);
        const withLists = await bingAdsCampaignNegativeListService.getCampaignIdsWithNegativeLists(
          account.bing_account_id,
          campaignIds,
        );

        const flagged = detectCampaignsWithoutNegativeList(campaigns, withLists);

        if (flagged.length > 0) {
          console.log(
            `🚨 ${account.website_name} (${account.bing_account_id}) — ${flagged.length} campaign(s) with no negative list: ${flagged.map((c) => c.name).join(', ')}`,
          );
          issues.push({
            accountId: account.bing_account_id,
            clientName: account.client_name,
            websiteName: account.website_name,
            campaigns: flagged,
            siteId: account.site_id,
          });
        } else {
          console.log(`✅ OK: ${account.website_name} (${account.bing_account_id})`);
        }

        accountResults.push({
          accountId: account.bing_account_id,
          client: account.client_name,
          website: account.website_name,
          status: flagged.length > 0 ? 'flagged' : 'ok',
          flaggedCount: flagged.length,
        });
      } catch (error: any) {
        const errorMsg = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${account.website_name} (${account.bing_account_id}):`,
          errorMsg,
        );
        errors.push({ accountId: account.bing_account_id, error: errorMsg });
        accountResults.push({
          accountId: account.bing_account_id,
          client: account.client_name,
          website: account.website_name,
          status: 'error',
          flaggedCount: 0,
        });
      }
    }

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
          '[CampaignWithoutNegativeListMicrosoft] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log(
        '✅ No campaigns without negative lists found across all Microsoft Ads accounts.',
      );
      const responseBody = {
        success: true,
        message: 'No campaigns without negative lists found',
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
          `[CampaignWithoutNegativeListMicrosoft] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const message = buildCampaignWithoutNegativeListBlocks({
        clientName: issue.clientName,
        websiteName: issue.websiteName,
        accountId: issue.accountId,
        campaigns: issue.campaigns,
        slackTag: slackTags,
      });

      const msgText = (message.blocks || [])
        .filter((b: any) => b.type === 'section' && b.text?.text)
        .map((b: any) => b.text.text)
        .join('\n');
      slackMessages.push({ accountId: issue.accountId, website: issue.websiteName, text: msgText });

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

    console.log(`✅ Campaign without negative list alerts sent for ${issues.length} account(s)`);

    const responseBody = {
      success: true,
      message: `Campaign without negative list alerts sent for ${issues.length} account(s)`,
      accountsChecked: accountsToCheck.length,
      accounts: accountResults,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        campaigns: i.campaigns,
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
    console.error('❌ Campaign without negative list alert job (Microsoft Ads) failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage:
        error.message || 'Campaign without negative list alert job (Microsoft Ads) failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Campaign without negative list alert job (Microsoft Ads) failed',
      timestamp: new Date().toISOString(),
    });
  }
};
