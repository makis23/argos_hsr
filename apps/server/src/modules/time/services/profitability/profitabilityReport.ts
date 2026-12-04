// apps/server/src/modules/time/services/profitability/profitabilityReport.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  AttributionContext,
  ProfitabilityInputs,
  ProfitabilityReport,
  ProfitabilitySettings,
  ProfitabilityTrend,
  ProfitabilityTrendPoint,
  ProfitabilityRow,
  RoleStint,
  WebsiteRole,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { attributeEntry } from './attribution';
import { composeProfitability } from './composeProfitability';
import { lineForService } from './forecastInputs';
import { ForecastRequestError, assertMonth } from './forecastSnapshot';

function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return d.toISOString().slice(0, 10);
}

export async function readProfitabilitySettings(connection: PoolConnection): Promise<ProfitabilitySettings> {
  const [rows] = await connection.query<RowDataPacket[]>(
    'SELECT margin_target_pct, role_over_budget_pct, role_over_budget_min_hours FROM profitability_settings WHERE id = 1',
  );
  const r = rows[0];
  if (!r) throw new Error('profitability_settings has no row');
  return {
    marginTargetPct: r.margin_target_pct === null ? null : Number(r.margin_target_pct),
    roleOverBudgetPct: Number(r.role_over_budget_pct),
    roleOverBudgetMinHours: Number(r.role_over_budget_min_hours),
  };
}

/**
 * Read one month and attribute its hours. Excludes leave categories and every client that is not
 * external (StatBid internal, labs), per R3.3. Hours are attributed by the logger's role on the
 * entry date (R3.1), through attributeEntry; cost is split in the same proportion as the minutes.
 */
export async function loadProfitabilityInputs(connection: PoolConnection, month: string, settings: ProfitabilitySettings): Promise<ProfitabilityInputs> {
  const lastDay = lastDayOf(month);

  const [entries] = await connection.query<RowDataPacket[]>(
    `SELECT te.client_record_id, DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS work_date, te.minutes,
            te.cost_rate_snapshot, tp.user_id, tc.code AS category_code
       FROM time_entry te
       JOIN time_profile tp ON tp.id = te.profile_id
       JOIN time_category tc ON tc.id = te.category_id
       JOIN clients c ON c.record_id = te.client_record_id
      WHERE te.local_work_date BETWEEN ? AND ?
        AND tc.category_type <> 'leave'
        AND c.entity_type = 'external'`,
    [month, lastDay],
  );
  const [clientRows] = await connection.query<RowDataPacket[]>('SELECT record_id, name FROM clients');
  const [siteRows] = await connection.query<RowDataPacket[]>(
    'SELECT c.record_id, w.id AS website_id, w.name FROM clients c JOIN websites w ON CAST(w.client_id AS CHAR) = c.id',
  );
  const [stintRows] = await connection.query<RowDataPacket[]>(
    `SELECT website_id, role, user_id, split_pct, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
            DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to
       FROM website_role_assignment
      WHERE effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)`,
    [lastDay, month],
  );
  const [forecastRows] = await connection.query<RowDataPacket[]>(
    'SELECT website_id, role, calculated_hours, override_hours FROM website_role_forecast WHERE forecast_month = ?',
    [month],
  );
  const [invoiceRows] = await connection.query<RowDataPacket[]>(
    `SELECT f.client_record_id, f.website_id, f.service, SUM(f.amount) AS amount
       FROM time_client_forecast f
       JOIN (SELECT client_record_id, MAX(recorded_at_utc) AS mx
               FROM time_client_forecast WHERE forecast_month = ?
              GROUP BY client_record_id) latest
         ON latest.client_record_id = f.client_record_id AND latest.mx = f.recorded_at_utc
      WHERE f.forecast_month = ?
      GROUP BY f.client_record_id, f.website_id, f.service`,
    [month, month],
  );

  const websites = siteRows.map((r) => ({ websiteId: Number(r.website_id), clientRecordId: Number(r.record_id), name: String(r.name ?? '') }));
  const sitesByClient = new Map<number, number[]>();
  for (const w of websites) sitesByClient.set(w.clientRecordId, [...(sitesByClient.get(w.clientRecordId) ?? []), w.websiteId]);

  const invoices: ProfitabilityInputs['invoices'] = [];
  for (const r of invoiceRows) {
    const line = lineForService(String(r.service));
    if (line === null) continue; // the snapshot reports unknown services
    const clientRecordId = Number(r.client_record_id);
    let websiteId = Number(r.website_id);
    const sites = sitesByClient.get(clientRecordId) ?? [];
    if (websiteId === 0 && sites.length === 1) websiteId = sites[0]!;
    invoices.push({ clientRecordId, websiteId, line, amount: Number(r.amount) });
  }

  const forecasts = forecastRows.map((r) => ({
    websiteId: Number(r.website_id),
    role: r.role as WebsiteRole,
    effectiveHours: Number(r.override_hours ?? r.calculated_hours),
    overridden: r.override_hours !== null,
  }));

  const stints: RoleStint[] = stintRows.map((r) => ({
    websiteId: Number(r.website_id), role: r.role as WebsiteRole, userId: Number(r.user_id), splitPct: Number(r.split_pct),
    effectiveFrom: String(r.effective_from), effectiveTo: r.effective_to === null ? null : String(r.effective_to),
  }));
  const forecastHours = new Map(forecasts.map((f) => [`${f.websiteId}|${f.role}`, f.effectiveHours]));
  const invoiceByWebsite = new Map<number, number>();
  for (const inv of invoices) invoiceByWebsite.set(inv.websiteId, (invoiceByWebsite.get(inv.websiteId) ?? 0) + inv.amount);

  const contextFor = new Map<number, AttributionContext>();
  const attributed: ProfitabilityInputs['attributed'] = [];
  for (const e of entries) {
    const clientRecordId = Number(e.client_record_id);
    let ctx = contextFor.get(clientRecordId);
    if (!ctx) {
      const websiteIds = sitesByClient.get(clientRecordId) ?? [];
      ctx = { websiteIds, stints: stints.filter((s) => websiteIds.includes(s.websiteId)), forecastHours, invoiceByWebsite };
      contextFor.set(clientRecordId, ctx);
    }
    const minutes = Number(e.minutes);
    const cost = (minutes * Number(e.cost_rate_snapshot)) / 60;
    // A history-only profile (no Argos user) can hold no role, so its time is Unassigned.
    const userId = e.user_id === null ? -1 : Number(e.user_id);
    for (const part of attributeEntry({ userId, date: String(e.work_date), minutes, categoryCode: String(e.category_code) }, ctx)) {
      attributed.push({ clientRecordId, ...part, cost: (cost * part.minutes) / minutes, categoryCode: String(e.category_code) });
    }
  }

  return {
    month,
    settings,
    forecastSnapshotted: forecastRows.length > 0,
    clientNames: new Map(clientRows.map((r) => [Number(r.record_id), String(r.name)])),
    websites,
    invoices,
    forecasts,
    attributed,
  };
}

