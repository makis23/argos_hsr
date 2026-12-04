// apps/server/src/modules/time/services/profitability/forecastSnapshot.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  ForecastRates,
  RoleForecastMonth,
  RoleForecastSnapshotRow,
  SnapshotMonthResult,
  WebsiteRole,
} from '@argos/types';
import { argosPool } from '../../../../config/database';
import { buildAuditInsert } from '../audit';
import { calculateClientForecast } from './forecastCalc';
import { buildForecastInputs } from './forecastInputs';

/** A caller mistake the route surfaces with its status code. */
export class ForecastRequestError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'ForecastRequestError';
  }
}

const MONTH = /^\d{4}-\d{2}-01$/;
export const WEBSITE_ROLES: WebsiteRole[] = ['CSM', 'SEM_ANALYST', 'SEM_SPECIALIST', 'SEO_ANALYST', 'SEO_SPECIALIST'];

export function assertMonth(month: string): void {
  if (!MONTH.test(month)) throw new ForecastRequestError(`Month must be the first of a month, YYYY-MM-01 (got ${JSON.stringify(month)})`, 400);
}

/** time_audit_event.record_id for a month: 2026-09-01 -> 202609. */
function monthRecordId(month: string): number {
  return Number(month.slice(0, 4) + month.slice(5, 7));
}

function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m!, 0));
  return d.toISOString().slice(0, 10);
}

