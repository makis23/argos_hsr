// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-google/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsNegativeListService } from './services/google-ads';
import { getSlackRouting } from '../../services/slack/routing';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'campaign_without_negative_list_google';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface CampaignWithoutNegativeListIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  campaigns: Array<{
    name: string;
    type: string;
  }>;
  siteId: string;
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

  return rows.map((row) => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
  }));
}

export const campaignWithoutNegativeListGoogleHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/campaign-without-negative-list-google',
    'live',
  );
  console.log(
    `[${new Date().toISOString()}] Starting Campaign Without Negative List (Google Ads) check...`,
  );

  const issues: CampaignWithoutNegativeListIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex((s) => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const result = await googleAdsNegativeListService.checkCampaignsWithoutNegativeLists(
          website.google_account_id,
        );

        if (result.skipped) {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — ${result.skipReason}`,
          );
          continue;
        }

        if (result.flaggedCampaigns.length > 0) {
          console.log(
            `🚨 ${website.website_name} (${website.google_account_id}) — ${result.flaggedCampaigns.length} campaign(s) with no negative list: ${result.flaggedCampaigns.map((c) => c.name).join(', ')}`,
          );
          issues.push({
            accountId: website.google_account_id,
            clientName: website.client_name,
            websiteName: website.website_name,
            campaigns: result.flaggedCampaigns,
            siteId: website.site_id,
          });
        } else {
          console.log(`✅ OK: ${website.website_name} (${website.google_account_id})`);
        }
      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${website.website_name} (${website.google_account_id}):`,
          errorMessage,
        );
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    // Dev-mode confirmation post — always fires in non-production
    if (process.env.NODE_ENV !== 'production') {
      const firstWebsite = accountsToCheck[0];
      const devRouting = firstWebsite ? await getSlackRouting(firstWebsite.site_id) : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `Campaign Without Negative List Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with campaigns missing negative lists`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Campaign Without Negative List Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with campaigns missing negative lists`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[Campaign Without Negative List] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No campaigns without negative lists found across all accounts.');
      const body = {
        success: true,
        message: 'No campaigns without negative lists found',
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
          `[Campaign Without Negative List] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const visibleCampaigns = issue.campaigns.slice(0, 10);
      const overflow = issue.campaigns.length - 10;
      const campaignLines = visibleCampaigns.map((c) => `- ${c.name} (${c.type})`).join('\n');
      const campaignText =
        overflow > 0
          ? `${campaignLines}\n_+ ${overflow} more — check Google Ads shared library_`
          : campaignLines;

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `Campaign Without Negative List (Google Ads) — ${issue.clientName} (${issue.websiteName})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `⚠️ *Campaign Without Negative List (Google Ads) — ${issue.clientName}*\n` +
                (slackTags ? `${slackTags}\n\n` : '\n') +
                `*Website:* ${issue.websiteName}\n` +
                `*Account ID:* ${issue.accountId}\n\n` +
                `*Campaigns with no negative lists attached:*\n` +
                `${campaignText}\n\n` +
                `> Each flagged campaign has no negative lists attached. Connect at least one shared negative keyword list to each campaign in Google Ads.`,
            },
          },
        ],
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

    const body = {
      success: true,
      message: `Campaign without negative list alerts sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        campaigns: i.campaigns,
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
    console.error('❌ Campaign without negative list alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Campaign without negative list alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Campaign without negative list alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
