// apps/server/src/modules/jobs/alerts/brand-search-underperforming/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';
import { brandSearchGoogleAdsService } from './services/google-ads';
import { detectBrandSearch } from './services/detection';
import { buildBrandSearchMessage } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'brand_search_underperforming';
const WEAVER_CLIENT_ID = '1389';

interface AccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
  client_id: string;
}

interface ReportingTargetRow extends RowDataPacket {
  tier_name: string;
  target: number;
}

interface ActiveAccount {
  google_account_id: string;
  account_name: string;
  site_id: number;
  client_id: string;
  all_site_ids?: number[];
}

async function getActiveGoogleAccounts(): Promise<ActiveAccount[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<AccountRow[]>(`
      SELECT ga.id, w.name, ga.site_id, w.client_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY w.name
    `);

    // Weaver (client 1389) dedup: collapse multiple site_ids sharing the same google_account_id
    const weaverRows = rows.filter((row) => String(row.client_id) === WEAVER_CLIENT_ID);
    const nonWeaverRows = rows.filter((row) => String(row.client_id) !== WEAVER_CLIENT_ID);

    const weaverAccountMap = new Map<string, ActiveAccount>();
    for (const row of weaverRows) {
      const accountId = String(row.id).replace(/-/g, '');
      if (!weaverAccountMap.has(accountId)) {
        weaverAccountMap.set(accountId, {
          google_account_id: accountId,
          account_name: row.name,
          site_id: row.site_id,
          client_id: String(row.client_id),
          all_site_ids: [row.site_id],
        });
      } else {
        weaverAccountMap.get(accountId)!.all_site_ids!.push(row.site_id);
      }
    }

    const nonWeaverAccounts: ActiveAccount[] = nonWeaverRows.map((row) => ({
      google_account_id: String(row.id).replace(/-/g, ''),
      account_name: row.name,
      site_id: row.site_id,
      client_id: String(row.client_id),
    }));

    const allAccounts = [...Array.from(weaverAccountMap.values()), ...nonWeaverAccounts];

    console.log(
      `[BrandSearch] Total accounts: ${allAccounts.length} (Weaver deduplicated: ${weaverAccountMap.size}, Other: ${nonWeaverAccounts.length})`,
    );

    return allAccounts;
  } finally {
    connection.release();
  }
}

async function getCosTargetsForSite(siteId: number): Promise<Map<string, number>> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<ReportingTargetRow[]>(
      `
      SELECT tier_name, target
      FROM reporting_targets
      WHERE site_id = ?
        AND target IS NOT NULL
    `,
      [siteId],
    );

    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.tier_name, Number(row.target));
    }
    return map;
  } finally {
    connection.release();
  }
}

function getDateRange(): { startDate: string; endDate: string } {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const start = new Date(yesterday);
  start.setDate(start.getDate() - 29); // 30 days total
  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  return { startDate: fmt(start), endDate: fmt(yesterday) };
}

