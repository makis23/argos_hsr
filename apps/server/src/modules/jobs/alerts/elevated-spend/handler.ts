// apps/server/src/modules/jobs/alerts/elevated-spend/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsService } from './services/google-ads';
import { getBingMtdSpendByLabel } from './services/bing-ads';
import { detectElevatedSpend, ElevatedSpendIssue } from './services/detection';
import { buildElevatedSpendBlocks } from './services/slack-formatting';
import { logJobExecution } from '../../utils';
import { buildSlackTags } from '../../services/slack/tags';
import { alertRunLogger } from '../../services/alertRunLogger';
import type { SynthesisAlertResultRow } from '@argos/types';

const ALERT_RULE_ID = 'daily_elevated_spend_v1';
const UAT_CHANNEL = 'C0AS8GT28C8';
const TEST_CHANNEL = 'C081R7ZJ00Z';
const SLACK_TAG = '<@U095XA1B17T>';

function slackChannel(): string {
  return process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : UAT_CHANNEL;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const fmt = (d: Date) => d.toISOString().split('T')[0]!;

function getDatesForMtd(): {
  startDate: string;
  endDate: string;
  daysElapsed: number;
  daysInMonth: number;
  dayOfMonth: number;
} {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const dayOfMonth = today.getDate();
  const daysElapsed = yesterday.getDate(); // days 1..N completed yesterday

  const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;

  return { startDate, endDate: fmt(yesterday), daysElapsed, daysInMonth, dayOfMonth };
}

interface GoogleAccountRow extends RowDataPacket {
  id: string;
  site_id: number;
  site_name: string;
}

interface BingAccountRow extends RowDataPacket {
  id: string;
  site_id: number;
}

interface ReportingTargetRow extends RowDataPacket {
  site_id: number;
  tier_name: string;
  target: number;
}

async function getActiveGoogleAccounts(): Promise<GoogleAccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<GoogleAccountRow[]>(`
      SELECT ga.id, ga.site_id, w.name AS site_name
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY ga.site_id
    `);
    return rows;
  } finally {
    connection.release();
  }
}

async function getActiveBingAccounts(): Promise<BingAccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<BingAccountRow[]>(`
      SELECT id, site_id
      FROM bing_accounts
      WHERE start_date IS NOT NULL
        AND CAST(start_date AS CHAR) != '<NA>'
      ORDER BY site_id
    `);
    return rows;
  } finally {
    connection.release();
  }
}

async function getAllReportingTargets(): Promise<
  Map<number, Array<{ tier_name: string; target: number }>>
> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<ReportingTargetRow[]>(`
      SELECT site_id, tier_name, target
      FROM reporting_targets
      WHERE tier_name IS NOT NULL
        AND target IS NOT NULL
      ORDER BY site_id, tier_name
    `);

    const map = new Map<number, Array<{ tier_name: string; target: number }>>();
    for (const row of rows) {
      const siteId = Number(row.site_id);
      if (!map.has(siteId)) map.set(siteId, []);
      map.get(siteId)!.push({ tier_name: row.tier_name, target: Number(row.target) });
    }
    return map;
  } finally {
    connection.release();
  }
}

