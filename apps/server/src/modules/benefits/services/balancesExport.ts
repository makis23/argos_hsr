// apps/server/src/modules/benefits/services/balancesExport.ts
import type { BenefitBalanceRow, BenefitRosterLedgerRow, ReportRow } from '@argos/types';

/**
 * The roster balances and roster ledger as export rows (LG-05, LG-06).
 *
 * Pure, and separate from the repository for the reason `balancesMappers.ts`
 * gives: the shaping is worth testing without a connection. What it adds here
 * is a second reason — `toCsv` writes the cells named by the column list and
 * nothing else, so a key spelled one way here and another way in the column
 * list produces a silently empty column rather than an error.
 *
 * FIGURES ARE EMITTED AS NUMBERS, NOT FORMATTED STRINGS. The screen rounds to
 * two places because a displayed value is never an input (AC-09); a
 * spreadsheet cell is the opposite case — Payroll sums this column, and a
 * pre-rounded string is a worse input than the stored value. The DECIMAL
 * columns are exact, so nothing is lost by passing them through.
 *
 * NULL STAYS NULL, which `toCsv` writes as an empty cell. Zero would be a
 * different claim: `balancesMappers.ts` keeps a rate of zero ("the engine
 * decided they accrue nothing") apart from an absent one ("it never ran for
 * them"), and an export that collapsed the two would defeat the migration
 * check this whole surface exists for.
 */

/** The header, and the order cells are written in. */
export const BALANCE_EXPORT_COLUMNS: string[] = [
  'Team member',
  'Benefit',
  'Opening',
  'Accrued',
  'Used',
  'Adjustments',
  'Confirmed',
  'Projected',
  'Forfeited',
  'Applied rate',
  'Standard rate',
  'Tenure months',
  'Hours band',
  'Trailing average',
  'Latest week',
];

export const LEDGER_EXPORT_COLUMNS: string[] = [
  'Team member',
  'Benefit',
  'Transaction type',
  'Effective date',
  'Week start',
  'Intra-week sequence',
  'Hours',
  'Approval state',
  'Gross accrual',
  'Cap forfeited',
  'Applied rate',
  'Adjustment reason',
];

/**
 * The benefit is written as its code rather than its screen label.
 *
 * `pto` and `safe_sick` are what the database holds and what every other
 * surface in the module names, and the export's purpose is verification
 * against those. 'S&S' would have to be translated back by hand.
 */
export function toBalanceExportRows(rows: BenefitBalanceRow[]): ReportRow[] {
  return rows.map((row) => ({
    'Team member': row.displayName,
    Benefit: row.benefitCode,
    Opening: row.opening,
    Accrued: row.accrued,
    Used: row.used,
    Adjustments: row.adjustments,
    Confirmed: row.confirmed,
    Projected: row.projected,
    Forfeited: row.forfeited,
    'Applied rate': row.appliedRate,
    'Standard rate': row.standardRate,
    'Tenure months': row.tenureMonths,
    'Hours band': row.hoursBand,
    'Trailing average': row.trailingAverage,
    'Latest week': row.latestWeek,
  }));
}

/**
 * `adjustmentReason` is passed through untouched.
 *
 * It is free text a person typed, and neutralising a leading `=` so Excel does
 * not evaluate it is `toCsv`'s job — doing it here as well would double the
 * apostrophe on every reason that needs one.
 */
export function toLedgerExportRows(rows: BenefitRosterLedgerRow[]): ReportRow[] {
  return rows.map((row) => ({
    'Team member': row.displayName,
    Benefit: row.benefitCode,
    'Transaction type': row.txnType,
    'Effective date': row.effectiveDate,
    'Week start': row.weekStartDate,
    'Intra-week sequence': row.intraWeekSequence,
    Hours: row.hours,
    'Approval state': row.approvalState,
    'Gross accrual': row.grossAccrualHours,
    'Cap forfeited': row.capForfeitedHours,
    'Applied rate': row.appliedRate,
    'Adjustment reason': row.adjustmentReason,
  }));
}

/**
 * The download name.
 *
 * The roster scope is in the name because two exports taken on the same day
 * differ only in whether inactive members are in them, and a browser silently
 * overwrites — or worse, keeps both under one name with a numeric suffix, so
 * which is which is guesswork a week later.
 */
export function exportFilename(
  kind: 'balances' | 'ledger',
  includeInactive: boolean,
  today: string,
): string {
  return `benefits-${kind}-${includeInactive ? 'all' : 'active'}-${today}.csv`;
}
