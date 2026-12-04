// apps/server/src/modules/time/services/reportFilters.ts
import type { LocalDate, ReportFilters, ReportView } from '@argos/types';

/**
 * The widest range a range-scoped report may span.
 *
 * The same 371 days `getOutstandingWeeks` already enforces, and for the same
 * reason: a rolling year of history plus a week of buffer is generous for any
 * real report, while refusing an accidental request for a decade.
 */
export const MAX_RANGE_DAYS = 371;

/**
 * The most rows an on-screen entry-grain report will return.
 *
 * Parent spec §6.5 sized the full history at ~17,500 rows. The Harvest import
 * landed ~38,799, so this cap is no longer "headroom for export" — it is the
 * screen limit. CSV uses `MAX_CSV_REPORT_ROWS`. Over either cap the request
 * is REFUSED (design D4). A truncated file in a payroll-adjacent report is
 * the worst failure available here, because it looks complete and is not.
 */
export const MAX_REPORT_ROWS = 25_000;

/**
 * The most rows a CSV export will return. Covers the imported Harvest history
 * (~38,799) with headroom. Same refuse-not-truncate rule as the screen.
 */
export const MAX_CSV_REPORT_ROWS = 100_000;

/**
 * The widest range a CSV export may span. 371 days cannot cover the delivered
 * 2025–2026 import; ~800 days can, without opening a decade-long request.
 */
export const MAX_CSV_RANGE_DAYS = 800;

/** Screen vs CSV date-range ceiling — kept here so the controller cannot
 *  drift from the constants the tests assert (#832). */
export function maxReportRangeDays(forCsv: boolean): number {
  return forCsv ? MAX_CSV_RANGE_DAYS : MAX_RANGE_DAYS;
}

/** Screen vs CSV row ceiling — same reason as `maxReportRangeDays`. */
export function reportRowCap(forCsv: boolean): number {
  return forCsv ? MAX_CSV_REPORT_ROWS : MAX_REPORT_ROWS;
}

/**
 * Whole days between two local dates.
 *
 * Both are parsed as UTC-midnight instants purely as a calendar substrate, the
 * way `weeks.ts` does, so the subtraction cannot be shifted by a DST
 * transition — a local-time subtraction across one gives a non-integer number
 * of days. A 'YYYY-MM-DD' local date is never handed to `new Date(iso)`; the
 * explicit `T00:00:00Z` is what makes this a UTC instant rather than a
 * zone-dependent parse.
 */
export function rangeSpanDays(from: LocalDate, to: LocalDate): number {
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * The extra predicate each view adds to the shared builder (design §2).
 *
 * An explicit entry for all seven views — including the three that add nothing
 * and the three that are not entry-grain at all — so that adding a `ReportView`
 * member without deciding its predicate is a compile error rather than a
 * silent "no filter". `Record<ReportView, …>` is what buys that.
 *
 * `utilization` and `submission-status` are null because they do not go
 * through this builder at all (`reportViews.ts` owns them); their entries
 * exist to keep the exhaustiveness guarantee, not to be used. `client-forecast`
 * is null for the same reason: it aggregates per client from its own query
 * and never calls `buildEntryWhere`, so it contributes no entry-level predicate.
 */
export const VIEW_PREDICATE: Record<ReportView, string | null> = {
  'team-time': null,
  'client-labor': null,
  // §6.1's paid-leave view. `category_type` is the taxonomy's own marker for
  // leave; `deriveBillable` already treats it as non-billable (§6a.1).
  'paid-leave': "tc.category_type = 'leave'",
  // Scoped by batch, not by predicate — see `paymentPrep.ts` (design D2).
  'payment-prep': null,
  utilization: null,
  'submission-status': null,
  // Aggregate-per-client view; reads no entry-level predicate (like
  // `utilization` and `submission-status` above).
  'client-forecast': null,
};

/**
 * The WHERE clause for an entry-grain report, and its parameters.
 *
 * EVERY value is a placeholder. The returned `sql` is assembled purely from
 * string literals in this file, so no request value can reach it — which is
 * what makes it safe for the caller to concatenate into a query. The tests
 * assert that directly.
 *
 * `role` matches `te.role_snapshot` and nothing else. Filtering on the
 * member's CURRENT role would let a promotion rewrite last quarter's numbers,
 * which is exactly what AC-13 forbids (§6.3).
 *
 * `billable` is checked against `!== undefined`, not for truthiness: `false`
 * is a real filter ("show me nonbillable time") and a truthiness test would
 * silently drop it.
 *
 * `includeCost` and `batchId` are deliberately absent — the first selects
 * columns and the second scopes a different view, and neither filters rows.
 */
export function buildEntryWhere(filters: ReportFilters): {
  sql: string;
  params: (string | number)[];
} {
  const clauses: string[] = ['te.local_work_date BETWEEN ? AND ?'];
  const params: (string | number)[] = [filters.from, filters.to];

  if (filters.profileId !== undefined) {
    clauses.push('te.profile_id = ?');
    params.push(filters.profileId);
  }
  if (filters.role !== undefined) {
    clauses.push('te.role_snapshot = ?');
    params.push(filters.role);
  }
  if (filters.clientRecordId !== undefined) {
    clauses.push('te.client_record_id = ?');
    params.push(filters.clientRecordId);
  }
  if (filters.categoryId !== undefined) {
    clauses.push('te.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters.billable !== undefined) {
    clauses.push('te.effective_billable = ?');
    params.push(filters.billable ? 1 : 0);
  }

  return { sql: clauses.join(' AND '), params };
}