export const elevatedSpendHandler = async (req: Request, res: Response) => {
  console.log('🚀 Starting Elevated Spend Alert job...');
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/elevated-spend',
    'uat',
  );
  const startTime = Date.now();
  await logJobExecution('daily_elevated_spend_v1');

  try {
    const { startDate, endDate, daysElapsed, daysInMonth, dayOfMonth } = getDatesForMtd();

    // Exclusion: insufficient MTD data for reliable projection (Confluence spec)
    if (dayOfMonth <= 6) {
      console.log(`[ElevatedSpend] Day ${dayOfMonth} of month — skipping (days 1-6 excluded).`);
      const body = {
        success: true,
        message: `Day ${dayOfMonth} of month — alert skipped (runs from day 7 onward)`,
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

    console.log(
      `[ElevatedSpend] MTD window: ${startDate} → ${endDate} (${daysElapsed}/${daysInMonth} days)`,
    );

    const slackClient = getSlackClient();
    const [googleAccounts, bingAccounts, allTargets] = await Promise.all([
      getActiveGoogleAccounts(),
      getActiveBingAccounts(),
      getAllReportingTargets(),
    ]);

    console.log(
      `[ElevatedSpend] ${googleAccounts.length} Google accounts, ${bingAccounts.length} Bing accounts`,
    );

    // Build site metadata map from Google accounts (they carry site_name)
    const siteNames = new Map<number, string>();
    for (const acc of googleAccounts) {
      if (!siteNames.has(acc.site_id)) siteNames.set(acc.site_id, acc.site_name);
    }

    // Collect all unique site IDs that have at least one reporting target configured
    const sitesWithTargets = new Set<number>([...allTargets.keys()]);

    // Group account IDs by site
    const googleBySite = new Map<number, string[]>();
    for (const acc of googleAccounts) {
      if (!sitesWithTargets.has(acc.site_id)) continue;
      if (!googleBySite.has(acc.site_id)) googleBySite.set(acc.site_id, []);
      googleBySite.get(acc.site_id)!.push(String(acc.id));
    }

    const bingBySite = new Map<number, string[]>();
    for (const acc of bingAccounts) {
      if (!sitesWithTargets.has(acc.site_id)) continue;
      if (!bingBySite.has(acc.site_id)) bingBySite.set(acc.site_id, []);
      bingBySite.get(acc.site_id)!.push(String(acc.id));
    }

    // All sites to process = union of sites with Google or Bing accounts AND targets
    const allSiteIds = new Set([...googleBySite.keys(), ...bingBySite.keys()]);
    console.log(`[ElevatedSpend] Processing ${allSiteIds.size} sites with reporting targets`);

    const channel = slackChannel();
    let sitesChecked = 0;
    let sitesWithIssues = 0;
    let totalIssues = 0;
    const errors: Array<{ siteId: number; error: string }> = [];
    const results: SynthesisAlertResultRow[] = [];

    for (const siteId of allSiteIds) {
      const siteName = siteNames.get(siteId) ?? `Site ${siteId}`;
      const siteTargets = allTargets.get(siteId) ?? [];

      try {
        // Aggregate label → {spend, revenue} across all Google accounts for this site
        const combined = new Map<string, { spend: number; revenue: number }>();

        const googleIds = googleBySite.get(siteId) ?? [];
        const seenGoogleIds = new Set<string>();
        for (const accountId of googleIds) {
          if (seenGoogleIds.has(accountId)) continue;
          seenGoogleIds.add(accountId);

          console.log(`[ElevatedSpend] Fetching Google Ads MTD for ${siteName} (${accountId})`);
          const data = await googleAdsService.getMtdSpendByLabel(accountId, startDate, endDate);
          for (const [label, metrics] of data) {
            const existing = combined.get(label) ?? { spend: 0, revenue: 0 };
            existing.spend += metrics.spend;
            existing.revenue += metrics.revenue;
            combined.set(label, existing);
          }
        }

        const bingIds = bingBySite.get(siteId) ?? [];
        const seenBingIds = new Set<string>();
        for (const accountId of bingIds) {
          if (seenBingIds.has(accountId)) continue;
          seenBingIds.add(accountId);

          console.log(`[ElevatedSpend] Fetching Bing Ads MTD for ${siteName} (${accountId})`);
          try {
            const data = await getBingMtdSpendByLabel(accountId, startDate, endDate);
            for (const [label, metrics] of data) {
              const existing = combined.get(label) ?? { spend: 0, revenue: 0 };
              existing.spend += metrics.spend;
              existing.revenue += metrics.revenue;
              combined.set(label, existing);
            }
          } catch (bingErr) {
            console.error(
              `[ElevatedSpend] Bing fetch failed for ${siteName} (${accountId}):`,
              errorMessage(bingErr),
            );
          }
        }

        if (combined.size === 0) {
          console.log(`[ElevatedSpend] No label data for ${siteName}`);
          sitesChecked++;
          continue;
        }

        const issues: ElevatedSpendIssue[] = [];

        for (const [labelName, metrics] of combined) {
          const targetRow = siteTargets.find((t) => t.tier_name === labelName);
          if (!targetRow) continue;

          const issue = detectElevatedSpend(
            {
              labelName,
              mtdSpend: metrics.spend,
              mtdRevenue: metrics.revenue,
              daysElapsed,
              daysInMonth,
            },
            targetRow.target,
          );
          if (issue) issues.push(issue);
        }

        // Sort: critical first, then elevated, then monitor
        issues.sort((a, b) => {
          const order = { critical: 0, elevated: 1, monitor: 2 };
          return order[a.severity] - order[b.severity];
        });

        console.log(
          `[ElevatedSpend] ${siteName}: ${combined.size} labels checked, ${issues.length} elevated`,
        );

        for (const issue of issues) {
          const entityId = `site_${siteId}_elevated_spend_${issue.labelName}`;
          const entityName = `${siteName} — ${issue.labelName}`;

          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

          results.push({
            site_id: siteId,
            website_name: siteName,
            entity_id: entityId,
            label: issue.labelName,
            severity: issue.severity,
            muted: !muteResult.shouldPost,
            at_risk_usd: roundMoney(issue.atRiskAmount),
            spend_usd: roundMoney(issue.mtdSpend),
            extra: {
              mtd_revenue: roundMoney(issue.mtdRevenue),
              current_cos: issue.currentCos,
              target_cos: issue.targetCos,
              cos_ratio: issue.cosRatio,
              projected_spend: roundMoney(issue.projectedSpend),
            },
          });

          if (!muteResult.shouldPost) {
            console.log(`[ElevatedSpend] Muted: ${entityName} (${muteResult.reason})`);
            continue;
          }

          const slackTag = await buildSlackTags(SLACK_TAG, siteId);
          const blocks = buildElevatedSpendBlocks(siteName, issue, slackTag);
          const postResult = await slackClient.chat.postMessage({
            channel,
            text: `Elevated Spend — ${siteName} — ${issue.labelName}`,
            blocks,
          });

          if (postResult.ok && postResult.ts) {
            await muteService.upsertAlertRecord(
              ALERT_RULE_ID,
              entityId,
              entityName,
              channel,
              postResult.ts,
            );
            console.log(`[ElevatedSpend] ✅ Posted: ${entityName}`);
          } else {
            console.error(`[ElevatedSpend] ❌ Slack post failed for ${entityName}`);
          }
        }

        if (issues.length > 0) {
          sitesWithIssues++;
          totalIssues += issues.length;
        }
        sitesChecked++;
      } catch (e: unknown) {
        console.error(`[ElevatedSpend] ❌ Failed for ${siteName}:`, errorMessage(e));
        errors.push({ siteId, error: errorMessage(e) });
        sitesChecked++;
      }
    }

    const summary = {
      success: true,
      sites_checked: sitesChecked,
      sites_with_issues: sitesWithIssues,
      total_issues_found: totalIssues,
      mtd_window: `${startDate} → ${endDate} (${daysElapsed}/${daysInMonth} days)`,
      execution_time_ms: Date.now() - startTime,
      results,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    console.log(
      `✅ Elevated Spend job done: ${sitesChecked} sites checked, ${sitesWithIssues} with issues, ${totalIssues} total`,
    );
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked: sitesChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length,
    });
    return res.json(summary);
  } catch (error: unknown) {
    console.error('[ElevatedSpend] ❌ Fatal error:', error);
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
