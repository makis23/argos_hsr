// apps/server/src/modules/dev-tools/revenue-synthesis/periodAlerts.ts
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import type { SynthesisPeriodAlertRun } from '@argos/types';
import { alertRuleLabel, TRIANGLE_RULE_IDS, SECONDARY_RULE_IDS } from './alertRules';
import { getSynthesisSchemaCaps } from './schemaCaps';

const LOG_MATCH_RULE_IDS = new Set([...TRIANGLE_RULE_IDS, ...SECONDARY_RULE_IDS]);

type SummaryJson = {
  results?: Array<{
    site_id?: number | string;
    website_name?: string;
    entity_id?: string;
    campaign_id?: string | null;
    campaign_name?: string | null;
    label?: string | null;
    severity?: string | null;
    at_risk_usd?: number | null;
    spend_usd?: number | null;
  }>;
};

function parseSummary(raw: unknown): SummaryJson | null {
  if (!raw) return null;
  try {
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as SummaryJson;
  } catch {
    return null;
  }
}

function siteRowsFromSummary(summary: SummaryJson | null, websiteId: number, websiteName: string) {
  const idStr = String(websiteId);
  return (summary?.results || []).filter(
    (r) => String(r.site_id) === idStr || r.website_name === websiteName,
  );
}

function mapRun(
  row: RowDataPacket,
  websiteId: number,
  websiteName: string,
  joinSource: 'website_id_column' | 'summary_json',
): SynthesisPeriodAlertRun | null {
  const summary = parseSummary(row.summary_json);
  const siteRows = siteRowsFromSummary(summary, websiteId, websiteName);

  if (joinSource === 'summary_json' && siteRows.length === 0) return null;

  return {
    logId: Number(row.id),
    alertRuleId: String(row.alert_rule_id),
    alertLabel: alertRuleLabel(String(row.alert_rule_id)),
    startedAt:
      row.started_at instanceof Date ? row.started_at.toISOString() : String(row.started_at),
    success: row.success == null ? null : Boolean(row.success),
    channelMode: (row.channel_mode as string | null) ?? null,
    joinSource,
    triangle: TRIANGLE_RULE_IDS.has(String(row.alert_rule_id)),
    results: siteRows.map((r) => ({
      entityId: r.entity_id ?? null,
      campaignId: r.campaign_id ?? null,
      campaignName: r.campaign_name ?? null,
      label: r.label ?? null,
      severity: r.severity ?? null,
      atRiskUsd: r.at_risk_usd ?? null,
      spendUsd: r.spend_usd ?? null,
    })),
  };
}

/** Alert runs for one website × period — prefers job_execution_logs.website_id, JSON fallback. */
export async function fetchPeriodAlertRuns(
  websiteId: number,
  websiteName: string,
  from: string,
  toExclusive: string,
): Promise<SynthesisPeriodAlertRun[]> {
  const connection = await argosPool.getConnection();
  try {
    const fromDt = `${from} 00:00:00`;
    const toDt = `${toExclusive} 00:00:00`;
    const byId = new Map<number, SynthesisPeriodAlertRun>();
    const { alertLogWebsiteId } = await getSynthesisSchemaCaps();

    if (alertLogWebsiteId) {
      const [direct] = await connection.execute<RowDataPacket[]>(
        `SELECT id, alert_rule_id, website_id, started_at, success, channel_mode, summary_json
         FROM job_execution_logs
         WHERE website_id = ?
           AND started_at >= ?
           AND started_at < ?
         ORDER BY started_at DESC
         LIMIT 120`,
        [websiteId, fromDt, toDt],
      );
      for (const row of direct) {
        const mapped = mapRun(row, websiteId, websiteName, 'website_id_column');
        if (mapped) byId.set(mapped.logId, mapped);
      }

      const [portfolio] = await connection.execute<RowDataPacket[]>(
        `SELECT id, alert_rule_id, website_id, started_at, success, channel_mode, summary_json
         FROM job_execution_logs
         WHERE started_at >= ?
           AND started_at < ?
           AND summary_json IS NOT NULL
           AND (website_id IS NULL OR website_id <> ?)
         ORDER BY started_at DESC
         LIMIT 400`,
        [fromDt, toDt, websiteId],
      );

      for (const row of portfolio) {
        const logId = Number(row.id);
        if (byId.has(logId)) continue;
        if (!LOG_MATCH_RULE_IDS.has(String(row.alert_rule_id))) continue;
        const mapped = mapRun(row, websiteId, websiteName, 'summary_json');
        if (mapped) byId.set(mapped.logId, mapped);
      }
    } else {
      const [portfolio] = await connection.execute<RowDataPacket[]>(
        `SELECT id, alert_rule_id, started_at, success, channel_mode, summary_json
         FROM job_execution_logs
         WHERE started_at >= ?
           AND started_at < ?
           AND summary_json IS NOT NULL
         ORDER BY started_at DESC
         LIMIT 400`,
        [fromDt, toDt],
      );

      for (const row of portfolio) {
        if (!LOG_MATCH_RULE_IDS.has(String(row.alert_rule_id))) continue;
        const mapped = mapRun(row, websiteId, websiteName, 'summary_json');
        if (mapped) byId.set(mapped.logId, mapped);
      }
    }

    return [...byId.values()].sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
    );
  } finally {
    connection.release();
  }
}