export const brandSearchUnderperformingHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] [BrandSearch] Starting...`);
  const forceTestChannel = process.env.ALERT_FORCE_TEST_CHANNEL === '1';
  const accountFilter = req.query.account ? String(req.query.account).toLowerCase() : null;
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/brand-search-underperforming',
    forceTestChannel ? 'uat' : 'live',
  );

  try {
    const slackClient = getSlackClient();
    const { startDate, endDate } = getDateRange();
    console.log(`[BrandSearch] Lookback: ${startDate} → ${endDate}`);
    if (forceTestChannel) {
      console.log(
        `[BrandSearch] ALERT_FORCE_TEST_CHANNEL=1 → posts to #test-channel only; mute records not written`,
      );
    }

    let accounts = await getActiveGoogleAccounts();
    if (accountFilter) {
      accounts = accounts.filter((a) => a.account_name.toLowerCase().includes(accountFilter));
      console.log(`[BrandSearch] account filter "${accountFilter}": ${accounts.length} account(s)`);
    }
    console.log(`[BrandSearch] Found ${accounts.length} active accounts`);

    if (accounts.length === 0) {
      const body = {
        success: true,
        message: 'No active accounts',
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: 0,
        issuesFound: 0,
        errorsCount: 0,
      });
      return res.status(200).json(body);
    }

    const results: object[] = [];

    for (const account of accounts) {
      const accountId = account.google_account_id;
      const accountName = account.account_name;
      console.log(`[BrandSearch] Processing: ${accountName} (${accountId})`);

      const { campaigns, totalAccountSpend } =
        await brandSearchGoogleAdsService.getSearchCampaignData(accountId, startDate, endDate);

      if (campaigns.size === 0) {
        console.log(`[BrandSearch] No Search campaign data for ${accountName}, skipping`);
        continue;
      }

      const cosTargets = await getCosTargetsForSite(account.site_id);
      const detection = detectBrandSearch(
        accountId,
        accountName,
        campaigns,
        cosTargets,
        totalAccountSpend,
      );

      if (detection.flaggedCampaigns.length === 0) {
        console.log(`[BrandSearch] No issues for ${accountName}`);
        continue;
      }

      console.log(
        `[BrandSearch] ${detection.flaggedCampaigns.length} campaigns flagged for ${accountName}`,
      );

      // Per-campaign mute check — collect un-muted campaigns only.
      // Force-test runs skip mute so a local verify always posts the current copy.
      const unMutedCampaigns = [];
      for (const campaign of detection.flaggedCampaigns) {
        const entityId = `site_${account.site_id}_brand_${campaign.campaignId}`;
        if (forceTestChannel) {
          unMutedCampaigns.push({ campaign, entityId });
          continue;
        }
        const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
        if (muteResult.shouldPost) {
          unMutedCampaigns.push({ campaign, entityId });
        } else {
          console.log(`[BrandSearch] Muted (${muteResult.reason}): ${campaign.campaignName}`);
        }
      }

      if (unMutedCampaigns.length === 0) {
        results.push({ accountId, accountName, action: 'skipped', reason: 'all_muted' });
        continue;
      }

      // Build one Slack message per account with all un-muted campaigns
      const partialDetection = {
        ...detection,
        flaggedCampaigns: unMutedCampaigns.map((u) => u.campaign),
      };

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(account.site_id);
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId = forceTestChannel ? TEST_CHANNEL : routedChannel;
      const tagForMessage = forceTestChannel ? '' : slackTags;

      if (!slackChannelId) {
        console.warn(
          `[BrandSearch] No Slack channel configured for ${accountName} (site_id=${account.site_id}), skipping`,
        );
        continue;
      }

      const message = buildBrandSearchMessage(partialDetection, slackChannelId, tagForMessage);
      const postResult = await slackClient.chat.postMessage(message as any);

      if (postResult.ok && postResult.ts) {
        if (!forceTestChannel) {
          for (const { campaign, entityId } of unMutedCampaigns) {
            await muteService.upsertAlertRecord(
              ALERT_RULE_ID,
              entityId,
              `${accountName} — ${campaign.campaignName}`,
              slackChannelId,
              postResult.ts,
            );
          }
        }
        console.log(`[BrandSearch] ✅ Posted: ${accountName}, ts: ${postResult.ts}`);
        results.push({
          accountId,
          accountName,
          action: 'posted',
          flaggedCount: unMutedCampaigns.length,
          channel: slackChannelId,
        });
      } else {
        console.error(`[BrandSearch] ❌ Slack post failed for ${accountName}`);
        results.push({ accountId, accountName, action: 'failed', reason: 'slack_post_failed' });
      }
    }

    console.log(`[BrandSearch] ✅ Done.`);
    const body = { success: true, results, timestamp: new Date().toISOString() };
    const posted = (results as any[]).filter((r) => r.action === 'posted').length;
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accounts.length,
      issuesFound: posted,
      errorsCount: (results as any[]).filter((r) => r.action === 'failed').length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('[BrandSearch] ❌ Fatal error:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Handler failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Handler failed',
      timestamp: new Date().toISOString(),
    });
  }
};
