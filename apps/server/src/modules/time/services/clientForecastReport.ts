// apps/server/src/modules/time/services/clientForecastReport.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { LocalDate, ReportFilters, ReportRow, ClientHoursRow, ComposeInput } from '@argos/types';
import { argosPool } from '../../../config/database';
// D1: forecasts are owned by the Clients module now. This report consumes
// them; it does not own them. Cross-module service imports are established
// here — `sem/weekly-recap` imports from `sem/pivot-tables`, and
// `dev-tools/alert-monitor` from `jobs/services`.
import { readForecastAmounts } from '../../clients/client-forecasts/forecastRepo';
import {
  daysInRangeOf, expectedHoursFor, monthSpans, prorateForecast,
} from './forecastProration';

/**
 * Client hours against prorated invoice forecast (design §5).
 *
 * A third non-entry-grain view, in its own file rather than a third function
 * in `reportViews.ts` — that file is already 319 lines and this view brings
 * its own forecast dependency, which the other two do not share.
 *
 * The grain is ONE ROW PER CLIENT over the whole filter range, not per client
 * per week. A four-week range therefore reads as a month's reconciliation.
 */

/** The specialist role, matched exactly against the entry's own snapshot
 *  (design D4) — never the member's current role, so a promotion does not
 *  rewrite last quarter's split. */
const SPECIALIST_ROLE = 'Specialist';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Percentages are stored as fractions at 4dp, matching `runUtilizationReport`'s
 *  `utilization`. The client formats them. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Divide, or null when the denominator makes the answer meaningless.
 *
 * Both denominators in this view are genuinely reachable: `total_hours` is 0
 * for a client with a forecast and no logged time, and `forecast_invoice` is 0
 * for a client whose newest load carries a real $0.00. Returning null rather
 * than 0 keeps the module's convention that 0 is an amount and null is an
 * absence.
 */
function ratioOrNull(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return round4(numerator / denominator);
}



/**
 * The whole computation, with no database in it (exported for tests).
 *
 * The row set is the UNION of clients with hours and clients with a forecast.
 * A client billed but never worked on is the most actionable row on this
 * report, so it is emitted with 0 hours rather than omitted the way the
 * owner's spreadsheet omits it.
 */
export function composeForecastRows(input: ComposeInput): ReportRow[] {
  const { from, to, hoursByClient, forecastByClient, clientMeta } = input;

  const spans = monthSpans(from, to);
  const daysInRange = daysInRangeOf(from, to);

  const hoursById = new Map<number, ClientHoursRow>();
  for (const row of hoursByClient) hoursById.set(row.clientRecordId, row);

  const clientIds = new Set<number>([...hoursById.keys(), ...forecastByClient.keys()]);
  const rows: ReportRow[] = [];

  for (const clientRecordId of clientIds) {
    const hours = hoursById.get(clientRecordId);
    const forecast = forecastByClient.get(clientRecordId);

    const totalHours = round2((hours?.totalMinutes ?? 0) / 60);
    const specialistHours = round2((hours?.specialistMinutes ?? 0) / 60);
    const laborCost = round2(hours?.laborCost ?? 0);

    const forecastInvoice = forecast
      ? prorateForecast(spans, forecast.amountByMonth)
      : null;
    const expectedHours = expectedHoursFor(forecastInvoice, daysInRange);

    rows.push({
      client_name: hours?.clientName ?? clientMeta.get(clientRecordId)?.clientName ?? null,
      // Published so internal and lab entities are distinguishable at a
      // glance. All of them are deliberately INCLUDED (design §9 item 4):
      // StatBid alone carries every internal hour, which dwarfs client work
      // and makes the Grand Total's cost-to-invoice ratio exceed 100%. This
      // column is what lets a reader see why. Filtering comes separately.
      entity_type: hours?.entityType ?? clientMeta.get(clientRecordId)?.entityType ?? null,
      total_hours: totalHours,
      specialist_hours: specialistHours,
      // Derived, never read from a column: the source spreadsheet's own
      // "Other Hours" does not reconcile against its total (spec §1 defect 2).
      other_hours: round2(totalHours - specialistHours),
      specialist_pct: ratioOrNull(specialistHours, totalHours),
      labor_cost: laborCost,
      avg_cost_rate: totalHours === 0 ? null : round2(laborCost / totalHours),
      forecast_invoice: forecastInvoice,
      cost_to_invoice_pct: forecastInvoice === null
        ? null
        : ratioOrNull(laborCost, forecastInvoice),
      expected_hours: expectedHours,
      hours_diff: expectedHours === null ? null : round2(totalHours - expectedHours),
      // The OLDEST contributing load, so a stale month is visible (design D2).
      forecast_recorded_at: forecast?.oldestRecordedAt ?? null,
    });
  }

  return rows.sort((a, b) =>
    String(a.client_name ?? '').localeCompare(String(b.client_name ?? '')));
}

