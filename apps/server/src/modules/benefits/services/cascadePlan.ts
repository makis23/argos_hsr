// apps/server/src/modules/benefits/services/cascadePlan.ts
import type {
  BenefitCode,
  BenefitFloatingReconciliation,
  BenefitLedgerMovementRow,
  BenefitPlannedFloatingUsage,
  BenefitPlannedTransaction,
  BenefitRecordedFloatingUsage,
  BenefitTransactionType,
  BenefitWeekPlan,
  LocalDate,
  CascadeAdjustmentInput,
} from '@argos/types';
import { addDays } from './calendar';

/**
 * The correction cascade (CO-05, CO-16, and B1's forward-only decision).
 *
 * WHY A CORRECTION IS NOT A ONE-WEEK EVENT. Week W's worked hours sit in the
 * trailing window of every week for the next `windowWeeks - 1` weeks, so
 * correcting W moves those weeks' averages, and with them their tier, their
 * applied rate and their accrual. Recalculating W alone would leave the
 * following weeks accruing from hours that no longer exist — the quiet
 * divergence this module was built to end.
 *
 * WHY EVERY CORRECTION IS A DELTA. The ledger is append-only and CO-05 is
 * explicit that a correction arrives as a System Adjustment rather than a
 * replacement. Posting the recomputed figure itself would double the week.
 *
 * Pure, with no import reaching `config/database`, so the two rules can be
 * tested without a connection.
 */

/** Hours are DECIMAL(12,4); a difference below that cannot be stored. */
const PRECISION = 4;
const EPSILON = 0.5 / 10 ** PRECISION;

function round(value: number): number {
  return Number(value.toFixed(PRECISION));
}

/**
 * The posted weeks a correction to `correctedWeek` invalidates, oldest first.
 *
 * Forward only (B1): earlier weeks were computed from windows that never
 * contained this week, so there is nothing there to correct. Weeks that never
 * posted are skipped rather than backfilled — a gap is a week nobody
 * submitted, and the cascade recalculates what exists.
 *
 * Oldest first matters: each week's opening balance is the previous week's
 * closing one, so posting out of order would compute headroom against a
 * balance that has not been corrected yet.
 */
export function weeksAffectedBy(
  correctedWeek: LocalDate,
  windowWeeks: number,
  postedWeeks: readonly LocalDate[],
): LocalDate[] {
  // The corrected week is in its own window and in the next windowWeeks - 1.
  const lastAffected = addDays(correctedWeek, 7 * (windowWeeks - 1));

  return [...postedWeeks]
    .filter((week) => week >= correctedWeek && week <= lastAffected)
    .sort();
}


/** First correction slot: after the week's own accrual, before anything later. */
const FIRST_CORRECTION_SEQUENCE = 90;

/**
 * The System Adjustment that reconciles one benefit for one week, or null.
 *
 * Null is the common case and is deliberate: most cascaded weeks do not move
 * at all, and a zero-hour row for each would bury the real corrections.
 *
 * The reason is never optional — `chk_blt_reason` refuses a system adjustment
 * without one, so leaving it unset is a database error waiting to happen.
 */
export function cascadeAdjustmentFor(
  input: CascadeAdjustmentInput,
): BenefitPlannedTransaction | null {
  const delta = input.recomputedMovementHours - input.postedMovementHours;

  if (Math.abs(delta) < EPSILON) return null;

  return {
    benefitCode: input.benefitCode,
    // Corrections sit after the week's own accrual in the AC-03 replay order.
    intraWeekSequence: input.intraWeekSequence ?? FIRST_CORRECTION_SEQUENCE,
    txnType: 'system_adjustment',
    hours: round(delta),
    adjustmentReason:
      `Correction cascade for the week of ${input.weekStartDate}: recomputed net movement `
      + `${round(input.recomputedMovementHours)}h against ${round(input.postedMovementHours)}h posted.`,
  };
}

