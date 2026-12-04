// apps/server/src/modules/time/services/reporting.ts
import type { RowDataPacket } from 'mysql2/promise';
import type {
  ReportCellValue,
  ReportClientTotal,
  ReportFilters,
  ReportRow,
  ReportSummary,
  ReportView,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { ENTRY_FROM } from './entryReads';
import {
  MAX_CSV_RANGE_DAYS,
  MAX_CSV_REPORT_ROWS,
  MAX_RANGE_DAYS,
  MAX_REPORT_ROWS,
  VIEW_PREDICATE,
  buildEntryWhere,
} from './reportFilters';

/**
 * One published report column: how to select it, and how to read it back.
 *
 * `sql` is a complete SELECT expression including its own `AS` alias, and
 * `map` reads the value back under whatever alias that expression declared.
 * The two are written as a pair and are the only things that need to agree —
 * which is why they live in one object. Most columns alias to the published
 * name directly; `duration_hours` and `billable_status` deliberately do not,
 * because they select a raw value (minutes, a flag) that the mapper converts
 * into the published one.
 */
interface ColumnSpec {
  sql: string;
  map: (row: RowDataPacket) => ReportCellValue;
}

const text =
  (name: string) =>
  (row: RowDataPacket): ReportCellValue =>
    row[name] === null || row[name] === undefined ? null : String(row[name]);

/** DECIMAL arithmetic comes back from the driver as a string, so convert
 *  deliberately rather than relying on coercion — the same care
 *  `entryRowMappers.ts`'s `toNumber` takes. */
const decimal =
  (name: string) =>
  (row: RowDataPacket): ReportCellValue =>
    row[name] === null || row[name] === undefined ? null : Number(row[name]);

/**
 * The one map from a published column name to its SQL.
 *
 * `exportColumnsFor` (capabilities.ts) decides WHICH names a caller gets; this
 * decides what each name means. The SELECT is built by walking the caller's
 * list through this map, so a column they were not granted is never placed
 * into the SQL at all — parent spec §2.2's enforcement by omission, and the
 * reason there is no "select then blank" path anywhere in this file.
 *
 * Keys here are the published, machine-readable column names (EX-05). Once
 * shipped they are an interface: renaming one breaks whatever spreadsheet
 * Payroll built on the export, so they are not cosmetic.
 *
 * Every value read from `te.*_snapshot`. Nothing reads a role or a rate from
 * `time_profile` — `tp.display_name` is identity, not role (§2.3 principle 3,
 * AC-13).
 */
export const COLUMN_SQL: Record<string, ColumnSpec> = {
  local_work_date: {
    sql: "DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS local_work_date",
    map: text('local_work_date'),
  },
  // Derived, not stored: `time_entry` deliberately has no week column, so the
  // Monday is plain arithmetic on an already-local date and cannot go stale if
  // a profile's timezone is corrected later. Same expression as `ENTRY_FROM`'s
  // join condition and `listOutstandingWeeks`'s GROUP BY.
  week_start_date: {
    sql:
      'DATE_FORMAT(DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),' +
      " '%Y-%m-%d') AS week_start_date",
    map: text('week_start_date'),
  },
  team_member: { sql: 'tp.display_name AS team_member', map: text('team_member') },
  role_snapshot: { sql: 'te.role_snapshot AS role_snapshot', map: text('role_snapshot') },
  client_name: { sql: 'c.name AS client_name', map: text('client_name') },
  category_name: { sql: 'tc.display_name AS category_name', map: text('category_name') },
  category_type: { sql: 'tc.category_type AS category_type', map: text('category_type') },
  // ME-04: decimal hours are DERIVED from stored minutes at read time. The
  // minutes are what is selected; the division happens here.
  duration_hours: {
    sql: 'te.minutes AS duration_hours_minutes',
    map: (row) => Math.round((Number(row.duration_hours_minutes) / 60) * 100) / 100,
  },
  // A word, not a boolean: this lands in a spreadsheet a person reads.
  billable_status: {
    sql: 'te.effective_billable AS billable_status_flag',
    map: (row) => (Number(row.billable_status_flag) === 1 ? 'billable' : 'nonbillable'),
  },
  note: { sql: 'te.note AS note', map: text('note') },
  submission_status: {
    sql: "COALESCE(tw.status, 'open') AS submission_status",
    map: text('submission_status'),
  },

  // ---- Cost columns (EX-03). Reached only when the caller holds
  // canViewCost, because only then does exportColumnsFor name them. ----
  cost_rate_snapshot: {
    sql: 'te.cost_rate_snapshot AS cost_rate_snapshot',
    map: decimal('cost_rate_snapshot'),
  },
  labor_cost: {
    sql: 'ROUND(te.minutes * te.cost_rate_snapshot / 60, 2) AS labor_cost',
    map: decimal('labor_cost'),
  },
  billable_rate_snapshot: {
    sql: 'te.billable_rate_snapshot AS billable_rate_snapshot',
    map: decimal('billable_rate_snapshot'),
  },
  // `billable_amount`, NEVER `revenue` (§6.4 decision 3): this is
  // rate x hours for analysis and is explicitly not recognized revenue.
  //
  // Zero for a nonbillable entry, matching `mapEntryRow`: a nonbillable
  // entry still carries a rate snapshot, but the amount it would imply was
  // never billable, and reporting it as one would inflate every total.
  billable_amount: {
    sql:
      'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)' +
      ' AS billable_amount',
    map: decimal('billable_amount'),
  },
  billability_override_reason: {
    sql: 'te.billability_override_reason AS billability_override_reason',
    map: text('billability_override_reason'),
  },
  // On `timesheet_week`, already LEFT JOINed by `ENTRY_FROM`, so this costs no
  // extra join. Formatted as an explicit UTC string in SQL rather than left as
  // a DATETIME: mysql2 parses DATETIME in the Node process's local zone.
  payment_locked_at: {
    sql: "DATE_FORMAT(tw.payment_locked_at, '%Y-%m-%dT%H:%i:%sZ') AS payment_locked_at",
    map: text('payment_locked_at'),
  },
};

/**
 * The columns the SUMMARY needs, which are NOT the columns the caller asked
 * for.
 *
 * Underscore-prefixed so they cannot collide with a published name, and
 * stripped from the output rows — they never appear in `columns`, in a
 * response row, or in the CSV. Selecting them separately means the summary
 * does not depend on which published columns happen to be present: a view
 * that omitted `duration_hours` would otherwise silently report zero hours.
 */
const SUMMARY_COLUMNS = [
  'te.minutes AS _minutes',
  'te.effective_billable AS _billable',
  'te.client_record_id AS _client_record_id',
  'c.name AS _client_name',
];

/** Cost aggregates for the summary — added ONLY when the caller's published
 *  column set already includes cost, so cost never enters the SQL for a caller
 *  who may not see it (§2.2). */
const SUMMARY_COST_COLUMNS = [
  'ROUND(te.minutes * te.cost_rate_snapshot / 60, 2) AS _labor_cost',
  'ROUND(IF(te.effective_billable, te.minutes * te.billable_rate_snapshot / 60, 0), 2)' +
    ' AS _billable_amount',
];

/** Over the row cap (design D4). The controller turns this into a 400 — the
 *  request is refused, never silently truncated. */
export class ReportTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReportTooLargeError';
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * An entry-grain report: one row per `time_entry`, plus a summary.
 *
 * ONE round trip. The summary is computed in JavaScript from the rows this
 * function already read — the way `readWeek` computes `byClient`/`byCategory`
 * — rather than costing a second grouped query. Latency in this deployment is
 * round-trip COUNT, not query cost.
 *
 * `columns` MUST come from `exportColumnsFor`. This function does not
 * re-derive or re-check capabilities: the column list IS the permission
 * decision, already made before any row is read, and duplicating the check
 * here would create a second place for the two to disagree. An unknown column
 * name throws rather than being skipped, because a silently dropped column
 * would make the CSV header and its rows disagree. Cost inclusion is likewise
 * derived from `columns` rather than taken as a separate argument, for the
 * reason given at its derivation below: a second input describing the same
 * permission is a second thing that can disagree with it.
 *
 * The row cap is enforced with `LIMIT cap + 1`: one row over the cap is enough
 * to know the request must be refused, and it avoids a `COUNT(*)` round trip
 * just to produce a number nobody acts on. The message therefore says "more
 * than", which is what is actually known.
 */
export async function runEntryReport(
  view: ReportView,
  columns: string[],
  filters: ReportFilters,
  rowCap: number = MAX_REPORT_ROWS,
): Promise<{ rows: ReportRow[]; summary: ReportSummary }> {
  const specs = columns.map((name) => {
    const spec = COLUMN_SQL[name];
    if (!spec) {
      throw new Error(`runEntryReport: no SQL is defined for the column '${name}'`);
    }
    return { name, spec };
  });

  // Whether cost is in play is DERIVED from the granted column list, never
  // passed in beside it. `columns` is the permission decision, already made by
  // `exportColumnsFor` before any row is read (parent spec §2.2), and a second
  // parameter saying the same thing is a second thing that can disagree with
  // it — which is how a summary comes to carry cost totals for a caller who
  // was granted no cost columns. Deriving it here makes that impossible rather
  // than merely unlikely.
  const includeCost = columns.includes('labor_cost');

  const selected = [
    ...specs.map((entry) => entry.spec.sql),
    ...SUMMARY_COLUMNS,
    ...(includeCost ? SUMMARY_COST_COLUMNS : []),
  ];

  const where = buildEntryWhere(filters);
  const predicate = VIEW_PREDICATE[view];
  const whereSql = predicate === null ? where.sql : `${where.sql} AND ${predicate}`;

  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${selected.join(', ')}
         ${ENTRY_FROM}
        WHERE ${whereSql}
        ORDER BY te.local_work_date, tp.display_name, te.id
        LIMIT ${rowCap + 1}`,
      where.params,
    );

    if (rows.length > rowCap) {
      const forCsv = rowCap > MAX_REPORT_ROWS;
      throw new ReportTooLargeError(
        forCsv
          ? `This CSV export covers more than ${MAX_CSV_REPORT_ROWS.toLocaleString('en-US')} entries. ` +
              'Narrow the date range or add a filter — the export is refused rather than ' +
              'truncated, so a partial file cannot be mistaken for a complete one.'
          : `This report covers more than ${MAX_REPORT_ROWS.toLocaleString('en-US')} entries — ` +
              `too large to show on screen (limit ${MAX_REPORT_ROWS.toLocaleString('en-US')} rows / ` +
              `${MAX_RANGE_DAYS} days). Use Export CSV for larger pulls (up to ` +
              `${MAX_CSV_REPORT_ROWS.toLocaleString('en-US')} rows / ${MAX_CSV_RANGE_DAYS} days), ` +
              'or narrow the date range / filters.',
      );
    }

    const reportRows: ReportRow[] = [];
    const clientTotals = new Map<number, ReportClientTotal>();
    let totalMinutes = 0;
    let billableMinutes = 0;
    let totalLaborCost = 0;
    let totalBillableAmount = 0;

    for (const row of rows) {
      const reportRow: ReportRow = {};
      for (const entry of specs) {
        reportRow[entry.name] = entry.spec.map(row);
      }
      reportRows.push(reportRow);

      const minutes = Number(row._minutes);
      const isBillable = Number(row._billable) === 1;
      totalMinutes += minutes;
      if (isBillable) billableMinutes += minutes;

      const laborCost = includeCost ? Number(row._labor_cost) : 0;
      const billableAmount = includeCost ? Number(row._billable_amount) : 0;
      totalLaborCost += laborCost;
      totalBillableAmount += billableAmount;

      const clientRecordId = Number(row._client_record_id);
      const existing = clientTotals.get(clientRecordId);
      if (existing) {
        existing.hours = round2(existing.hours + minutes / 60);
        if (existing.laborCost !== null) {
          existing.laborCost = round2(existing.laborCost + laborCost);
        }
        if (existing.billableAmount !== null) {
          existing.billableAmount = round2(existing.billableAmount + billableAmount);
        }
      } else {
        clientTotals.set(clientRecordId, {
          clientRecordId,
          clientName: row._client_name === null ? null : String(row._client_name),
          hours: round2(minutes / 60),
          // Null, never 0, when withheld: 0 is a real amount, and a screen
          // cannot otherwise tell "no cost" from "not allowed to know".
          laborCost: includeCost ? round2(laborCost) : null,
          billableAmount: includeCost ? round2(billableAmount) : null,
        });
      }
    }

    const byClient = [...clientTotals.values()].sort(
      (a, b) => b.hours - a.hours || (a.clientName ?? '').localeCompare(b.clientName ?? ''),
    );

    return {
      rows: reportRows,
      summary: {
        rowCount: reportRows.length,
        totalHours: round2(totalMinutes / 60),
        billableHours: round2(billableMinutes / 60),
        totalLaborCost: includeCost ? round2(totalLaborCost) : null,
        totalBillableAmount: includeCost ? round2(totalBillableAmount) : null,
        byClient,
      },
    };
  } finally {
    connection.release();
  }
}