/** One month of Profitability by Client. */
export async function buildProfitabilityReport(month: string): Promise<ProfitabilityReport> {
  assertMonth(month);
  const connection = await argosPool.getConnection();
  try {
    const settings = await readProfitabilitySettings(connection);
    return composeProfitability(await loadProfitabilityInputs(connection, month, settings));
  } finally {
    connection.release();
  }
}

function trendPoint(month: string, row: ProfitabilityRow): ProfitabilityTrendPoint {
  const forecastHours = Object.values(row.roles).reduce((t, r) => t + (r.forecastHours ?? 0), 0);
  return {
    month,
    totalInvoice: row.totalInvoice,
    laborCost: row.laborCost,
    grossMarginPct: row.grossMarginPct,
    totalHours: row.totalHours,
    forecastHours: Math.round(forecastHours * 100) / 100,
  };
}

/** The `months` months ending at `month`, per client and for the portfolio (R3.6). */
export async function buildProfitabilityTrend(month: string, months: number): Promise<ProfitabilityTrend> {
  assertMonth(month);
  if (!Number.isInteger(months) || months < 1 || months > 12) throw new ForecastRequestError('months must be 1 to 12', 400);
  const monthList = Array.from({ length: months }, (_, i) => shiftMonth(month, i - months + 1));
  const connection = await argosPool.getConnection();
  try {
    const settings = await readProfitabilitySettings(connection);
    const reports: ProfitabilityReport[] = [];
    for (const m of monthList) reports.push(composeProfitability(await loadProfitabilityInputs(connection, m, settings)));

    const byClient = new Map<number, { clientRecordId: number; clientName: string; points: ProfitabilityTrendPoint[] }>();
    reports.forEach((report) => {
      for (const { client } of report.clients) {
        const id = client.clientRecordId!;
        const entry = byClient.get(id) ?? { clientRecordId: id, clientName: client.clientName, points: [] };
        entry.points.push(trendPoint(report.month, client));
        byClient.set(id, entry);
      }
    });
    return {
      months: monthList,
      clients: [...byClient.values()].sort((a, b) => a.clientName.localeCompare(b.clientName)),
      portfolio: reports.map((r) => trendPoint(r.month, r.portfolio)),
    };
  } finally {
    connection.release();
  }
}

/** R3.7: the margin target (null turns the flag off) and the over-budget thresholds. */
export async function updateProfitabilitySettings(settings: ProfitabilitySettings, actorUserId: number): Promise<void> {
  if (settings.marginTargetPct !== null && (!Number.isFinite(settings.marginTargetPct) || settings.marginTargetPct < -100 || settings.marginTargetPct > 100)) {
    throw new ForecastRequestError('Margin target must be a percentage between -100 and 100, or empty', 400);
  }
  if (!Number.isFinite(settings.roleOverBudgetPct) || settings.roleOverBudgetPct < 0 || settings.roleOverBudgetPct > 999) {
    throw new ForecastRequestError('Over-budget threshold must be between 0 and 999%', 400);
  }
  if (!Number.isFinite(settings.roleOverBudgetMinHours) || settings.roleOverBudgetMinHours < 0 || settings.roleOverBudgetMinHours > 9999) {
    throw new ForecastRequestError('Minimum hours over must be between 0 and 9999', 400);
  }
  await argosPool.query(
    `UPDATE profitability_settings
        SET margin_target_pct = ?, role_over_budget_pct = ?, role_over_budget_min_hours = ?, updated_by = ?
      WHERE id = 1`,
    [settings.marginTargetPct, settings.roleOverBudgetPct, settings.roleOverBudgetMinHours, actorUserId],
  );
}

export async function getProfitabilitySettings(): Promise<ProfitabilitySettings> {
  const connection = await argosPool.getConnection();
  try {
    return await readProfitabilitySettings(connection);
  } finally {
    connection.release();
  }
}