/**
 * The transaction types a week's plan can produce, and therefore the only ones
 * a correction may compare against (CO-16).
 *
 * AN ALLOWLIST, NOT AN EXCLUSION LIST, so a type added to the enum later
 * cannot silently join the comparison.
 *
 * `manual_adjustment` is the exclusion that matters. The plan never produces
 * one, so counting it in the posted total would make the cascade compute a
 * delta that cancels it — erasing an admin's deliberate override on the next
 * sweep. `opening_balance`, `termination_settlement` and `rehire` are out for
 * the same reason from the other direction: they are migration and lifecycle
 * state, not a week's arithmetic.
 *
 * `reversal` IS in: it cancels a plan-produced usage row, so it belongs on the
 * same side of the ledger as the row it cancels.
 */
export const COMPARABLE_TXN_TYPES: ReadonlySet<BenefitTransactionType> = new Set<
  BenefitTransactionType
>(['accrual', 'usage', 'substituted_usage', 'system_adjustment', 'reversal']);

/** Usage types, which a standing decline holds still (NB-12). */
const USAGE_TXN_TYPES: ReadonlySet<BenefitTransactionType> = new Set<BenefitTransactionType>([
  'usage',
  'substituted_usage',
]);

/**
 * What the ledger currently holds for a week, per benefit.
 *
 * Net movement rather than a per-type figure: a balance is a sum over rows, so
 * the sum is the thing worth asserting. Rows outside the allowlist are ignored
 * here as well as in the query, because the caller is not the only defence
 * this needs.
 */
export function netMovementFor(
  rows: readonly BenefitLedgerMovementRow[],
): Record<string, number> {
  const movement: Record<string, number> = {};

  for (const row of rows) {
    if (!COMPARABLE_TXN_TYPES.has(row.txnType)) continue;

    // AC-07: for an accrual the credited figure is what reached the balance,
    // the gross is what was earned before the cap. Every other type carries
    // its whole value in `hours`.
    const value = row.txnType === 'accrual' ? (row.netCreditedHours ?? 0) : row.hours;

    movement[row.code] = (movement[row.code] ?? 0) + value;
  }

  return movement;
}

/**
 * What the same week computes now, per benefit.
 *
 * `suppressedBenefits` holds usage still where a decline stands unresolved
 * (NB-12). Both sides then contribute zero for that usage — the declined row
 * and its reversal already net to zero on the posted side — so the delta is
 * zero and nothing is written, which is exactly what re-posting a decline
 * would otherwise do.
 *
 * An accrual transaction's `hours` IS its net credited amount (`weekPlan.ts`
 * sets them equal), so reading `hours` here matches `netMovementFor` reading
 * `net_credited_hours` there.
 */
export function recomputedMovementFor(
  plan: BenefitWeekPlan,
  suppressedBenefits: ReadonlySet<string>,
): Record<string, number> {
  const movement: Record<string, number> = {};

  for (const txn of plan.transactions) {
    if (!COMPARABLE_TXN_TYPES.has(txn.txnType)) continue;

    const suppressed = suppressedBenefits.has(txn.benefitCode) && USAGE_TXN_TYPES.has(txn.txnType);

    // Still seed the key when suppressed: a benefit present in the plan but
    // absent from the result would compare as "no longer accrues" downstream.
    movement[txn.benefitCode] = (movement[txn.benefitCode] ?? 0) + (suppressed ? 0 : txn.hours);
  }

  return movement;
}

/**
 * Benefits whose usage a standing decline holds still (NB-12).
 *
 * A declined request means the ledger deliberately disagrees with the engine:
 * the engine says the member took the hours, an admin said they may not have
 * them, and the leave entry is still on the timesheet because removing it is
 * the member's job. Recomputing usage in that state would re-post exactly what
 * was declined.
 *
 * THE TEST IS WHETHER THE USAGE CHANGED, not whether the timesheet was
 * resubmitted. An earlier design compared `source_submission_version` against
 * the week's current version, taking a resubmission to mean the member had
 * fixed the entry. They do not have to: `submitWeek` increments the version
 * unconditionally, and the decline itself REOPENS the week — so the member is
 * looking at a reopened banner, a decline notice and a Submit button. One
 * click, and the declined hours went straight back onto the balance with no
 * new approval raised. Comparing the hours instead cannot be fooled that way,
 * and needs neither the version nor a read of `timesheet_week`.
 *
 * Unchanged usage means the decline stands. Any change — reduced, moved, or
 * removed — lifts suppression and the corrected figure posts on this sweep.
 * Removal is safe without special handling: the original and its reversal
 * already net to zero, so the delta lands at zero on its own.
 *
 * SUPPRESSION IS PER BENEFIT AND COVERS ALL OF THAT BENEFIT'S USAGE FOR THE
 * WEEK. `planWeek` can emit two usage rows for S&S — a covered portion and a
 * shortfall, of which only the shortfall is declined — and matching plan rows
 * to ledger rows is not something the schema supports. Comparing the benefit's
 * TOTAL usage is what makes the covered portion count as unchanged too.
 *
 * EPSILON rather than equality because hours are `DECIMAL(12,4)`: a difference
 * below that resolution is a rounding artefact, not something a member did.
 */
