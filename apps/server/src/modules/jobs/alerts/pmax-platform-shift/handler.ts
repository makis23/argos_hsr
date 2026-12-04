// apps/server/src/modules/jobs/alerts/pmax-platform-shift/handler.ts
//
// ALT-029 — PMax Platform Delivery Ratio Shift alert.
// Flags PMax campaigns whose per-network (segments.ad_network_type) spend mix has shifted beyond a
// spend-scaled threshold vs a recent baseline. Spec:
// https://statbid.atlassian.net/wiki/spaces/sb/pages/814612481
//
// Client rollout: each account's findings go to that client's own Slack channel, resolved from
// website_account_team (Andrew signed off on client delivery, 2026-09-02).
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsService } from './services/google-ads';
import {
  detectPlatformShift,
  PlatformShiftIssue,
  CONVERSION_LAG_DAYS,
  PERF_WINDOW_DAYS,
} from './services/detection';
import { semAnalystTagFromRow } from './services/sem-analyst-tag';
import { buildPlatformShiftBlocks } from './services/slack-formatting';
import type { SynthesisAlertResultRow } from '@argos/types';

// Delivery is per account: the client's own channel comes from website_account_team on the same
// row as the SEM analyst tag (never websites.slack_id — that legacy column is stale on several
// sites). #test-channel is for manual verification only: ALERT_FORCE_TEST_CHANNEL=1 sends every
// post there and tags nobody.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'pmax_platform_shift_v1';

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

const fmt = (d: Date) => d.toISOString().split('T')[0]!;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface AccountConfig {
  google_account_id: string;
  master_client_name: string;
  site_id: string;
  semAnalyst: ReturnType<typeof semAnalystTagFromRow>;
  /** The client's own Slack channel from website_account_team. null = nowhere to deliver. */
  slackChannelId: string | null;
}

async function getActiveAccounts(): Promise<AccountConfig[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(`
      SELECT ga.id AS google_account_id,
             w.name AS master_client_name,
             ga.site_id,
             wat.sem_analyst_slack_id,
             wat.slack_channel_id,
             u.name AS sem_analyst_name
        FROM google_accounts ga
        JOIN websites w ON w.id = ga.site_id
        LEFT JOIN website_account_team wat ON wat.website_id = ga.site_id
        LEFT JOIN user u ON u.slack_id = wat.sem_analyst_slack_id
       WHERE ga.start_date IS NOT NULL
         AND ga.end_date IS NULL
       ORDER BY w.name
    `);
    return rows.map((row) => ({
      google_account_id: String(row.google_account_id),
      master_client_name: row.master_client_name || 'Unknown Client',
      site_id: String(row.site_id),
      semAnalyst: semAnalystTagFromRow(row.sem_analyst_slack_id, row.sem_analyst_name),
      slackChannelId: row.slack_channel_id ? String(row.slack_channel_id) : null,
    }));
  } finally {
    connection.release();
  }
}