/** The rate version in force for a month: the latest whose effective_from is on or before it. */
async function rateVersionFor(connection: PoolConnection, month: string): Promise<{ id: number; rates: ForecastRates }> {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT id, csm_rate, sem_analyst_rate, sem_specialist_rate, seo_analyst_rate, seo_specialist_rate,
            csm_min_hours, csm_max_hours
       FROM forecast_rate_version WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1`,
    [month],
  );
  const r = rows[0];
  if (!r) throw new ForecastRequestError(`No forecast rate version is in force for ${month}`, 409);
  // DECIMAL arrives from the driver as a string.
  return {
    id: Number(r.id),
    rates: {
      csmRate: Number(r.csm_rate),
      semAnalystRate: Number(r.sem_analyst_rate),
      semSpecialistRate: Number(r.sem_specialist_rate),
      seoAnalystRate: Number(r.seo_analyst_rate),
      seoSpecialistRate: Number(r.seo_specialist_rate),
      csmMinHours: Number(r.csm_min_hours),
      csmMaxHours: Number(r.csm_max_hours),
    },
  };
}

/**
 * Calculate and store a month's forecast (R2.1, R2.7).
 *
 * A month already snapshotted is refused unless `rerun` is set: a month's forecast must not move
 * just because the sheet changed later. A re-run rewrites the calculated values and leaves every
 * override as it was; a row from the earlier run with no source this time is set to 0 hours rather
 * than deleted, so its override and history survive. One audit event per run.
 */
export async function snapshotMonth(month: string, actorUserId: number, rerun: boolean): Promise<SnapshotMonthResult> {
  assertMonth(month);
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    const [existing] = await connection.query<RowDataPacket[]>(
      'SELECT website_id, role FROM website_role_forecast WHERE forecast_month = ? FOR UPDATE',
      [month],
    );
    if (existing.length > 0 && !rerun) {
      throw new ForecastRequestError(`${month.slice(0, 7)} is already snapshotted; re-run it deliberately to recalculate`, 409);
    }

    const { id: rateVersionId, rates } = await rateVersionFor(connection, month);

    // The newest load per client for this month, read as text so the DATETIME is not shifted.
    const [invoiceRows] = await connection.query<RowDataPacket[]>(
      `SELECT f.client_record_id, f.website_id, f.service, SUM(f.amount) AS amount,
              DATE_FORMAT(f.recorded_at_utc, '%Y-%m-%d %H:%i:%s') AS recorded_at_utc
         FROM time_client_forecast f
         JOIN (SELECT client_record_id, MAX(recorded_at_utc) AS mx
                 FROM time_client_forecast WHERE forecast_month = ?
                GROUP BY client_record_id) latest
           ON latest.client_record_id = f.client_record_id AND latest.mx = f.recorded_at_utc
        WHERE f.forecast_month = ?
        GROUP BY f.client_record_id, f.website_id, f.service, f.recorded_at_utc`,
      [month, month],
    );
    const [siteRows] = await connection.query<RowDataPacket[]>(
      'SELECT c.record_id, w.id AS website_id FROM clients c JOIN websites w ON CAST(w.client_id AS CHAR) = c.id',
    );
    const [contractRows] = await connection.query<RowDataPacket[]>(
      `SELECT website_id, service_line, contracted_hours FROM website_hourly_contract
        WHERE effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)`,
      [lastDayOf(month), month],
    );

    const websitesByClient = new Map<number, number[]>();
    for (const r of siteRows) {
      const id = Number(r.record_id);
      websitesByClient.set(id, [...(websitesByClient.get(id) ?? []), Number(r.website_id)]);
    }
    const sourceByClient = new Map<number, string>();
    for (const r of invoiceRows) sourceByClient.set(Number(r.client_record_id), String(r.recorded_at_utc));

    const { inputs, warnings } = buildForecastInputs(
      invoiceRows.map((r) => ({
        clientRecordId: Number(r.client_record_id), websiteId: Number(r.website_id), service: String(r.service), amount: Number(r.amount),
      })),
      websitesByClient,
      contractRows.map((r) => ({ websiteId: Number(r.website_id), line: r.service_line as 'SEM' | 'SEO', hours: Number(r.contracted_hours) })),
    );

    const values: unknown[][] = [];
    for (const [clientRecordId, sites] of inputs) {
      for (const row of calculateClientForecast(sites, rates)) {
        values.push([month, row.websiteId, row.role, clientRecordId, row.basis, row.invoiceBasis, row.hours,
          rateVersionId, sourceByClient.get(clientRecordId) ?? null, actorUserId]);
      }
    }

    if (values.length > 0) {
      await connection.query(
        `INSERT INTO website_role_forecast
           (forecast_month, website_id, role, client_record_id, basis, invoice_basis, calculated_hours,
            rate_version_id, source_recorded_at_utc, snapshot_by, snapshot_at_utc)
         VALUES ${values.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())').join(', ')}
         ON DUPLICATE KEY UPDATE
           client_record_id = VALUES(client_record_id), basis = VALUES(basis),
           invoice_basis = VALUES(invoice_basis), calculated_hours = VALUES(calculated_hours),
           rate_version_id = VALUES(rate_version_id), source_recorded_at_utc = VALUES(source_recorded_at_utc),
           snapshot_by = VALUES(snapshot_by), snapshot_at_utc = VALUES(snapshot_at_utc)`,
        values.flat(),
      );
    }

    const written = new Set(values.map((v) => `${v[1]}|${v[2]}`));
    const stale = existing.filter((r) => !written.has(`${r.website_id}|${r.role}`));
    for (const r of stale) {
      await connection.query(
        `UPDATE website_role_forecast
            SET calculated_hours = 0, invoice_basis = NULL, rate_version_id = ?, source_recorded_at_utc = NULL,
                snapshot_by = ?, snapshot_at_utc = UTC_TIMESTAMP()
          WHERE forecast_month = ? AND website_id = ? AND role = ?`,
        [rateVersionId, actorUserId, month, r.website_id, r.role],
      );
    }

    const audit = buildAuditInsert({
      actorUserId,
      action: rerun && existing.length > 0 ? 'role_forecast.rerun' : 'role_forecast.snapshot',
      recordType: 'website_role_forecast',
      recordId: monthRecordId(month),
      priorValue: existing.length > 0 ? { rows: existing.length } : null,
      newValue: { month, rowsWritten: values.length, rowsZeroed: stale.length, rateVersionId, warnings },
      reason: null,
    });
    await connection.query(audit.sql, audit.params);
    await connection.commit();

    return { month, rowsWritten: values.length, rowsZeroed: stale.length, rateVersionId, warnings };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Set (hours) or clear (null) the override on one snapshotted row (R2.6). A reason is required to
 * set one; the calculated value is kept beside it. Audited with the before and after.
 */
export async function setOverride(
  change: { month: string; websiteId: number; role: WebsiteRole; hours: number | null; reason: string | null },
  actorUserId: number,
): Promise<void> {
  assertMonth(change.month);
  if (!WEBSITE_ROLES.includes(change.role)) throw new ForecastRequestError(`Unknown role ${change.role}`, 400);
  if (change.hours !== null && (!Number.isFinite(change.hours) || change.hours < 0 || change.hours > 99999)) {
    throw new ForecastRequestError('Override hours must be between 0 and 99999', 400);
  }
  const reason = change.reason?.trim() || null;
  if (change.hours !== null && reason === null) throw new ForecastRequestError('An override needs a reason', 400);

  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT override_hours, override_reason FROM website_role_forecast
        WHERE forecast_month = ? AND website_id = ? AND role = ? FOR UPDATE`,
      [change.month, change.websiteId, change.role],
    );
    const prior = rows[0];
    if (!prior) throw new ForecastRequestError('That month, website and role has no snapshotted forecast to override', 404);

    await connection.query(
      `UPDATE website_role_forecast
          SET override_hours = ?, override_reason = ?, override_by = ?, override_at_utc = ${change.hours === null ? 'NULL' : 'UTC_TIMESTAMP()'}
        WHERE forecast_month = ? AND website_id = ? AND role = ?`,
      [change.hours, change.hours === null ? null : reason, change.hours === null ? null : actorUserId,
        change.month, change.websiteId, change.role],
    );
    const audit = buildAuditInsert({
      actorUserId,
      action: change.hours === null ? 'role_forecast.override_clear' : 'role_forecast.override',
      recordType: 'website_role_forecast',
      recordId: change.websiteId,
      priorValue: { month: change.month, role: change.role, overrideHours: prior.override_hours === null ? null : Number(prior.override_hours) },
      newValue: { month: change.month, role: change.role, overrideHours: change.hours },
      reason,
    });
    await connection.query(audit.sql, audit.params);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/** A month's snapshotted forecast with client and website names, for the admin screen. */