export function suppressedBenefitsFor(
  declinedBenefits: ReadonlySet<string>,
  postedUsageByBenefit: Record<string, number>,
  recomputedUsageByBenefit: Record<string, number>,
): Set<string> {
  const suppressed = new Set<string>();

  for (const code of declinedBenefits) {
    const posted = postedUsageByBenefit[code] ?? 0;
    const recomputed = recomputedUsageByBenefit[code] ?? 0;

    if (Math.abs(recomputed - posted) < EPSILON) suppressed.add(code);
  }

  return suppressed;
}

/** Usage a week's ledger already holds, per benefit. Declined rows included. */
export function usageOnlyFor(
  rows: readonly BenefitLedgerMovementRow[],
): Record<string, number> {
  const usage: Record<string, number> = {};

  for (const row of rows) {
    if (!USAGE_TXN_TYPES.has(row.txnType)) continue;
    usage[row.code] = (usage[row.code] ?? 0) + row.hours;
  }

  return usage;
}

/** The same figure from the recomputed plan, so the two are comparable. */
export function planUsageFor(plan: BenefitWeekPlan): Record<string, number> {
  const usage: Record<string, number> = {};

  for (const txn of plan.transactions) {
    if (!USAGE_TXN_TYPES.has(txn.txnType)) continue;
    usage[txn.benefitCode] = (usage[txn.benefitCode] ?? 0) + txn.hours;
  }

  return usage;
}

/**
 * What a corrected week must do to its floating-holiday rows (HD-04 to HD-06).
 *
 * Floating holidays are not ledger rows — they move no balance (HD-01) and are
 * counted against an annual entitlement — so they cannot be corrected by
 * posting a cancelling transaction. They are derived state, and the way to
 * correct derived state is to make it match what it derives from.
 *
 * `writeFloatingUsage` is INSERT IGNORE, which can add a row and leave one
 * alone but can neither change nor remove one. Three cases reach a correction
 * and all three need more than that: a holiday moved to another date, an hours
 * change from a band shift, and a date that stopped counting at all. A fourth
 * — the entry deleted outright — no longer arrives here, because fk_bfu_entry
 * cascades as of 2026-09-08.
 *
 * CALLERS MUST BOUND BOTH LISTS TO ONE WEEK. `uq_bfu_profile_date` is keyed on
 * (profile_id, used_date) and is not week-scoped, so an unbounded `recorded`
 * would return another week's dates for retraction.
 */
export function reconcileFloatingUsage(
  planned: readonly BenefitPlannedFloatingUsage[],
  recorded: readonly BenefitRecordedFloatingUsage[],
): BenefitFloatingReconciliation {
  const recordedByDate = new Map(recorded.map((r) => [r.usedDate, r]));
  const plannedDates = new Set(planned.map((p) => p.usedDate));

  const upsert = planned.filter((p) => {
    const existing = recordedByDate.get(p.usedDate);
    if (existing === undefined) return true;
    // Unchanged rows are left out entirely rather than written again: a
    // correction that rewrites every row it looked at is indistinguishable
    // from one that changed something.
    return existing.hours !== p.hours || existing.timeEntryId !== p.timeEntryId;
  });

  const retractDates = recorded
    .filter((r) => !plannedDates.has(r.usedDate))
    .map((r) => r.usedDate);

  return { upsert: [...upsert], retractDates };
}
