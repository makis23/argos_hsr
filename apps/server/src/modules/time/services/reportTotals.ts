// apps/server/src/modules/time/services/reportTotals.ts
import type { ReportCellValue, ReportRow } from '@argos/types';

/**
 * The Grand Total row every report view carries.
 *
 * Computed HERE, on the server, and published on `ReportResponse.totals` so the
 * on-screen table footer and the CSV's last line are the same numbers. A
 * client-side total would have to be reimplemented in the CSV serializer, and
 * two implementations of one sum is how a screen and its export come to
 * disagree — the same reasoning that keeps the CSV reading from `rows` rather
 * than issuing its own query (parent spec EX-04).
 *
 * The row is keyed by published column name like any other `ReportRow`, so the
 * table and the serializer need no special case beyond rendering it last.
 */

/** Which columns are quantities that may legitimately be added up. */
const SUM_COLUMNS = new Set([
  'duration_hours',
  'total_hours',
  'billable_hours',
  'expected_weekly_hours',
  'paid_leave_hours',
  'adjusted_expected_hours',
  'specialist_hours',
  'other_hours',
  'expected_hours',
  'hours_diff',
  'labor_cost',
  'billable_amount',
  'forecast_invoice',
]);

/**
 * Columns that are RATIOS and must be recomputed from the totals, never summed
 * and never averaged.
 *
 * Averaging the per-row percentages weights a client with 0.4 hours the same as
 * one with 40, which is not what any of these mean. Each entry names the two
 * summed columns its value is the quotient of, so the total is the same
 * arithmetic the per-row value used, applied to the column totals.
 *
 * This matches the source spreadsheet's own Grand Total, which is where the
 * requirement came from: 145.35 specialist hours over 322.42 total is 45.08%,
 * and $9,620 over 322.42 hours is a $29.84 blended rate.
 *
 * `rounding` is per entry rather than uniform because these are not all the
 * same kind of number. Three are fractions the client renders as percentages
 * and carry 4 decimals like every other published ratio; `avg_cost_rate` is
 * MONEY and carries 2, or the Grand Total would read $29.8369 in a column of
 * two-decimal dollar figures.
 */
const DERIVED_COLUMNS: Record<
  string,
  { numerator: string; denominator: string; rounding: 'money' | 'fraction' }
> = {
  specialist_pct: {
    numerator: 'specialist_hours', denominator: 'total_hours', rounding: 'fraction',
  },
  avg_cost_rate: {
    numerator: 'labor_cost', denominator: 'total_hours', rounding: 'money',
  },
  cost_to_invoice_pct: {
    numerator: 'labor_cost', denominator: 'forecast_invoice', rounding: 'fraction',
  },
  utilization: {
    numerator: 'billable_hours', denominator: 'adjusted_expected_hours', rounding: 'fraction',
  },
};

/**
 * Columns that LOOK numeric and must never be totalled.
 *
 * `cost_rate_snapshot` and `billable_rate_snapshot` are per-entry hourly rates.
 * Adding them produces a number with no meaning — and it is precisely the
 * defect in the spreadsheet this report replaces, whose "SUM of Cost Rate"
 * column made 0.43 hours at $135 look like a $313/hr cost rate. Listing them
 * explicitly, rather than relying on their absence from `SUM_COLUMNS`, is what
 * makes the omission deliberate rather than an oversight someone later
 * "fixes".
 *
 * `submission_version` is an identifier that happens to be an integer.
 */
const NEVER_SUM_COLUMNS = new Set([
  'cost_rate_snapshot',
  'billable_rate_snapshot',
  'submission_version',
]);

/** Two decimals for money and hours, matching every other figure in a report. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Four decimals for a fraction, matching how the views publish ratios. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * The sum of one column, or null when it has no numeric value at all.
 *
 * Null is skipped rather than counted as zero, and a column that is null in
 * EVERY row totals to null rather than 0 — the module's convention throughout:
 * 0 is a real amount, and a reader cannot otherwise tell "no cost" from "not
 * known". On this report that distinction is live: a client with no forecast
 * loaded has a null `forecast_invoice`, and showing the Grand Total as $0.00
 * would assert something false about the book of business.
 */
function sumColumn(rows: ReportRow[], column: string): number | null {
  let total = 0;
  let sawValue = false;

  for (const row of rows) {
    const value = row[column];
    if (value === null || value === undefined || typeof value !== 'number') continue;
    total += value;
    sawValue = true;
  }

  return sawValue ? total : null;
}

/**
 * The Grand Total row for a report, or null when there is nothing to total.
 *
 * Emits exactly the keys in `columns` and no others, so it obeys the same
 * enforce-by-omission rule the SELECT and the CSV do (spec §2.2): a column the
 * caller was never granted cannot appear in the totals row either.
 *
 * The label lands in the FIRST column because that column differs per view —
 * `client_name` here, `local_work_date` on team-time, `team_member` on
 * utilization — and hunting for a designated label column would need a fifth
 * per-view map to keep in step with the other four.
 */
export function computeReportTotals(
  columns: string[],
  rows: ReportRow[],
): ReportRow | null {
  if (rows.length === 0) return null;

  // Summed once and reused, because the derived columns read these totals
  // rather than re-walking the rows.
  const sums = new Map<string, number | null>();
  for (const column of SUM_COLUMNS) {
    sums.set(column, sumColumn(rows, column));
  }

  const totals: ReportRow = {};

  for (const [index, column] of columns.entries()) {
    if (index === 0) {
      totals[column] = 'Grand Total';
      continue;
    }

    if (NEVER_SUM_COLUMNS.has(column)) {
      totals[column] = null;
      continue;
    }

    const derived = DERIVED_COLUMNS[column];
    if (derived) {
      const numerator = sums.get(derived.numerator) ?? null;
      const denominator = sums.get(derived.denominator) ?? null;
      // Null — never 0 — when the denominator is absent or zero, the same rule
      // the per-row values follow. A zero denominator means the ratio is
      // unknown, not that it is zero.
      if (numerator === null || denominator === null || denominator === 0) {
        totals[column] = null;
      } else {
        const quotient = numerator / denominator;
        totals[column] = derived.rounding === 'money'
          ? round2(quotient)
          : round4(quotient);
      }
      continue;
    }

    if (SUM_COLUMNS.has(column)) {
      const sum = sums.get(column) ?? null;
      totals[column] = sum === null ? null : (round2(sum) as ReportCellValue);
      continue;
    }

    // Everything else — names, dates, statuses, notes, flags. There is no
    // meaningful total, and a blank says so more honestly than a repeated
    // value or a count would.
    totals[column] = null;
  }

  return totals;
}
