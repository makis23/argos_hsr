// apps/server/src/modules/jobs/alerts/inefficient-pmax-spend/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';
import { googleAdsService } from './services/google-ads';
import { detectPmaxIssue, PmaxIssue } from './services/detection';
import { buildPmaxAlertBlocks } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';
import type { SynthesisAlertResultRow } from '@argos/types';

const ALERT_RULE_ID = 'daily_pmax_v1';
const TEST_CHANNEL = 'C081R7ZJ00Z';

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

const fmt = (d: Date) => d.toISOString().split('T')[0]!;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

interface AccountConfig {
  google_account_id: string;
  master_client_name: string;
  site_id: string;
}

interface ReportingTarget {
  site_id: number;
  tier_name: string;
  target: number;
}

async function getActiveAccounts(): Promise<AccountConfig[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(`
      SELECT ga.id AS google_account_id, w.name AS master_client_name, ga.site_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY w.name
    `);
    return rows.map((row) => ({
      google_account_id: String(row.google_account_id),
      master_client_name: row.master_client_name || 'Unknown Client',
      site_id: String(row.site_id),
    }));
  } finally {
    connection.release();
  }
}

async function getAllReportingTargets(): Promise<ReportingTarget[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT site_id, tier_name, target
    FROM reporting_targets
    WHERE tier_name IS NOT NULL
      AND target IS NOT NULL
    ORDER BY site_id, tier_name
  `);
  return rows.map((row) => ({
    site_id: parseInt(String(row.site_id), 10),
    tier_name: String(row.tier_name),
    target: parseFloat(String(row.target)),
  }));
}

export const inefficientPmaxHandler = async (req: Request, res: Response) => {
  console.log('🚀 Starting Inefficient PMax Spend Alert job...');
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/daily-pmax-v1',
    'live',
  );
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();
    const allDbTargets = await getAllReportingTargets();

    // endDate = yesterday; 14-day window: yesterday back to 13 days ago
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1);

    // 3-day recent window: cutoffDate → endDate
    const cutoffDate = new Date(endDate);
    cutoffDate.setDate(cutoffDate.getDate() - 2);

    // startDate = 13 days before endDate (14 days total)
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 13);

    console.log(`📋 Checking ${accounts.length} accounts for inefficient PMax spend...`);
    console.log(`   Recent window: ${fmt(cutoffDate)} → ${fmt(endDate)} (3 days)`);
    console.log(`   Baseline window: ${fmt(startDate)} → day before ${fmt(cutoffDate)} (11 days)`);

    let accountsChecked = 0;
    let accountsWithIssues = 0;
    let totalIssues = 0;
    const errors: Array<{ accountId: string; error: string }> = [];
    const results: SynthesisAlertResultRow[] = [];

    const seenAccountIds = new Set<string>();

    for (const account of accounts) {
      if (!account.google_account_id) continue;
      if (seenAccountIds.has(account.google_account_id)) continue;
      seenAccountIds.add(account.google_account_id);

      const siteTargets = allDbTargets.filter(
        (t) => t.site_id.toString() === account.site_id.toString(),
      );

      try {
        console.log(
          `🔍 Checking PMax campaigns for ${account.master_client_name} (${account.google_account_id})...`,
        );

        const campaignMap = await googleAdsService.getPmaxCampaignData(
          account.google_account_id,
          fmt(startDate),
          fmt(endDate),
        );

        if (campaignMap.size === 0) {
          console.log(`ℹ️ No PMax campaigns found for ${account.master_client_name}`);
          accountsChecked++;
          continue;
        }

        const issues: PmaxIssue[] = [];
        for (const campaign of campaignMap.values()) {
          const issue = detectPmaxIssue(
            campaign.campaignId,
            campaign.campaignName,
            campaign.labels,
            campaign.days,
            campaign.networkRows,
            siteTargets,
            fmt(cutoffDate),
          );
          if (issue) issues.push(issue);
        }

        // Sort: active_hangover first, then stop_loss, then reach_expansion
        const order: Record<string, number> = {
          active_hangover: 0,
          stop_loss: 1,
          reach_expansion: 2,
        };
        issues.sort((a, b) => (order[a.issueType] ?? 3) - (order[b.issueType] ?? 3));

        console.log(
          `📊 ${account.master_client_name}: ${campaignMap.size} PMax campaigns checked, ${issues.length} flagged`,
        );

        if (issues.length > 0) {
          const entityId = `site_${account.site_id}_pmax_inefficient`;
          const entityName = `${account.master_client_name} — Inefficient PMax Spend`;

          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

          for (const issue of issues) {
            results.push({
              site_id: Number(account.site_id),
              website_name: account.master_client_name,
              entity_id: entityId,
              campaign_id: issue.campaignId,
              campaign_name: issue.campaignName,
              label: issue.tierName ?? null,
              severity: issue.issueType,
              muted: !muteResult.shouldPost,
              spend_usd: roundMoney(issue.totalSpend3d),
              extra: {
                issue_type: issue.issueType,
                cos_ratio: issue.cosRatio,
                cpc_recent: issue.cpcRecent,
                cpc_baseline: issue.cpcBaseline,
                consecutive_days_no_conversion: issue.consecutiveDaysNoConversion,
              },
            });
          }

          if (!muteResult.shouldPost) {
            console.log(`[PMax] Skipped (muted): ${entityId} — ${muteResult.reason}`);
          } else {
            const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(
              account.site_id,
            );
            const slackChannelId =
              process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

            if (!slackChannelId) {
              console.warn(
                `[PMax] No Slack channel configured for ${account.master_client_name} (site_id=${account.site_id}), skipping`,
              );
            } else {
              const blocks = buildPmaxAlertBlocks(account.master_client_name, issues, slackTags);

              const postResult = await slackClient.chat.postMessage({
                channel: slackChannelId,
                text: `Inefficient PMax Spend — ${account.master_client_name}`,
                blocks,
              });

              if (postResult.ok && postResult.ts) {
                await muteService.upsertAlertRecord(
                  ALERT_RULE_ID,
                  entityId,
                  entityName,
                  slackChannelId,
                  postResult.ts,
                );
                console.log(`[PMax] ✅ Posted: ${entityName}`);
              } else {
                console.error(`[PMax] ❌ Failed to post alert for ${entityName}`);
              }
            }
          }

          accountsWithIssues++;
          totalIssues += issues.length;
        }

        accountsChecked++;
      } catch (e: unknown) {
        console.error(`❌ PMax check failed for ${account.master_client_name}:`, errorMessage(e));
        errors.push({ accountId: account.google_account_id, error: errorMessage(e) });
        accountsChecked++;
      }
    }

    const summary = {
      success: true,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      total_issues_found: totalIssues,
      recent_window: `${fmt(cutoffDate)} → ${fmt(endDate)} (3 days)`,
      baseline_window: `${fmt(startDate)} → day before ${fmt(cutoffDate)} (11 days)`,
      execution_time_ms: Date.now() - startTime,
      results,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    console.log(
      `✅ PMax job done: ${accountsChecked} checked, ${accountsWithIssues} with issues, ${totalIssues} total`,
    );
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length,
    });
    return res.json(summary);
  } catch (error: unknown) {
    console.error('❌ Inefficient PMax Alert job failed:', error);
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
