// apps/server/src/modules/jobs/alerts/campaign-not-serving/handler.ts
//
// ALT-030 — Campaign Not Serving alert.
// Flags enabled campaigns that structurally cannot serve: nothing enabled beneath them down the
// whole path (asset groups for PMax, ad groups and ads elsewhere, product groups for Shopping).
// Live status only — no stored data, no snapshot table.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/887750657
//
// Delivery: #_alerts_uat while under validation, matching the other alerts awaiting sign-off.
// Client-channel rollout is a separate change once Andrew signs off on the findings.
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsService } from './services/google-ads';
import { detectNotServing, NotServingIssue } from './services/detection';
import { semAnalystTagFromRow } from './services/sem-analyst-tag';
import { buildNotServingBlocks } from './services/slack-formatting';
import type { SynthesisAlertResultRow } from '@argos/types';

// #_alerts_uat — where this alert's scheduled runs go while under validation.
const UAT_CHANNEL = 'C0AS8GT28C8';
// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here and
// tags nobody, so a test run never pings an analyst.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'campaign_not_serving_v1';

/** Trailing window for the "last spent" line, pulled only for flagged campaigns. */
const LAST_SPEND_LOOKBACK_DAYS = 30;

function isTestRun(): boolean {
  return process.env.ALERT_FORCE_TEST_CHANNEL === '1';
}

function targetChannel(): string {
  return isTestRun() ? TEST_CHANNEL : UAT_CHANNEL;
}

const fmt = (d: Date) => d.toISOString().split('T')[0]!;

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface AccountConfig {
  google_account_id: string;
  master_client_name: string;
  site_id: string;
  semAnalyst: ReturnType<typeof semAnalystTagFromRow>;
}