/**
 * Two round trips, fixed — neither grows with the number of clients.
 *
 * The hours query deliberately does NOT use `ENTRY_FROM`: that block joins
 * `time_profile`, `time_category` and `timesheet_week`, none of which this
 * view reads. Everything needed is on `time_entry` plus the client name.
 */
export async function runClientForecastReport(filters: ReportFilters): Promise<ReportRow[]> {
  const spans = monthSpans(filters.from, filters.to);
  const months = spans.map((span) => span.month);

  const connection = await argosPool.getConnection();
  let hoursByClient: ClientHoursRow[];
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.client_record_id,
              c.name AS client_name,
              c.entity_type AS entity_type,
              SUM(te.minutes) AS total_minutes,
              SUM(IF(te.role_snapshot = ?, te.minutes, 0)) AS specialist_minutes,
              SUM(te.minutes * te.cost_rate_snapshot / 60) AS labor_cost
         FROM time_entry te
         JOIN clients c ON c.record_id = te.client_record_id
        WHERE te.local_work_date BETWEEN ? AND ?
        GROUP BY te.client_record_id, c.name, c.entity_type`,
      [SPECIALIST_ROLE, filters.from, filters.to],
    );
    hoursByClient = rows.map((row) => ({
      clientRecordId: Number(row.client_record_id),
      clientName: String(row.client_name),
      entityType: row.entity_type === null ? null : String(row.entity_type),
      totalMinutes: Number(row.total_minutes),
      specialistMinutes: Number(row.specialist_minutes),
      // DECIMAL arithmetic returns a string from the driver; convert
      // deliberately rather than relying on coercion.
      laborCost: row.labor_cost === null ? 0 : Number(row.labor_cost),
    }));
  } finally {
    connection.release();
  }

  const forecastByClient = await readForecastAmounts(months);

  // Names for clients that have a forecast but no hours, so their row is not
  // labelled null. Only those ids are fetched — the hours query already
  // supplied the rest.
  const missingNames = [...forecastByClient.keys()].filter(
    (id) => !hoursByClient.some((row) => row.clientRecordId === id),
  );
  const clientMeta = new Map<number, { clientName: string; entityType: string | null }>();
  if (missingNames.length > 0) {
    const nameConnection = await argosPool.getConnection();
    try {
      const [rows] = await nameConnection.query<RowDataPacket[]>(
'SELECT record_id, name, entity_type FROM clients WHERE record_id IN (?)',
        [missingNames],
      );
      for (const row of rows) {
        clientMeta.set(Number(row.record_id), {
          clientName: String(row.name),
          entityType: row.entity_type === null ? null : String(row.entity_type),
        });
      }
    } finally {
      nameConnection.release();
    }
  }

  return composeForecastRows({
    from: filters.from,
    to: filters.to,
    hoursByClient,
    forecastByClient,
    clientMeta,
  });
}