export const pmaxPlatformShiftHandler = async (req: Request, res: Response) => {
  console.log('🚀 Starting PMax Platform Delivery Ratio Shift Alert job...');
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/pmax-platform-shift',
    process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? 'test' : 'live',
  );
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();

    // 30-day window ending yesterday; current window = last 3 days (cutoff → endDate).
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 29);
    const cutoffDate = new Date(endDate);
    cutoffDate.setDate(cutoffDate.getDate() - 2);

    // Lag-safe performance window: ends CONVERSION_LAG_DAYS before the data end so conversion lag
    // doesn't fake a decline, and spans PERF_WINDOW_DAYS for a stable read. Everything before it in
    // the 30-day window is the performance baseline.
    const perfEnd = new Date(endDate);
    perfEnd.setDate(perfEnd.getDate() - CONVERSION_LAG_DAYS);
    const perfStart = new Date(perfEnd);
    perfStart.setDate(perfStart.getDate() - (PERF_WINDOW_DAYS - 1));

    console.log(`📋 Checking ${accounts.length} accounts for PMax delivery-mix shifts...`);
    console.log(`   Current window: ${fmt(cutoffDate)} → ${fmt(endDate)} (3 days)`);
    console.log(`   Baseline window: ${fmt(startDate)} → day before ${fmt(cutoffDate)}`);
    console.log(
      `   Performance window: ${fmt(perfStart)} → ${fmt(perfEnd)} (${PERF_WINDOW_DAYS}d, excl. last ${CONVERSION_LAG_DAYS}d for conversion lag)`,
    );

    let accountsChecked = 0;
    let accountsWithIssues = 0;
    let totalIssues = 0;
    let accountsWithQueryErrors = 0;
    const errors: Array<{ accountId: string; error: string }> = [];
    // Accounts whose Google Ads query failed — previously indistinguishable from "no PMax
    // campaigns", so a broken account was silently skipped.
    const queryErrors: Array<{ account: string; accountId: string; error: string }> = [];
    const posts: Array<{
      account: string;
      site_id: string;
      sem_analyst: string | null;
      slack_tag: string;
      slack_channel_id: string;
    }> = [];
    const results: SynthesisAlertResultRow[] = [];
    const seen = new Set<string>();

    for (const account of accounts) {
      if (!account.google_account_id || seen.has(account.google_account_id)) continue;
      seen.add(account.google_account_id);

      try {
        const result = await googleAdsService.getPmaxNetworkData(
          account.google_account_id,
          fmt(startDate),
          fmt(endDate),
        );
        const campaignMap = result.campaigns;

        // A failed query is not a clean "no shifts" result — record it and don't count the account
        // as checked, so the run summary reflects what was actually inspected.
        if (result.networkQueryFailed) {
          accountsWithQueryErrors++;
          queryErrors.push({
            account: account.master_client_name,
            accountId: account.google_account_id,
            error: result.errors.join('; ') || 'unknown query failure',
          });
          console.error(
            `❌ ${account.master_client_name}: PMax data unavailable — ${result.errors.join('; ')}`,
          );
          continue;
        }

        // The product/text split silently degrades to a single SEARCH bucket when this fails, which
        // changes what the alert can say — surface it rather than leaving it invisible.
        if (!result.productSplitAvailable) {
          accountsWithQueryErrors++;
          queryErrors.push({
            account: account.master_client_name,
            accountId: account.google_account_id,
            error: result.errors.join('; ') || 'product split unavailable',
          });
          console.warn(
            `⚠️ ${account.master_client_name}: SEARCH product/text split unavailable — SEARCH kept as one bucket`,
          );
        }

        accountsChecked++;
        if (campaignMap.size === 0) continue;

        // getPmaxNetworkData already splits SEARCH into 'SEARCH (product)' / 'SEARCH (text)', so
        // detection treats them as separate networks — no extra data plumbing needed here.
        const issues: PlatformShiftIssue[] = [];
        for (const campaign of campaignMap.values()) {
          const issue = detectPlatformShift(
            campaign.campaignId,
            campaign.campaignName,
            campaign.networkRows,
            fmt(cutoffDate),
            { start: fmt(perfStart), end: fmt(perfEnd) },
          );
          if (issue) issues.push(issue);
        }
        // Largest single-network shift first.
        issues.sort((a, b) => (b.shifts[0]?.shift ?? 0) - (a.shifts[0]?.shift ?? 0));

        console.log(
          `📊 ${account.master_client_name}: ${campaignMap.size} PMax campaigns, ${issues.length} shifted`,
        );

        if (issues.length === 0) continue;

        const entityId = `site_${account.site_id}_pmax_platform_shift`;
        const entityName = `${account.master_client_name} — PMax Delivery Mix Shift`;

        const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

        for (const issue of issues) {
          const topShift = issue.shifts[0];
          results.push({
            site_id: Number(account.site_id),
            website_name: account.master_client_name,
            entity_id: entityId,
            campaign_id: issue.campaignId,
            campaign_name: issue.campaignName,
            severity: topShift
              ? `${topShift.networkType}_${Math.round(topShift.shift * 100)}pp`
              : 'shift',
            muted: !muteResult.shouldPost,
            spend_usd: roundMoney(issue.totalWindowSpend),
            extra: {
              avg_daily_spend: roundMoney(issue.avgDailySpend),
              top_network: topShift?.networkType ?? null,
              top_shift_pp: topShift ? Math.round(topShift.shift * 1000) / 10 : null,
              cos_recent: issue.performance?.currentCos ?? null,
              cos_baseline: issue.performance?.baselineCos ?? null,
              verdict: issue.performance?.verdict ?? null,
            },
          });
        }

        if (!muteResult.shouldPost) {
          console.log(`[PMaxShift] Skipped (muted): ${entityId} — ${muteResult.reason}`);
          accountsWithIssues++;
          totalIssues += issues.length;
          continue;
        }

        // Each client's own channel (Andrew signed off on client delivery, 2026-09-02). A
        // missing channel means the finding would go nowhere, so skip it loudly rather than
        // dropping it into a channel that belongs to a different client.
        const accountChannel =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : account.slackChannelId;

        if (!accountChannel) {
          console.warn(
            `[PMaxShift] No Slack channel on website_account_team for ${account.master_client_name} ` +
              `(site_id=${account.site_id}) — ${issues.length} issue(s) not delivered`,
          );
          accountsWithIssues++;
          totalIssues += issues.length;
          continue;
        }

        // A forced test-channel run is verification, not a ping: tag nobody, matching what
        // getSlackRouting does for the alerts that take their tags from it.
        const slackTags =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? '' : account.semAnalyst.mention;
        if (!slackTags) {
          console.warn(
            `[PMaxShift] No SEM analyst on website_account_team for ${account.master_client_name} (site_id=${account.site_id})`,
          );
        } else {
          console.log(
            `[PMaxShift] Tagging ${account.semAnalyst.analystName ?? account.semAnalyst.slackId} ` +
              `for ${account.master_client_name} (site_id=${account.site_id})`,
          );
        }

        const blocks = buildPlatformShiftBlocks(account.master_client_name, issues, slackTags);
        const postResult = await slackClient.chat.postMessage({
          channel: accountChannel,
          text: `PMax Delivery Mix Shift — ${account.master_client_name}`,
          blocks,
        });

        if (postResult.ok && postResult.ts) {
          posts.push({
            account: account.master_client_name,
            site_id: account.site_id,
            sem_analyst: account.semAnalyst.analystName,
            slack_tag: slackTags,
            slack_channel_id: accountChannel,
          });
          await muteService.upsertAlertRecord(
            ALERT_RULE_ID,
            entityId,
            entityName,
            accountChannel,
            postResult.ts,
          );
          console.log(`[PMaxShift] ✅ Posted: ${entityName}`);
        } else {
          console.error(`[PMaxShift] ❌ Failed to post alert for ${entityName}`);
        }

        accountsWithIssues++;
        totalIssues += issues.length;
      } catch (e: unknown) {
        console.error(
          `❌ PMax shift check failed for ${account.master_client_name}:`,
          errorMessage(e),
        );
        errors.push({ accountId: account.google_account_id, error: errorMessage(e) });
      }
    }

    const summary = {
      success: true,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      total_issues_found: totalIssues,
      accounts_with_query_errors: accountsWithQueryErrors,
      query_errors: queryErrors.length > 0 ? queryErrors : undefined,
      current_window: `${fmt(cutoffDate)} → ${fmt(endDate)} (3 days)`,
      baseline_window: `${fmt(startDate)} → day before ${fmt(cutoffDate)}`,
      performance_window: `${fmt(perfStart)} → ${fmt(perfEnd)} (${PERF_WINDOW_DAYS} days, excludes last ${CONVERSION_LAG_DAYS} for conversion lag)`,
      execution_time_ms: Date.now() - startTime,
      posts: posts.length > 0 ? posts : undefined,
      results,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    console.log(
      `✅ PMax shift job done: ${accountsChecked} checked, ${accountsWithIssues} with issues, ${totalIssues} total` +
        (accountsWithQueryErrors > 0 ? `, ${accountsWithQueryErrors} with query errors` : ''),
    );
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length + queryErrors.length,
    });
    return res.json(summary);
  } catch (error: unknown) {
    console.error('❌ PMax Platform Shift Alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: errorMessage(error),
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: errorMessage(error),
      execution_time_ms: Date.now() - startTime,
      timestamp: new Date().toISOString(),
    });
  }
};
