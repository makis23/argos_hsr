// apps/server/src/modules/jobs/alerts/shopping-campaign-without-feed/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsShoppingService, ShoppingCampaignRow } from './services/google-ads';
import { gmcService } from './services/gmc';
import { getSlackRouting } from '../../services/slack/routing';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'shopping_campaign_without_feed';
const DELAY_BETWEEN_CALLS_MS = 100;
const WEAVER_CLIENT_ID = '1389';

type FlagReason = 'NO_GMC_LINKED' | 'EMPTY_FEED';

const FLAG_REASON_LABELS: Record<FlagReason, string> = {
  NO_GMC_LINKED: 'No Merchant Center account linked',
  EMPTY_FEED: 'Linked feed has 0 approved products',
};

const CAMPAIGN_TYPE_NAMES: Record<string, string> = {
  SHOPPING: 'Shopping',
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
  client_id: string;
  all_site_ids?: string[];
}

interface FlaggedCampaign {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  merchantId: number | null;
  reason: FlagReason;
}

interface FeedIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  campaigns: FlaggedCampaign[];
  siteId: string;
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT 
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      w.id as site_id,
      c.id as client_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL 
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  const websites: ActiveWebsite[] = rows.map((row) => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
    client_id: row.client_id.toString(),
  }));

  // For Weaver, group all site_ids under the same google_account_id
  const weaverAccounts = new Map<string, string[]>();
  for (const w of websites) {
    if (w.client_id === WEAVER_CLIENT_ID) {
      if (!weaverAccounts.has(w.google_account_id)) {
        weaverAccounts.set(w.google_account_id, []);
      }
      weaverAccounts.get(w.google_account_id)!.push(w.site_id);
    }
  }

  return websites.map((w) => ({
    ...w,
    all_site_ids: weaverAccounts.get(w.google_account_id),
  }));
}

function buildAlertMessage(issue: FeedIssue, slackChannelId: string, slackTags: string) {
  const visibleCampaigns = issue.campaigns.slice(0, 5);
  const overflow = issue.campaigns.length - visibleCampaigns.length;

  const campaignLines = visibleCampaigns
    .map((c) => {
      const merchantLine = c.merchantId != null ? `\n  Merchant ID: ${c.merchantId}` : '';
      return `- *${c.campaignType}:* ${c.campaignName}\n  ${FLAG_REASON_LABELS[c.reason]}${merchantLine}`;
    })
    .join('\n');

  const overflowLine =
    overflow > 0 ? `\n_+ ${overflow} more — check Google Ads campaign settings_` : '';

  return {
    channel: slackChannelId,
    text: `Shopping Campaign Without Feed — ${issue.clientName} (${issue.accountId})`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `🚨 *Shopping Campaign Without Feed (Google Ads) — ${issue.clientName}*\n\n` +
            `*Website:* ${issue.websiteName}\n` +
            `*Account ID:* ${issue.accountId}\n` +
            `*Affected Campaigns:* ${issue.campaigns.length}\n\n` +
            `${campaignLines}${overflowLine}\n\n` +
            (slackTags ? `${slackTags}\n` : '') +
            `> Campaign is active but cannot serve Shopping ads. Link a Merchant Center account or fix the feed immediately.`,
        },
      },
    ],
  };
}

export const shoppingCampaignWithoutFeedHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/shopping-campaign-without-feed',
    'live',
  );
  console.log(
    `[${new Date().toISOString()}] Starting Shopping Campaign Without Feed alert check...`,
  );

  const issues: FeedIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    // Deduplicate by google_account_id
    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex((s) => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        // Pre-check: skip disabled or cancelled accounts
        const { status: accountStatus } = await googleAdsShoppingService.getAccountStatus(
          website.google_account_id,
        );
        if (accountStatus !== 2) {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${accountStatus} (not ENABLED)`,
          );
          continue;
        }

        // Step A — Query Shopping and PMax campaigns
        const campaignRows = await googleAdsShoppingService.getShoppingAndPMaxCampaigns(
          website.google_account_id,
        );

        if (campaignRows.length === 0) {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — no Shopping/PMax campaigns`,
          );
          continue;
        }

        const flaggedCampaigns: FlaggedCampaign[] = [];

        // Campaigns with no GMC linked — flag immediately
        const noGmcCampaigns = campaignRows.filter((row) => !row.merchantId);
        for (const row of noGmcCampaigns) {
          flaggedCampaigns.push({
            campaignId: row.campaignId,
            campaignName: row.campaignName,
            campaignType:
              CAMPAIGN_TYPE_NAMES[row.advertisingChannelType] ?? row.advertisingChannelType,
            merchantId: null,
            reason: 'NO_GMC_LINKED',
          });
          console.log(
            `🚨 NO_GMC_LINKED: ${website.website_name} — "${row.campaignName}" (${row.campaignId})`,
          );
        }

        // Campaigns with a linked merchant ID — check feed via GMC
        const linkedCampaigns = campaignRows.filter((row) => !!row.merchantId);

        // Collect unique merchant IDs to avoid duplicate GMC API calls
        const merchantIds = [...new Set(linkedCampaigns.map((row) => row.merchantId!))];

        const emptyFeedMerchantIds = new Set<number>();

        for (const merchantId of merchantIds) {
          try {
            const feedResult = await gmcService.checkFeedStatus(merchantId);

            if (!feedResult.hasShoppingDestination) {
              console.log(
                `⏭️ Skipping merchant ${merchantId} (${website.website_name}) — Shopping destination not present in GMC response`,
              );
              continue;
            }

            if (feedResult.totalApprovedProducts === 0) {
              emptyFeedMerchantIds.add(merchantId);
              console.log(
                `🚨 EMPTY_FEED: ${website.website_name} — Merchant ID ${merchantId} has 0 approved products across all countries`,
              );
            } else {
              console.log(
                `✅ OK: ${website.website_name} — Merchant ID ${merchantId} has ${feedResult.totalApprovedProducts} approved products across all countries`,
              );
            }
          } catch (gmcErr: any) {
            const msg: string = gmcErr?.message ?? '';
            console.error(
              `❌ GMC feed check failed for merchant ${merchantId} (${website.website_name}):`,
              msg,
            );
            errors.push({
              accountId: website.google_account_id,
              error: `GMC merchant ${merchantId}: ${msg || 'Unknown error'}`,
            });
          }
        }

        // Flag campaigns whose linked merchant has an empty feed
        for (const row of linkedCampaigns) {
          if (emptyFeedMerchantIds.has(row.merchantId!)) {
            flaggedCampaigns.push({
              campaignId: row.campaignId,
              campaignName: row.campaignName,
              campaignType:
                CAMPAIGN_TYPE_NAMES[row.advertisingChannelType] ?? row.advertisingChannelType,
              merchantId: row.merchantId,
              reason: 'EMPTY_FEED',
            });
          }
        }

        if (flaggedCampaigns.length === 0) {
          console.log(
            `✅ OK: ${website.website_name} (${website.google_account_id}) — all campaigns have active feeds`,
          );
          continue;
        }

        issues.push({
          accountId: website.google_account_id,
          clientName: website.client_name,
          websiteName: website.website_name,
          campaigns: flaggedCampaigns,
          siteId: website.site_id,
        });
      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${website.website_name} (${website.google_account_id}):`,
          errorMessage,
        );
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    // Dev-run confirmation — always fires in non-production
    if (process.env.NODE_ENV !== 'production') {
      const firstWebsite = accountsToCheck[0];
      const devRouting = firstWebsite
        ? await getSlackRouting(firstWebsite.site_id, undefined, 'product_data_analyst')
        : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `Shopping Campaign Without Feed Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with issues`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Shopping Campaign Without Feed Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with issues`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[Shopping Without Feed] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No Shopping/PMax campaigns without feeds found.');
      const body = {
        success: true,
        message: 'No Shopping/PMax campaigns without feeds found',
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

    // Send one Slack message per flagged account
    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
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
          `[Shopping Without Feed] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const message = buildAlertMessage(issue, slackChannelId, slackTags);
      const postResult = await slackClient.chat.postMessage(message);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );
        console.log(`✅ Alert sent for ${issue.websiteName} (${issue.accountId})`);
      }
    }

    console.log(`✅ Shopping campaign without feed alert sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Shopping campaign without feed alert sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        flaggedCampaigns: i.campaigns.length,
        campaigns: i.campaigns.map((c) => ({
          campaignId: c.campaignId,
          campaignName: c.campaignName,
          campaignType: c.campaignType,
          merchantId: c.merchantId,
          reason: c.reason,
        })),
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
    console.error('❌ Shopping campaign without feed alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Shopping campaign without feed alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Shopping campaign without feed alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