async function getActiveAccounts(): Promise<AccountConfig[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(`
      SELECT ga.id AS google_account_id,
             w.name AS master_client_name,
             ga.site_id,
             wat.sem_analyst_slack_id,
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
    }));
  } finally {
    connection.release();
  }
}

function synthesisRows(
  account: AccountConfig,
  issues: NotServingIssue[],
  muted: boolean,
): SynthesisAlertResultRow[] {
  const entityId = `site_${account.site_id}_campaign_not_serving`;
  return issues.map((issue) => ({
    site_id: Number(account.site_id),
    website_name: account.master_client_name,
    entity_id: entityId,
    campaign_id: issue.campaignId,
    campaign_name: issue.campaignName,
    severity: issue.faultLevel,
    muted,
    // The daily budget is what the campaign is set up to spend and currently is not — that is the
    // delivery at risk for as long as it stays broken.
    at_risk_usd: roundMoney(issue.dailyBudget),
    extra: {
      channel_type: issue.channelType,
      fault_detail: issue.faultDetail,
      last_spend_date: issue.lastSpendDate,
    },
  }));
}

export const campaignNotServingHandler = async (_req: Request, res: Response) => {
  console.log('🚀 Starting Campaign Not Serving alert job...');
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/campaign-not-serving',
    isTestRun() ? 'test' : 'live',
  );
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();
    const channel = targetChannel();

    const spendEnd = new Date();
    const spendStart = new Date(spendEnd);
    spendStart.setDate(spendStart.getDate() - (LAST_SPEND_LOOKBACK_DAYS - 1));

    console.log(
      `📋 Checking ${accounts.length} accounts for enabled campaigns with no serving path...`,
    );
    console.log(`   Posting to ${channel}${isTestRun() ? ' (forced test channel, no tags)' : ''}`);

    let accountsChecked = 0;
    let accountsWithIssues = 0;
    let totalIssues = 0;
    let campaignsEvaluated = 0;
    let accountsWithQueryErrors = 0;
    const errors: Array<{ accountId: string; account: string; error: string }> = [];
    // A failed query is not a clean "everything is serving" — record it so a broken account is
    // visible in the run log rather than silently counted as healthy.
    const queryErrors: Array<{ account: string; accountId: string; error: string }> = [];
    const posts: Array<{
      account: string;
      site_id: string;
      sem_analyst: string | null;
      slack_tag: string;
      issues: number;
    }> = [];
    const results: SynthesisAlertResultRow[] = [];
    const seen = new Set<string>();

    for (const account of accounts) {
      if (!account.google_account_id || seen.has(account.google_account_id)) continue;
      seen.add(account.google_account_id);

      try {
        const snapshot = await googleAdsService.getServingSnapshot(account.google_account_id);

        if (snapshot.campaignQueryFailed) {
          accountsWithQueryErrors++;
          queryErrors.push({
            account: account.master_client_name,
            accountId: account.google_account_id,
            error: snapshot.errors.join('; ') || 'campaign query failed',
          });
          console.error(
            `❌ ${account.master_client_name}: campaign list unavailable — ${snapshot.errors.join('; ')}`,
          );
          continue;
        }

        // A child-level query failing means some campaigns could not be judged. Detection skips
        // those rather than flagging them, but the account is not a clean read either.
        if (
          snapshot.assetGroupQueryFailed ||
          snapshot.adGroupQueryFailed ||
          snapshot.adQueryFailed ||
          snapshot.shoppingListingQueryFailed
        ) {
          accountsWithQueryErrors++;
          queryErrors.push({
            account: account.master_client_name,
            accountId: account.google_account_id,
            error: snapshot.errors.join('; ') || 'serving-path query failed',
          });
          console.warn(
            `⚠️ ${account.master_client_name}: partial serving-path read — ${snapshot.errors.join('; ')}`,
          );
        }

        accountsChecked++;

        const detection = detectNotServing(snapshot);
        campaignsEvaluated += detection.campaignsEvaluated;

        console.log(
          `📊 ${account.master_client_name}: ${detection.campaignsEvaluated} enabled campaigns evaluated, ` +
            `${detection.issues.length} not serving` +
            (detection.skipped.length > 0 ? `, ${detection.skipped.length} skipped` : ''),
        );

        if (detection.issues.length === 0) continue;

        // Metrics only for campaigns already flagged.
        const lastSpend = await googleAdsService.getLastSpendDates(
          account.google_account_id,
          detection.issues.map((i) => i.campaignId),
          fmt(spendStart),
          fmt(spendEnd),
        );
        for (const issue of detection.issues) {
          issue.lastSpendDate = lastSpend.get(issue.campaignId) ?? null;
        }

        const entityId = `site_${account.site_id}_campaign_not_serving`;
        const entityName = `${account.master_client_name} — Campaign Not Serving`;

        const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
        results.push(...synthesisRows(account, detection.issues, !muteResult.shouldPost));

        accountsWithIssues++;
        totalIssues += detection.issues.length;

        if (!muteResult.shouldPost) {
          console.log(`[CampaignNotServing] Skipped (muted): ${entityId} — ${muteResult.reason}`);
          continue;
        }

        // A forced test-channel run is verification, not a ping: tag nobody.
        const slackTags = isTestRun() ? '' : account.semAnalyst.mention;
        if (!slackTags && !isTestRun()) {
          console.warn(
            `[CampaignNotServing] No SEM analyst on website_account_team for ` +
              `${account.master_client_name} (site_id=${account.site_id})`,
          );
        }

        const blocks = buildNotServingBlocks(
          account.master_client_name,
          detection.issues,
          slackTags,
        );
        const postResult = await slackClient.chat.postMessage({
          channel,
          text: `Campaign Not Serving — ${account.master_client_name}`,
          blocks,
        });

        if (postResult.ok && postResult.ts) {
          posts.push({
            account: account.master_client_name,
            site_id: account.site_id,
            sem_analyst: account.semAnalyst.analystName,
            slack_tag: slackTags,
            issues: detection.issues.length,
          });
          await muteService.upsertAlertRecord(
            ALERT_RULE_ID,
            entityId,
            entityName,
            channel,
            postResult.ts,
          );
          console.log(`[CampaignNotServing] ✅ Posted: ${entityName}`);
        } else {
          console.error(`[CampaignNotServing] ❌ Failed to post alert for ${entityName}`);
        }
      } catch (e: unknown) {
        console.error(
          `❌ Campaign Not Serving check failed for ${account.master_client_name}:`,
          errorMessage(e),
        );
        errors.push({
          accountId: account.google_account_id,
          account: account.master_client_name,
          error: errorMessage(e),
        });
      }
    }

    const summary = {
      success: true,
      channel,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      campaigns_evaluated: campaignsEvaluated,
      total_issues_found: totalIssues,
      accounts_with_query_errors: accountsWithQueryErrors,
      query_errors: queryErrors.length > 0 ? queryErrors : undefined,
      last_spend_window: `${fmt(spendStart)} → ${fmt(spendEnd)}`,
      execution_time_ms: Date.now() - startTime,
      posts: posts.length > 0 ? posts : undefined,
      results,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    console.log(
      `✅ Campaign Not Serving job done: ${accountsChecked} accounts checked, ` +
        `${campaignsEvaluated} campaigns evaluated, ${totalIssues} not serving` +
        (accountsWithQueryErrors > 0 ? `, ${accountsWithQueryErrors} with query errors` : ''),
    );

    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length + queryErrors.length,
    });

    return res.status(200).json(summary);
  } catch (error: unknown) {
    console.error('❌ Campaign Not Serving job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: errorMessage(error),
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: errorMessage(error),
      timestamp: new Date().toISOString(),
    });
  }
};
