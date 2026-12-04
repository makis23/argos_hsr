// apps/server/src/modules/jobs/alerts/cpc-spike/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsService } from './services/google-ads';
import { detectCpcSpike, CpcSpikeIssue } from './services/detection';
import { buildCpcSpikeBlocks } from './services/slack-formatting';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';
import type { SynthesisAlertResultRow } from '@argos/types';

const ALERT_RULE_ID = 'daily_cpc_spike_v1';

const UAT_CHANNEL_ID = 'C0AS8GT28C8';
const TEST_CHANNEL_ID = 'C081R7ZJ00Z';
const TEST_SLACK_TAG = '<@U095XA1B17T>';

function slackChannel(): string {
  return process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL_ID : UAT_CHANNEL_ID;
}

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
    SELECT 
      site_id,
      tier_name,
      target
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

export const cpcSpikeHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/daily-cpc-spike-v1',
    'live',
  );
  console.log('🚀 Starting CPC Spike Alert job...');
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();
    const allDbTargets = await getAllReportingTargets();

    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1);

    const cutoffDate = new Date(endDate);
    cutoffDate.setDate(cutoffDate.getDate() - 6);

    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 36);

    console.log(`📋 Checking ${accounts.length} accounts for CPC spikes...`);

    let accountsChecked = 0;
    let accountsWithIssues = 0;
    let totalIssues = 0;
    const errors: Array<{ accountId: string; error: string }> = [];
    const accountResults: Array<{
      accountId: string;
      client: string;
      status: string;
      campaignsChecked: number;
      issuesFound: number;
    }> = [];
    const slackMessages: Array<{
      accountId: string;
      client: string;
      campaign: string;
      text: string;
    }> = [];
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
        await getSlackRouting(account.site_id);
        const slackChannelId = slackChannel();
        const slackTags = TEST_SLACK_TAG;

        if (!slackChannelId) {
          console.warn(
            `[CpcSpike] No Slack channel configured for ${account.master_client_name} (site_id=${account.site_id}), skipping`,
          );
          accountsChecked++;
          continue;
        }

        console.log(
          `🔍 Checking CPC spikes for ${account.master_client_name} (${account.google_account_id})...`,
        );

        const campaignMap = await googleAdsService.getCpcSpikeDailyData(
          account.google_account_id,
          fmt(startDate),
          fmt(endDate),
        );

        if (campaignMap.size === 0) {
          console.log(`ℹ️ No eligible campaigns found for ${account.master_client_name}`);
          accountResults.push({
            accountId: account.google_account_id,
            client: account.master_client_name,
            status: 'no_campaigns',
            campaignsChecked: 0,
            issuesFound: 0,
          });
          accountsChecked++;
          continue;
        }

        const issues: CpcSpikeIssue[] = [];
        for (const days of campaignMap.values()) {
          const issue = detectCpcSpike(days, siteTargets, fmt(cutoffDate));
          if (issue) issues.push(issue);
        }

        issues.sort((a, b) => {
          const order = { critical: 0, elevated: 1, monitor: 2 };
          return order[a.severity] - order[b.severity];
        });

        console.log(
          `📊 ${account.master_client_name}: ${campaignMap.size} campaigns checked, ${issues.length} CPC spikes`,
        );

        accountResults.push({
          accountId: account.google_account_id,
          client: account.master_client_name,
          status: issues.length > 0 ? 'issues_found' : 'ok',
          campaignsChecked: campaignMap.size,
          issuesFound: issues.length,
        });

        if (issues.length > 0) {
          for (const issue of issues) {
            const entityId = `site_${account.site_id}_cpc_${issue.campaignId}`;
            const entityName = `${account.master_client_name} — ${issue.campaignName}`;

            const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

            results.push({
              site_id: Number(account.site_id),
              website_name: account.master_client_name,
              entity_id: entityId,
              campaign_id: issue.campaignId,
              campaign_name: issue.campaignName,
              label: issue.tierName ?? null,
              severity: issue.severity,
              muted: !muteResult.shouldPost,
              spend_usd: roundMoney(issue.totalSpend7d),
              extra: {
                cpc_change_pct: Math.round(issue.cpcChangePct * 10) / 10,
                cpc_current: issue.cpcCurrent,
                cpc_baseline: issue.cpcBaseline,
                clicks_7d: issue.totalClicks7d,
                cos_ratio: issue.cosRatio,
                vpc_change_pct: issue.vpcChangePct,
              },
            });

            if (!muteResult.shouldPost) {
              console.log(`[CpcSpike] Skipped (muted): ${entityId} — ${muteResult.reason}`);
              continue;
            }

            const blocks = buildCpcSpikeBlocks(account.master_client_name, issue, slackTags);

            const blockText = blocks
              .filter((b: any) => b.type === 'section' && b.text?.text)
              .map((b: any) => b.text.text)
              .join('\n');
            slackMessages.push({
              accountId: account.google_account_id,
              client: account.master_client_name,
              campaign: issue.campaignName,
              text: blockText,
            });

            const postResult = await slackClient.chat.postMessage({
              channel: slackChannelId,
              text: `CPC Spike — ${account.master_client_name} — ${issue.campaignName}`,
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
            } else {
              console.error(`[CpcSpike] ❌ Failed to post alert for ${entityName}`);
            }
          }
          accountsWithIssues++;
          totalIssues += issues.length;
        }

        accountsChecked++;
      } catch (e: unknown) {
        console.error(
          `❌ CPC spike check failed for ${account.master_client_name}:`,
          errorMessage(e),
        );
        errors.push({
          accountId: account.google_account_id,
          error: errorMessage(e),
        });
        accountResults.push({
          accountId: account.google_account_id,
          client: account.master_client_name,
          status: 'error',
          campaignsChecked: 0,
          issuesFound: 0,
        });
        accountsChecked++;
      }
    }

    const summary = {
      success: true,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      total_issues_found: totalIssues,
      accounts: accountResults,
      results,
      slackMessages,
      detection_window: `${fmt(cutoffDate)} → ${fmt(endDate)} (7 days)`,
      baseline_window: `${fmt(startDate)} → day before ${fmt(cutoffDate)} (30 days)`,
      execution_time_ms: Date.now() - startTime,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length,
    });

    console.log(
      `✅ CPC Spike job done: ${accountsChecked} checked, ${accountsWithIssues} with spikes, ${totalIssues} total`,
    );
    return res.json(summary);
  } catch (error: unknown) {
    console.error('❌ CPC Spike Alert job failed:', error);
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
