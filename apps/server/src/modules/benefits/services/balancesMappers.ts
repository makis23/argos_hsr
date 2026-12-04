// apps/server/src/modules/benefits/services/balancesMappers.ts
import type {
  BenefitApprovalState,
  BenefitBalanceRow,
  BenefitCode,
  BenefitHoursBand,
  BenefitLedgerRow,
  BenefitRosterLedgerRow,
  BenefitTransactionType,
} from '@argos/types';
import { driverDateToLocalDate } from './calendar';

/**
 * Ledger rows into what the admin balances view shows (LG-05, EL-17, CP-07).
 *
 * Pure, and separated from the repository for the reason Technical Design §5.4
 * gives: mysql2 returns every DECIMAL as a string, and SUM over a DECIMAL is a
 * string too. Left uncoerced they concatenate rather than add, and comparisons
 * silently invert — '9.00' >= '30.00' is true between strings. That is the
 * failure this file exists to make testable without a connection.
 */

type Row = Record<string, unknown>;

/** A DECIMAL column, which arrives as a string, or null where absent. */
function decimalOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** A DECIMAL column that a SUM guarantees is present; absent means zero. */
function decimal(value: unknown): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function intOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function toBalanceRow(row: Row): BenefitBalanceRow {
  return {
    profileId: Number(row.profile_id),
    displayName: String(row.display_name),
    benefitCode: row.code as BenefitCode,

    opening: decimal(row.opening),
    accrued: decimal(row.accrued),
    used: decimal(row.used),
    adjustments: decimal(row.adjustments),
    confirmed: decimal(row.confirmed),
    projected: decimal(row.projected),
    forfeited: decimal(row.forfeited),

    // Null rather than zero where the member has never accrued this benefit.
    // A zero rate says the engine decided they accrue nothing; null says it
    // never ran for them, and an admin verifying a migration needs to tell
    // those apart.
    appliedRate: decimalOrNull(row.applied_rate),
    standardRate: decimalOrNull(row.standard_rate),

    tenureMonths: intOrNull(row.tenure_months),
    hoursBand: (row.hours_band as BenefitHoursBand | null) ?? null,
    trailingAverage: decimalOrNull(row.trailing_average),
    latestWeek: driverDateToLocalDate(row.latest_week),
  };
}

export function toLedgerRow(row: Row): BenefitLedgerRow {
  return {
    id: Number(row.id),
    benefitCode: row.code as BenefitCode,
    txnType: row.txn_type as BenefitTransactionType,
    // Non-null in the schema, so the empty-string fallback is unreachable and
    // exists only to keep the return type honest without a cast.
    effectiveDate: driverDateToLocalDate(row.effective_date) ?? '',
    weekStartDate: driverDateToLocalDate(row.week_start_date) ?? '',
    intraWeekSequence: Number(row.intra_week_sequence),
    hours: decimal(row.hours),
    approvalState: row.approval_state as BenefitApprovalState,
    grossAccrualHours: decimalOrNull(row.gross_accrual_hours),
    capForfeitedHours: decimalOrNull(row.cap_forfeited_hours),
    appliedRate: decimalOrNull(row.applied_accrual_rate),
    adjustmentReason: (row.adjustment_reason as string | null) ?? null,
  };
}

/**
 * The same ledger row, carrying the team member it belongs to.
 *
 * Built on `toLedgerRow` rather than beside it: the roster export and the
 * drill-down must read a transaction identically, and two independent
 * mappings of one table is how they would come to disagree.
 */
export function toRosterLedgerRow(row: Row): BenefitRosterLedgerRow {
  return {
    ...toLedgerRow(row),
    profileId: Number(row.profile_id),
    displayName: String(row.display_name),
  };
}
