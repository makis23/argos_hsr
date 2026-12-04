// apps/server/src/modules/jobs/alerts/conversion-rate-drop/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';

import { cvrGoogleAdsService } from './services/google-ads';
import { detectCvrDrop, CvrDropIssue } from './services/detection';
import { buildCvrDropBlocks, buildCvrMonitorDigestBlocks } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';
import type { SynthesisAlertResultRow } from '@argos/types';

const ALERT_RULE_ID = 'daily_cvr_drop_v1';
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
    WHERE tier_name IS NOT NULL AND target IS NOT NULL
    ORDER BY site_id, tier_name
  `);
  return rows.map((row) => ({
    site_id: parseInt(String(row.site_id), 10),
    tier_name: String(row.tier_name),
    target: parseFloat(String(row.target)),
  }));
}

export const cvrDropHandler = async (req: Request, res: Response) => {
  console.log('🚀 Starting CVR Drop Alert job...');
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/daily-cvr-drop-v1',
    'live',
  );
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();
    const allDbTargets = await getAllReportingTargets();

    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1); // yesterday

    const cutoffDate = new Date(endDate);
    cutoffDate.setDate(cutoffDate.getDate() - 6); // start of 7-day detection window

    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 36); // 37 days of data

    console.log(`📋 Checking ${accounts.length} accounts for CVR drops...`);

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
        const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(account.site_id);
        const slackChannelId =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

        if (!slackChannelId) {
          console.warn(
            `[CvrDrop] No Slack channel configured for ${account.master_client_name} (site_id=${account.site_id}), skipping`,
          );
          accountsChecked++;
          continue;
        }

        console.log(
          `🔍 Checking CVR drops for ${account.master_client_name} (${account.google_account_id})...`,
        );

        const { campaignMap, hasLagData } = await cvrGoogleAdsService.getCvrDailyData(
          account.google_account_id,
          fmt(startDate),
          fmt(endDate),
        );

        if (!hasLagData) {
          console.log(
            `⚠️ [CvrDrop] No lag data for ${account.master_client_name} — running without correction`,
          );
        }

        if (campaignMap.size === 0) {
          console.log(`ℹ️ No eligible campaigns for ${account.master_client_name}`);
          accountsChecked++;
          continue;
        }

        const issues: CvrDropIssue[] = [];
        for (const days of campaignMap.values()) {
          const issue = detectCvrDrop(days, siteTargets, fmt(cutoffDate), hasLagData);
          if (issue) issues.push(issue);
        }

        // Sort: critical first, then elevated, then monitor
        issues.sort((a, b) => {
          const order = { critical: 0, elevated: 1, monitor: 2 };
          return order[a.severity] - order[b.severity];
        });

        console.log(
          `📊 ${account.master_client_name}: ${campaignMap.size} campaigns, ${issues.length} CVR drops`,
        );

        if (issues.length === 0) {
          accountsChecked++;
          continue;
        }

        for (const issue of issues) {
          results.push({
            site_id: Number(account.site_id),
            website_name: account.master_client_name,
            entity_id: `site_${account.site_id}_cvr_${issue.campaignId}`,
            campaign_id: issue.campaignId,
            campaign_name: issue.campaignName,
            label: issue.labels[0] ?? null,
            severity: issue.severity,
            spend_usd: roundMoney(issue.recentCost),
            extra: {
              cvr_change_pct: Math.round(issue.cvrChangePct * 10) / 10,
              baseline_cvr: issue.baselineCvr,
              current_cvr: issue.currentCvr,
              recent_clicks: issue.recentClicks,
              recent_conv_value: roundMoney(issue.recentConvValue),
              current_cos: issue.currentCos,
              target_cos: issue.targetCos,
              is_broken_tracking: issue.isBrokenTracking,
            },
          });
        }

        const allMonitor = issues.every((i) => i.severity === 'monitor');

        if (allMonitor) {
          // Post a single compact digest for Monitor-only accounts
          const entityId = `site_${account.site_id}_cvr_monitor_digest`;
          const entityName = `${account.master_client_name} — CVR monitor digest`;

          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
          if (muteResult.shouldPost) {
            const blocks = buildCvrMonitorDigestBlocks(
              account.master_client_name,
              issues,
              slackTags,
            );
            const postResult = await slackClient.chat.postMessage({
              channel: slackChannelId,
              text: `CVR Watch — ${account.master_client_name}`,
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
              console.log(`[CvrDrop] ✅ Monitor digest posted: ${entityName}`);
            } else {
              console.error(`[CvrDrop] ❌ Failed to post monitor digest for ${entityName}`);
            }
          } else {
            console.log(`[CvrDrop] Muted (${muteResult.reason}): ${entityName}`);
          }
        } else {
          // Post individual alerts for Critical and Elevated issues
          for (const issue of issues.filter((i) => i.severity !== 'monitor')) {
            const entityId = `site_${account.site_id}_cvr_${issue.campaignId}`;
            const entityName = `${account.master_client_name} — ${issue.campaignName}`;

            const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
            if (!muteResult.shouldPost) {
              console.log(`[CvrDrop] Muted (${muteResult.reason}): ${entityId}`);
              continue;
            }

            const blocks = buildCvrDropBlocks(account.master_client_name, issue, slackTags);
            const postResult = await slackClient.chat.postMessage({
              channel: slackChannelId,
              text: `CVR Drop — ${account.master_client_name} — ${issue.campaignName}`,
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
              console.log(`[CvrDrop] ✅ Posted: ${entityName} (${issue.severity})`);
            } else {
              console.error(`[CvrDrop] ❌ Failed to post: ${entityName}`);
            }
          }

          // Post a digest for any Monitor-level issues in the same account
          const monitorIssues = issues.filter((i) => i.severity === 'monitor');
          if (monitorIssues.length > 0) {
            const entityId = `site_${account.site_id}_cvr_monitor_digest`;
            const entityName = `${account.master_client_name} — CVR monitor digest`;
            const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
            if (muteResult.shouldPost) {
              const blocks = buildCvrMonitorDigestBlocks(
                account.master_client_name,
                monitorIssues,
                slackTags,
              );
              const postResult = await slackClient.chat.postMessage({
                channel: slackChannelId,
                text: `CVR Watch — ${account.master_client_name}`,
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
              }
            }
          }
        }

        accountsWithIssues++;
        totalIssues += issues.length;
        accountsChecked++;
      } catch (e: unknown) {
        console.error(
          `❌ CVR drop check failed for ${account.master_client_name}:`,
          errorMessage(e),
        );
        errors.push({ accountId: account.google_account_id, error: errorMessage(e) });
        accountsChecked++;
      }
    }

    const summary = {
      success: true,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      total_issues_found: totalIssues,
      detection_window: `${fmt(cutoffDate)} → ${fmt(endDate)} (7 days)`,
      baseline_window: `${fmt(startDate)} → day before ${fmt(cutoffDate)} (30 days)`,
      execution_time_ms: Date.now() - startTime,
      results,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    console.log(
      `✅ CVR Drop job done: ${accountsChecked} checked, ${accountsWithIssues} with drops, ${totalIssues} total`,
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
    console.error('❌ CVR Drop Alert job failed:', error);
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