export async function readMonthForecast(month: string): Promise<RoleForecastMonth> {
  assertMonth(month);
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(f.forecast_month, '%Y-%m-%d') AS forecast_month, f.client_record_id, c.name AS client_name,
            f.website_id, w.name AS website_name, f.role, f.basis, f.invoice_basis, f.calculated_hours,
            f.override_hours, f.override_reason, u.name AS override_by_name, f.rate_version_id,
            DATE_FORMAT(f.snapshot_at_utc, '%Y-%m-%d %H:%i:%s') AS snapshot_at_utc
       FROM website_role_forecast f
       JOIN clients c ON c.record_id = f.client_record_id
       JOIN websites w ON w.id = f.website_id
       LEFT JOIN user u ON u.id = f.override_by
      WHERE f.forecast_month = ?
      ORDER BY c.name, w.name, FIELD(f.role, 'CSM', 'SEM_ANALYST', 'SEM_SPECIALIST', 'SEO_ANALYST', 'SEO_SPECIALIST')`,
    [month],
  );
  const mapped: RoleForecastSnapshotRow[] = rows.map((r) => {
    const calculatedHours = Number(r.calculated_hours);
    const overrideHours = r.override_hours === null ? null : Number(r.override_hours);
    return {
      forecastMonth: String(r.forecast_month),
      clientRecordId: Number(r.client_record_id),
      clientName: String(r.client_name),
      websiteId: Number(r.website_id),
      websiteName: String(r.website_name ?? ''),
      role: r.role as WebsiteRole,
      basis: r.basis,
      invoiceBasis: r.invoice_basis === null ? null : Number(r.invoice_basis),
      calculatedHours,
      overrideHours,
      overrideReason: r.override_reason === null ? null : String(r.override_reason),
      overrideByName: r.override_by_name === null ? null : String(r.override_by_name),
      effectiveHours: overrideHours ?? calculatedHours,
      rateVersionId: Number(r.rate_version_id),
    };
  });
  const latest = rows.reduce<string | null>((m, r) => (m === null || r.snapshot_at_utc > m ? String(r.snapshot_at_utc) : m), null);
  return { month, snapshotted: rows.length > 0, snapshotAtUtc: latest, rows: mapped };
}
