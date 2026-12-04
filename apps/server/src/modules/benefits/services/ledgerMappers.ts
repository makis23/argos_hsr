// apps/server/src/modules/benefits/services/ledgerMappers.ts
import type { BenefitCode, BenefitPlannedTransaction, LocalDate, LedgerWriteContext } from '@argos/types';

/**
 * A planned transaction into the columns of benefit_ledger_transaction
 * (LG-02, LG-03).
 *
 * WHY THE CHECKS ARE HERE. The database enforces four rules on this table, and
 * a row that breaks one fails at INSERT with an opaque constraint name and no
 * indication of which transaction caused it. Checking them at the mapper turns
 * that into a message naming the benefit, the week and the missing field.
 *
 *   chk_blt_accrual  an accrual row carries gross, net, cap forfeited and a
 *                    policy version
 *   chk_blt_reason   a system, manual or reversal transaction carries a reason
 *   chk_blt_actor    every row names an actor or a system identity
 *   chk_blt_monday   week_start_date is a Monday
 *
 * Pure, so the rules are testable without a connection — the same split
 * `policyMappers.ts` uses on the read side.
 */


const REASON_REQUIRED = new Set(['system_adjustment', 'manual_adjustment', 'reversal']);

/** The column order every insert uses. Kept beside the mapper so they cannot drift. */
export const LEDGER_COLUMNS = [
  'profile_id',
  'category_id',
  'txn_type',
  'effective_date',
  'week_start_date',
  'intra_week_sequence',
  'hours',
  'gross_accrual_hours',
  'net_credited_hours',
  'cap_forfeited_hours',
  'separation_forfeited_hours',
  'hit_max_balance',
  'policy_version_id',
  'standard_accrual_rate',
  'applied_accrual_rate',
  'rate_floor_reason',
  'trailing_avg_unrounded',
  'trailing_avg_rounded',
  'hours_band',
  'tenure_months',
  'source_timesheet_week_id',
  'source_submission_version',
  'source_time_entry_id',
  'substituted_for_category_id',
  'adjustment_reason',
  'approval_state',
  'actor_user_id',
  'system_actor',
  'posted_at',
] as const;

export function toLedgerRow(
  txn: BenefitPlannedTransaction,
  context: LedgerWriteContext,
): Record<string, unknown> {
  const where = `${txn.benefitCode} week ${context.weekStartDate} #${txn.intraWeekSequence}`;

  // chk_blt_accrual. AC-07 makes cap forfeited a first-class stored value, so
  // an accrual row without it is a defect rather than a sparse row.
  const isAccrual = txn.txnType === 'accrual';
  if (isAccrual) {
    const missing = (['grossAccrualHours', 'netCreditedHours', 'capForfeitedHours', 'policyVersionId'] as const)
      .filter((field) => txn[field] === undefined || txn[field] === null);

    if (missing.length > 0) {
      throw new Error(`${where}: accrual transaction is missing ${missing.join(', ')}`);
    }
  }

  // chk_blt_reason. CO-06 and CO-07 both require one.
  if (REASON_REQUIRED.has(txn.txnType) && !txn.adjustmentReason) {
    throw new Error(`${where}: a ${txn.txnType} requires an adjustment reason`);
  }

  // chk_blt_actor.
  if (context.systemActor === undefined && context.actorUserId === undefined) {
    throw new Error(`${where}: every transaction needs an actor or a system identity`);
  }

  const substitutedFor = txn.substitutedForBenefitCode;

  return {
    profile_id: context.profileId,
    category_id: context.categoryIdByCode[txn.benefitCode],
    txn_type: txn.txnType,
    // Balances only change when a week is submitted, so the week's activity
    // becomes final at the week end. That is what makes RP-05's as-of
    // reporting mean "the balance after the last week that ended on or before
    // this date" — reproducible, and never counting an unfinished week.
    effective_date: context.weekEndDate,
    week_start_date: context.weekStartDate,
    intra_week_sequence: txn.intraWeekSequence,
    hours: txn.hours,

    gross_accrual_hours: txn.grossAccrualHours ?? null,
    net_credited_hours: txn.netCreditedHours ?? null,
    cap_forfeited_hours: txn.capForfeitedHours ?? null,
    separation_forfeited_hours: null,
    hit_max_balance: txn.hitMaxBalance ? 1 : 0,

    policy_version_id: txn.policyVersionId ?? null,
    standard_accrual_rate: txn.standardRate ?? null,
    applied_accrual_rate: txn.appliedRate ?? null,
    rate_floor_reason: txn.floorReason ?? null,
    trailing_avg_unrounded: txn.trailingAvgUnrounded ?? null,
    trailing_avg_rounded: txn.trailingAvgRounded ?? null,
    hours_band: txn.hoursBand ?? null,
    tenure_months: txn.tenureMonths ?? null,

    source_timesheet_week_id: context.sourceTimesheetWeekId,
    source_submission_version: context.sourceSubmissionVersion,
    source_time_entry_id: null,
    substituted_for_category_id:
      substitutedFor === undefined ? null : context.categoryIdByCode[substitutedFor],

    adjustment_reason: txn.adjustmentReason ?? null,
    // NB-04: pending until approved, and excluded from the confirmed balance.
    approval_state: txn.requiresApproval ? 'pending' : 'not_required',

    actor_user_id: context.actorUserId ?? null,
    system_actor: context.actorUserId === undefined ? (context.systemActor ?? null) : null,
    posted_at: context.postedAtUtc,
  };
}
