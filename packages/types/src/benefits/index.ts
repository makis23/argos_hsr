// packages/types/src/benefits/index.ts
//
// Benefits Accrual Module. Requirement IDs refer to the Benefits Accrual
// Module Confluence page (v0.4).
//
// Only the calculation domain is modelled here so far. Row-shaped types wait
// on the schema being approved, so that a column rename does not ripple
// through code written against a guess.

import type { LocalDate } from '../time';
import type { BenefitPaymentRail } from './jurisdiction';

/**
 * The two halves of the weekly-hours band, EL-12.
 *
 * Half-open with an inclusive lower bound: an average of exactly the boundary
 * is in the higher band. Named rather than a boolean so the stored value reads
 * the same in the ledger, the derived-tier row and a report column.
 */
export type BenefitHoursBand = 'below_boundary' | 'at_or_above_boundary';

/**
 * One week of the trailing window, as the tier calculation sees it (EL-06).
 *
 * A week with no submission is passed as zeros rather than omitted, because
 * EL-09 keeps it in the denominator. A week flagged as approved unpaid leave
 * of absence leaves the denominator entirely (EL-08).
 */
export interface BenefitWindowWeek {
  weekStartDate: LocalDate;
  /** Actual worked hours. Paid leave is never counted here (§3.2). */
  workedHours: number;
  /**
   * Paid leave hours — PTO, VPTO, MHD, S&S and paid holidays. Counted in the
   * tier numerator only (EL-07); accrual itself multiplies worked hours alone,
   * so paid leave still earns nothing.
   */
  paidLeaveHours: number;
  isUnpaidLeaveOfAbsence: boolean;
}

/**
 * The shared derived value of EL-17, computed once per team member per week.
 *
 * Both the unrounded and the rounded average are carried, per EL-11: the
 * rounded one is what the band comparison and the holiday tiers use, and what
 * the team member sees, so the figure shown and the figure decided on are the
 * same figure.
 */
export interface BenefitTrailingAverage {
  numeratorHours: number;
  denominatorWeeks: number;
  unrounded: number;
  rounded: number;
  hoursBand: BenefitHoursBand;
}

/**
 * What stops a benefit type accruing for a team member in a given week.
 *
 * `missing_start_date` is distinguished from `tenure` on purpose: the first is
 * a blocking data exception that belongs in the queue (MD-03, EQ-06), the
 * second is the normal state of someone who simply has not been here long
 * enough yet.
 */
export type BenefitEligibilityBlocker = 'worked_hours' | 'tenure' | 'missing_start_date';

export interface BenefitEligibilityInput {
  /** Cumulative LIFETIME actual worked hours. Paid leave never counts (EL-02). */
  cumulativeWorkedHours: number;
  /** Completed calendar months at the week end date, or null if no start date (MD-03). */
  tenureMonths: number | null;
  /** True for S&S, which is exempt from both EL-01 conditions (EL-03). */
  isExemptFromEligibility: boolean;
  workedHoursThreshold: number;
  tenureMonthsThreshold: number;
}

export interface BenefitEligibility {
  accrues: boolean;
  /** Empty when accruing. */
  blockers: BenefitEligibilityBlocker[];
}

export interface BenefitCreditInput {
  /** Gross accrual earned for the week, already rounded to four decimals (AC-05). */
  gross: number;
  /**
   * The balance at the moment accrual runs — after this week's usage, system
   * adjustments and manual adjustments have posted (AC-03, AC-04).
   */
  balanceHours: number;
  /** The ceiling, or null for No Cap (CP-06). Never a large placeholder. */
  maxBalanceHours: number | null;
}

export interface BenefitCreditResult {
  netCreditedHours: number;
  capForfeitedHours: number;
  endingBalanceHours: number;
  /** Drives the CP-08 message and the EQ-02 "accruals paused" exception. */
  hitMaxBalance: boolean;
}

/**
 * The two paths offered at submission when S&S usage exceeds the balance
 * (US-04). `substitute` is the default, because it avoids an approval request
 * and leaves nobody with a negative balance.
 */
export type BenefitSubstitutionPath = 'substitute' | 'go_negative';

export interface BenefitSickUsageInput {
  requestedHours: number;
  /** End-of-week net S&S balance, after this week's accrual (US-04, NB-03). */
  sickBalanceHours: number;
  /** End-of-week net PTO balance, on the same basis. */
  ptoBalanceHours: number;
  path: BenefitSubstitutionPath;
}

/**
 * How the request is charged. The three figures always sum to the requested
 * hours, so leave reporting can show the whole thing as S&S (US-05) while the
 * balances move in the right ledgers.
 */
export interface BenefitSickUsagePlan {
  /** Charged to the S&S ledger against an available balance. */
  sickUsageHours: number;
  /** Charged to PTO, flagged as substituted for S&S and linked to the entry (US-05). */
  substitutedPtoHours: number;
  /** Goes negative on S&S and needs the §10 approval (US-06, NB-04). */
  negativeSickHours: number;
}

/**
 * The holiday values held on a policy version (PC-02, §4.1).
 *
 * `hoursBandBoundary` is the same 30.00 the accrual engine uses, reused rather
 * than duplicated so there is one boundary in the system (HD-05).
 */
export interface BenefitHolidayPolicy {
  /** Minimum rounded trailing weekly average for any holiday pay (HD-03). */
  eligibilityMinAverage: number;
  hoursBandBoundary: number;
  hoursAtOrAboveBoundary: number;
  hoursBelowBoundary: number;
}

export interface BenefitHolidayEntitlement {
  eligible: boolean;
  /** Zero when not eligible. Holidays have no balance to carry (HD-01). */
  hours: number;
}

/**
 * One row of a policy version's rate table (§4.2).
 *
 * The tenure range is half-open [from, to) with a null upper bound for the
 * open-ended band, so the rows themselves define the bands (EL-14).
 */
export interface BenefitRateRow {
  hoursBand: BenefitHoursBand;
  tenureFromMonths: number;
  /** Null for the open-ended band. */
  tenureToMonths: number | null;
  /** Hours accrued per actual hour worked. */
  accrualRate: number;
}

/** A per-jurisdiction minimum accrual rate (PC-09). Empty table at launch. */
export interface BenefitJurisdictionFloor {
  minAccrualRate: number;
  floorReason: string;
}

/**
 * The rate actually used, alongside the rate the table would have given.
 *
 * LG-03 stores all three so a transaction whose rate differs from the table
 * explains itself without anyone re-deriving which floor was in force.
 */
export interface BenefitAppliedRate {
  standardRate: number;
  appliedRate: number;
  /** Null unless a floor raised the rate. */
  floorReason: string | null;
}

/**
 * Every ledger transaction type the schema can hold (LG-01). Named so the
 * cascade's comparison (CO-16) can reference the whole set rather than
 * repeating this union inline.
 *
 * The nine members mirror `benefit_ledger_transaction.txn_type`'s ENUM
 * exactly. Restored after a merge deleted both copies of a duplicated
 * declaration rather than one, leaving this comment orphaned above nothing
 * while three interfaces below still referenced the name.
 */
export type BenefitTransactionType =
  | 'opening_balance'
  | 'usage'
  | 'substituted_usage'
  | 'system_adjustment'
  | 'manual_adjustment'
  | 'accrual'
  | 'rehire'
  | 'termination_settlement'
  | 'reversal';

/**
 * LG-01's approval states. A pending row is a usage row awaiting an NB-04
 * decision, not a transaction type of its own — which is why this is a
 * separate axis from `BenefitTransactionType`.
 */
export type BenefitApprovalState = 'not_required' | 'pending' | 'approved' | 'declined';

/**
 * A ledger transaction as the reconciliation report reads it (LG-01, RP-01).
 *
 * `hours` is signed, per LG-02: usage is negative, accrual positive. For an
 * accrual row it is the NET credited amount, which is what RP-02 means by
 * Accrued.
 */
export interface BenefitReportTransaction {
  txnType: BenefitTransactionType;
  hours: number;
  /** Informational: earned but not credited at the ceiling (AC-07, CP-07). */
  capForfeitedHours?: number;
  /** Informational: a balance extinguished at separation (CO-11, LI-11). */
  separationForfeitedHours?: number;
}

/**
 * One row of the reconciliation report (RP-01).
 *
 * Cap Forfeited sits outside the RP-02 identity; Separation Forfeited is
 * inside Other Ledger Movement and reported separately only for readability.
 */
export interface BenefitReconciliationRow {
  beginningBalanceHours: number;
  accruedHours: number;
  capForfeitedHours: number;
  usedHours: number;
  systemAdjustmentHours: number;
  manualAdjustmentHours: number;
  otherLedgerMovementHours: number;
  separationForfeitedHours: number;
  endingBalanceHours: number;
}

/**
 * The four accrued benefit types, keyed by their `time_category.code`.
 *
 * Deliberately the category codes rather than a parallel enum: US-01 and §3.1
 * require a stable identifier that cannot be inferred from row or display
 * position, and the seeded categories already are one.
 *
 * `paid_holiday` is absent. Holidays have no ledger and no balance (HD-01).
 */
export type BenefitCode = 'pto' | 'vpto' | 'mhd' | 'safe_sick';

/** The per-benefit half of a policy version (PC-02, §4.1, §4.2). */
export interface BenefitPolicyForBenefit {
  /** True for S&S, exempt from both EL-01 conditions (EL-03). */
  isExemptFromEligibility: boolean;
  /** Null for No Cap (CP-06). */
  maxBalanceHours: number | null;
  /**
   * How far below zero this benefit may go before NB-03 raises an approval.
   *
   * A POSITIVE MAGNITUDE. Stored unsigned so the sign convention lives in the
   * engine rather than in the data — `weekPlan.ts` is the only place that
   * knows the balance is compared against its negation, and a policy row
   * carrying `-8` for "eight hours of headroom" would invite the opposite
   * reading somewhere else.
   *
   * Zero restores the original NB-03 rule: any negative needs approval.
   */
  negativeAllowanceHours: number;
  rates: BenefitRateRow[];
  floor: BenefitJurisdictionFloor | null;
}

export interface BenefitWeekPolicy {
  policyVersionId: number;
  workedHoursThreshold: number;
  tenureMonthsThreshold: number;
  /** EL-06. Configurable, so the engine reads it rather than assuming 13. */
  trailingWindowWeeks: number;
  hoursBandBoundary: number;
  benefits: Record<BenefitCode, BenefitPolicyForBenefit>;
}

/** What this week brings to one benefit type's ledger. */
export interface BenefitWeekBenefitState {
  /** Confirmed balance before any of this week's transactions post. */
  openingBalanceHours: number;
  /** Submitted leave hours for this benefit type this week (US-03). */
  requestedUsageHours: number;
  /** Signed. Corrections cascading in from CO-05. */
  systemAdjustmentHours: number;
  /** Signed. An admin's journal-style entry (CO-07). */
  manualAdjustmentHours: number;
}

export interface BenefitWeekInput {
  weekStartDate: LocalDate;
  /** The Sunday. EL-15 anchors tenure here, never to today. */
  weekEndDate: LocalDate;
  originalStartDate: LocalDate | null;
  /** Cumulative lifetime actual worked hours through this week (EL-01, EL-02). */
  cumulativeWorkedHours: number;
  /** This week's actual worked minutes. Minutes are the unit of storage (AC-09). */
  workedMinutes: number;
  /** The trailing window, most recent complete weeks including this one (EL-06). */
  windowWeeks: BenefitWindowWeek[];
  state: Record<BenefitCode, BenefitWeekBenefitState>;
  /** The team member's choice at submission when S&S falls short (US-04). */
  substitutionPath: BenefitSubstitutionPath;
  policy: BenefitWeekPolicy;
}

/**
 * A transaction the engine intends to write, with its AC-03 sequence number.
 *
 * The accrual fields carry the LG-03 provenance so the row can explain itself
 * later without re-reading the policy tables as they stand today.
 */
export interface BenefitPlannedTransaction {
  benefitCode: BenefitCode;
  intraWeekSequence: number;
  txnType: 'usage' | 'substituted_usage' | 'system_adjustment' | 'manual_adjustment' | 'accrual';
  /** Signed: usage negative, accrual positive (LG-02). */
  hours: number;
  grossAccrualHours?: number;
  netCreditedHours?: number;
  capForfeitedHours?: number;
  hitMaxBalance?: boolean;
  policyVersionId?: number;
  standardRate?: number;
  appliedRate?: number;
  floorReason?: string | null;
  hoursBand?: BenefitHoursBand;
  tenureMonths?: number | null;
  /** Set on a PTO row covering an S&S shortfall (US-05). */
  substitutedForBenefitCode?: BenefitCode;
  /** NB-04: pending until approved, and excluded from the confirmed balance. */
  requiresApproval?: boolean;
  /** Required for system and manual adjustments (CO-06, CO-07). */
  adjustmentReason?: string;
  trailingAvgUnrounded?: number;
  trailingAvgRounded?: number;
}

export interface BenefitWeekPlan {
  /** The shared derived value of EL-17, computed once for the week. */
  tier: BenefitTrailingAverage & { tenureMonths: number | null };
  eligibility: Record<BenefitCode, BenefitEligibility>;
  /** Ordered by benefit, then by AC-03 sequence within each benefit. */
  transactions: BenefitPlannedTransaction[];
  /** Excludes pending transactions — the confirmed balance of MV-02. */
  endingBalances: Record<BenefitCode, number>;
  /** Includes pending transactions — the projected balance of NB-08. */
  projectedEndingBalances: Record<BenefitCode, number>;
  approvalsRequired: { benefitCode: BenefitCode; hours: number }[];
  /** Data faults for the exception queue (MD-03, EQ-02, EQ-06). */
  blockingExceptions: BenefitEligibilityBlocker[];
}

export * from './jurisdiction';

/**
 * The member master data the admin screen sets (MD-02, MD-04, MD-05, MD-08).
 *
 * Every field is nullable: MD-03 makes a missing start date a blocking
 * exception surfaced in the queue, not a validation error that stops the rest
 * of the record being saved.
 */
export interface BenefitMemberContext {
  originalStartDate: string | null;
  paymentRail: BenefitPaymentRail | null;
  /** ISO 3166-1 alpha-2, stored uppercase so PC-09 can match it exactly. */
  workCountry: string | null;
  /** A subdivision code, or null meaning country-wide. */
  workRegion: string | null;
  coachProfileId: number | null;
}

export type BenefitMemberContextResult =
  | { ok: true; value: BenefitMemberContext }
  | { ok: false; errors: { field: string; message: string }[] };

/**
 * One team member as the benefits admin screen shows them.
 *
 * `missing` is what still blocks accrual (MD-02, MD-04, MD-05, MD-08) — the
 * same conditions EQ-02 raises as exceptions, surfaced before they get that
 * far. It is not a validation result: a record with every field null is valid
 * and saveable, because MD-03 makes a missing start date an exception rather
 * than an error.
 */
export interface BenefitMemberContextRow extends BenefitMemberContext {
  profileId: number;
  displayName: string;
  isActive: boolean;
  coachDisplayName: string | null;
  missing: string[];
}

/** A candidate coach for the picker. Restricted to active profiles (MD-08). */
export interface BenefitCoachOption {
  profileId: number;
  displayName: string;
}

/**
 * What a user may do in the benefits admin surfaces (PM-01, PM-03).
 *
 * Named capabilities rather than an admin flag, so introducing §18's
 * four-role model is a change in one resolver rather than across every route.
 */
export interface BenefitsCapabilities {
  canViewBenefitsAdmin: boolean;
  canManageMemberContext: boolean;
  canManagePolicy: boolean;
}

/** One floating holiday to record against the five HD-04 grants per year. */
export interface BenefitPlannedFloatingUsage {
  usedDate: string;
  /** The calendar year of `usedDate` (HD-08). */
  benefitYear: number;
  /** What the policy delivers (HD-05), not what the member logged. */
  hours: number;
  timeEntryId: number | null;
}

/**
 * Floating holidays used and remaining for one benefit year (HD-06, MV-09).
 *
 * `remaining` floors at zero and the excess is reported separately. HD-01
 * gives holidays no balance to go negative into, and a team member reading
 * "-1 remaining" learns less than "5 of 5 used, 1 over".
 */
export interface BenefitFloatingSummary {
  benefitYear: number;
  entitlement: number;
  /** Days used, which is what the entitlement is counted in. */
  used: number;
  remaining: number;
  overEntitlement: number;
  /** Total hours delivered, which vary with the average at the time. */
  hours: number;
  /**
   * HD-03: whether a holiday taken today would be paid at all.
   *
   * CARRIED ON THE SUMMARY SO THE SURFACE CANNOT DISAGREE WITH THE ENGINE.
   * `planFloatingUsage` has always refused to deliver a holiday below the
   * minimum average, but the summary used to report the raw policy count, so
   * members under the minimum were shown a full entitlement they could not
   * spend. Deriving it here means one answer rather than two.
   *
   * `entitlement` and `remaining` are deliberately NOT zeroed when this is
   * false: HD-03 spends nothing below the minimum, so the pool is intact and
   * the member may qualify later in the year as their average moves.
   */
  eligible: boolean;
  /** HD-05: hours one floating day delivers at the current average. Zero when ineligible. */
  hoursPerDay: number;
  /** The rounded average the decision was made from; null when no week has been calculated. */
  trailingAverage: number | null;
  /** The policy minimum, so a surface can say what the bar is rather than hardcode it. */
  minAverage: number;
}

/** Every exception type EQ-02 lists, plus the cascade queue CO-16 fills. */
export type BenefitExceptionType =
  | 'missing_start_date'
  | 'missing_jurisdiction'
  | 'missing_payment_rail'
  | 'missing_cost_rate'
  | 'missing_coach'
  | 'pending_negative_approval'
  | 'accrual_paused_at_maximum'
  | 'opening_above_maximum'
  | 'submitted_time_no_accrual'
  | 'accruing_despite_exclusion'
  | 'excluded_with_leave'
  | 'week_without_policy_version'
  | 'unpaid_leave_awaiting_confirmation'
  | 'separated_without_settlement'
  | 'cascade_pending';

/**
 * How narrowly an exception blocks (EQ-06).
 *
 * Never a bare boolean: EQ-06's principle is that a block is scoped as
 * narrowly as the missing input allows, so "blocking" alone would lose the
 * distinction between stopping one benefit type and stopping a payment run.
 */
export type BenefitExceptionClassification =
  | 'blocking_tenure_dependent'
  | 'blocking_benefit_type'
  | 'blocking_payment_and_liability'
  | 'blocking_close_and_payout'
  | 'non_blocking';

export interface BenefitExceptionMeta {
  type: BenefitExceptionType;
  label: string;
  /** What the block actually stops, in the words of EQ-06's table. */
  effect: string;
  requirement: string;
  classification: BenefitExceptionClassification;
}

/** One row of the exception queue (EQ-01). */
export interface BenefitException {
  type: BenefitExceptionType;
  classification: BenefitExceptionClassification;
  profileId: number | null;
  displayName: string | null;
  /** Set where the exception is about one benefit type. */
  benefitCode: BenefitCode | null;
  /** Set where the exception is about one week. */
  weekStartDate: string | null;
  detail: string | null;
}

/** One line of the queue's breakdown by type (EQ-05). */
export interface BenefitExceptionTypeCount extends BenefitExceptionMeta {
  count: number;
}

/**
 * The exception queue as a surface receives it (EQ-01, EQ-04, EQ-05).
 *
 * `affectedProfileCount` is deliberately not `total`: the number that means
 * something to an admin is how many team members need attention, and one
 * person missing four fields is one person, not four problems.
 */
export interface BenefitExceptionSummary {
  total: number;
  blockingCount: number;
  affectedProfileCount: number;
  exceptions: BenefitException[];
  byType: BenefitExceptionTypeCount[];
}

/**
 * One team member's position in one benefit, as the admin balances view shows
 * it (LG-05, EL-17, EL-18, CP-07).
 *
 * The confirmed/projected split is MV-02 and NB-08: a usage row awaiting a
 * negative-balance decision moves `projected` but not `confirmed`, so the two
 * disagreeing is precisely where the pending approvals are. The view leans on
 * that rather than querying approval state separately.
 *
 * The component figures are not derivable from `confirmed` — a balance is a
 * sum over signed rows, and an admin verifying a migration needs to see which
 * way each part pushed.
 */
export interface BenefitBalanceRow {
  profileId: number;
  displayName: string;
  benefitCode: BenefitCode;

  opening: number;
  accrued: number;
  used: number;
  adjustments: number;
  confirmed: number;
  projected: number;
  /** Cumulative cap forfeiture, which CP-07 requires stay visible. */
  forfeited: number;

  /**
   * The rates from the most recent accrual row for this benefit. Null where
   * the member has never accrued it — not yet eligible, or excluded.
   */
  appliedRate: number | null;
  standardRate: number | null;

  /** From the latest `benefit_weekly_tier` row, so every surface agrees. */
  tenureMonths: number | null;
  hoursBand: BenefitHoursBand | null;
  trailingAverage: number | null;
  latestWeek: string | null;
}

/** One ledger transaction as the drill-down lists it, in replay order (LG-06). */
export interface BenefitLedgerRow {
  id: number;
  benefitCode: BenefitCode;
  txnType: BenefitTransactionType;
  effectiveDate: string;
  weekStartDate: string;
  intraWeekSequence: number;
  hours: number;
  approvalState: BenefitApprovalState;
  grossAccrualHours: number | null;
  capForfeitedHours: number | null;
  appliedRate: number | null;
  adjustmentReason: string | null;
}

/**
 * A ledger transaction carrying the team member it belongs to.
 *
 * The drill-down's `BenefitLedgerRow` is read one profile at a time, so the
 * owner is the panel's heading rather than a field. The roster export is one
 * flat file across everybody, where a row that does not name its owner cannot
 * be attributed once the file is sorted.
 */
export interface BenefitRosterLedgerRow extends BenefitLedgerRow {
  profileId: number;
  displayName: string;
}

/** What a decline needs to know about the transaction it is reversing (NB-12). */
export interface BenefitReversalInput {
  originalTxnId: number;
  profileId: number;
  categoryId: number;
  /** The original's signed hours. Usage is negative, so a reversal is positive. */
  hours: number;
  effectiveDate: string;
  weekStartDate: string;
  reason: string;
  actorUserId: number;
  postedAtUtc: string;
}

/** The reversal row a decline posts. `chk_blt_reason` rejects one with no reason. */
export interface BenefitReversalRow {
  profileId: number;
  categoryId: number;
  txnType: 'reversal';
  effectiveDate: string;
  weekStartDate: string;
  intraWeekSequence: number;
  hours: number;
  reversesTxnId: number;
  adjustmentReason: string;
  actorUserId: number;
  postedAt: string;
}

/** One undecided negative-balance request, as the queue lists it (NB-06). */
export interface BenefitPendingApproval {
  id: number;
  profileId: number;
  displayName: string;
  benefitCode: BenefitCode;
  weekStartDate: string;
  effectiveDate: string;
  /** A positive magnitude; the ledger row itself is signed. */
  requestedHours: number;
  /**
   * The balance as it stood at the END OF THE REQUEST'S WEEK, not today.
   *
   * Historical by design — the audit record has to say what was true when the
   * request was raised. It is therefore the wrong figure to decide on, which
   * is why `currentConfirmed` and `currentProjected` sit beside it: the
   * backfilled requests were up to eight months stale by the time anyone read
   * them.
   */
  projectedBalanceHours: number;

  /** The balance now, decided rows only (NB-08). */
  currentConfirmed: number;
  /** The balance now, including every undecided request. */
  currentProjected: number;

  /**
   * Other undecided requests for the same member and benefit.
   *
   * Deciding one of a pair in isolation is how an approver waves through 40
   * hours and then meets the 17 that followed it.
   */
  otherPendingCount: number;
  otherPendingHours: number;

  /** From the most recent accrual row; null where the benefit never accrued. */
  appliedRate: number | null;
  /** The stored rounded trailing average of EL-17. */
  trailingAverage: number | null;
  /** Roughly what a week earns at the current pace — how fast this recovers. */
  ratePerWeek: number | null;
  /**
   * Whole weeks before the current projected balance returns to zero.
   *
   * Computed server-side rather than in the view, so the queue and anything
   * else that quotes it cannot drift apart. Null where there is no answer: a
   * balance that is not negative, or no rate to recover at.
   */
  weeksToRecover: number | null;

  /**
   * The leave dates behind the request.
   *
   * RECONSTRUCTED, not linked. `source_time_entry_id` is null on every ledger
   * row, so these are the leave entries matching the member, benefit and week
   * rather than the entries the engine actually posted. Right in every
   * ordinary case, but an inference — the UI must not present it as the
   * authoritative link.
   */
  entryDates: string[];
}

/** A declined request as the member's own daily log shows it (NB-12). */
export interface BenefitDeclinedNotice {
  benefitCode: BenefitCode;
  /** Positive magnitude of the request that was declined. */
  hours: number;
  weekStartDate: string;
  reason: string;
  decidedAt: string;
}

/**
 * A posted ledger row as the correction cascade compares it (CO-16).
 *
 * `netCreditedHours` is null on every non-accrual row. For an accrual row it
 * is what reached the balance after the cap took its share (AC-07, CP-07),
 * which is the figure a correction must compare against — not the gross.
 */
export interface BenefitLedgerMovementRow {
  code: string;
  txnType: BenefitTransactionType;
  hours: number;
  netCreditedHours: number | null;
}

/** A floating holiday already recorded against the entitlement (HD-04). */
export interface BenefitRecordedFloatingUsage {
  usedDate: string;
  hours: number;
  timeEntryId: number | null;
}

/**
 * What a corrected week must do to its floating-holiday rows.
 *
 * `retractDates` is a delete list, which is why it is a separate field rather
 * than an absence: the thing being removed should be named.
 */
export interface BenefitFloatingReconciliation {
  upsert: BenefitPlannedFloatingUsage[];
  retractDates: string[];
}

/**
 * One benefit's settings on a policy version (PC-02).
 *
 * `isNoCap` and `maxBalanceHours` are a checked pair: No Cap means a null
 * maximum, a cap means a positive one. `chk_bpb_cap` enforces it in the
 * database so Finding 27 — S&S stored as 99,999,999 — is unrepresentable
 * rather than merely discouraged.
 */
export interface BenefitPolicyBenefitRow {
  benefitCode: BenefitCode;
  categoryId: number;
  isNoCap: boolean;
  maxBalanceHours: number | null;
  /** NB-03 headroom, as a positive magnitude. See `BenefitPolicyForBenefit`. */
  negativeAllowanceHours: number;
  isExemptFromEligibility: boolean;
  isPaidAtTermination: boolean;
  rehireReinstateMonths: number;
}

/**
 * One cell of the accrual rate grid (PC-02, EL-12, EL-14).
 *
 * The tenure band is a half-open `[from, to)` range with a null upper bound
 * for the open-ended band, so EL-14's inclusivity lives in data. The band is
 * copied from the version being superseded and never edited — see the design's
 * §5 — which is why these four fields identify a row rather than describe it.
 */
export interface BenefitPolicyRateRow {
  categoryId: number;
  benefitCode: BenefitCode;
  hoursBand: BenefitHoursBand;
  tenureFromMonths: number;
  /** Null is the open-ended band. Never coerce it to 0 — see §5.4. */
  tenureToMonths: number | null;
  accrualRate: number;
}

/**
 * A per-jurisdiction minimum accrual rate (PC-09).
 *
 * A null `workRegion` is a country-wide floor. The database resolves it to
 * `'*'` in a generated `work_region_key` so a country-wide floor and a
 * region-specific one coexist under `uq_bjf_jurisdiction` without colliding.
 *
 * `floorReason` is required, not decorative: LG-03 stores it on every
 * transaction a floor touched, because a rate that differs from the table has
 * to explain itself years later.
 */
export interface BenefitPolicyFloorRow {
  categoryId: number;
  benefitCode: BenefitCode;
  /** ISO 3166-1 alpha-2. `work_country` is CHAR(2). */
  workCountry: string;
  workRegion: string | null;
  minAccrualRate: number;
  floorReason: string;
}

/**
 * A policy version as the admin list shows it (PC-07, PC-10).
 *
 * `isApplied` is the PC-07 gate and counts BOTH ledger transactions and weekly
 * tier rows: EL-17 makes the stored tier the figure every consumer reads, so a
 * version that produced one has been used even if no ledger row followed.
 */
export interface BenefitPolicyVersionSummary {
  id: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string | null;
  isApplied: boolean;
  ledgerRefs: number;
  tierRefs: number;
  benefitRowCount: number;
  rateRowCount: number;
  floorRowCount: number;
}

/** Every value on a policy version, for the detail form (PC-02). */
export interface BenefitPolicyVersionDetail extends BenefitPolicyVersionSummary {
  eligibilityWorkedHours: number;
  eligibilityTenureMonths: number;
  trailingWindowWeeks: number;
  hoursBandBoundary: number;
  approachingMaxProportion: number;
  holidayEligibilityMinAvg: number;
  floatingEntitlementCount: number;
  floatingHoursAtOrAboveBoundary: number;
  floatingHoursBelowBoundary: number;
  benefits: BenefitPolicyBenefitRow[];
  rates: BenefitPolicyRateRow[];
  floors: BenefitPolicyFloorRow[];
}

/**
 * A create or replace request (PC-04, PC-10).
 *
 * `sourceVersionId` is the version this was cloned from, and is what the
 * server checks the submitted band structure against. It is required even on
 * a replace, where it is the version being edited: the bands must match
 * whatever they already were.
 */
export interface BenefitPolicyWriteRequest {
  sourceVersionId: number;
  /** A Monday (PC-03). Not editable on a replace — see the design's §3.1. */
  effectiveFrom: string;
  note: string | null;
  eligibilityWorkedHours: number;
  eligibilityTenureMonths: number;
  trailingWindowWeeks: number;
  hoursBandBoundary: number;
  approachingMaxProportion: number;
  holidayEligibilityMinAvg: number;
  floatingEntitlementCount: number;
  floatingHoursAtOrAboveBoundary: number;
  floatingHoursBelowBoundary: number;
  benefits: BenefitPolicyBenefitRow[];
  rates: BenefitPolicyRateRow[];
  floors: BenefitPolicyFloorRow[];
}

/** One field-level problem with a policy write, for the form to render. */
export interface PolicyFieldError {
  field: string;
  message: string;
}

export interface BenefitMyBalance {
  benefitCode: BenefitCode;
  /** Posted and decided (MV-01). */
  confirmed: number;
  /** Confirmed, plus pending usage, minus unposted leave (MV-03). */
  projected: number;
  /** The unposted leave included in `projected`, signed negative. */
  unpostedUsage: number;
  /** Cumulative cap forfeiture to date (CP-07, MV-07). */
  forfeited: number;
  /** MV-08. Null where no tier exists to convert with. */
  confirmedDays: number | null;
  projectedDays: number | null;
  /** From the most recent accrual row, as the admin view reads it. */
  appliedRate: number | null;
  /** Approximate hours earned per week at the current pace (MV-06). */
  ratePerWeek: number | null;
}

/**
 * The EL-18 explanation fields, which MV-05 puts in front of the team member
 * rather than leaving to administrators.
 */
export interface BenefitMyExplanation {
  trailingAverage: number | null;
  hoursBand: BenefitHoursBand | null;
  tenureMonths: number | null;
  policyVersionId: number | null;
  latestWeek: string | null;
  /** `trailingAverage / 5`, the divisor behind every day figure (MV-08). */
  approxDayHours: number | null;
}

/** Leave entered but not yet posted to the ledger, per benefit (MV-03). */
export interface BenefitUnpostedLeaveRow {
  benefitCode: BenefitCode;
  /** Positive hours. The caller applies the sign. */
  hours: number;
}

/**
 * Everything the individual view renders, in one response (§14).
 *
 * Composed server-side rather than split across endpoints: an authenticated
 * request carries a fixed middleware cost here, so the count of round trips
 * dominates the cost of any one of them.
 *
 * MV-10 is served by what this deliberately omits — no reconciliation table.
 */
export interface BenefitMySummary {
  profileId: number;
  displayName: string;
  balances: BenefitMyBalance[];
  explanation: BenefitMyExplanation;
  /** Null where no policy version covers today, which the view reports. */
  floating: BenefitFloatingSummary | null;
  ledger: BenefitLedgerRow[];
}

// Moved from apps/server/src/modules/benefits/services/calendar.ts, apps/server/src/modules/benefits/services/cascadePlan.ts, apps/server/src/modules/benefits/services/cascadeRunner.ts, apps/server/src/modules/benefits/services/exceptionCatalogue.ts, apps/server/src/modules/benefits/services/floatingHolidays.ts, apps/server/src/modules/benefits/services/floatingRepo.ts, apps/server/src/modules/benefits/services/individualViewMappers.ts, apps/server/src/modules/benefits/services/individualViewRepo.ts, apps/server/src/modules/benefits/services/ledger.ts, apps/server/src/modules/benefits/services/ledgerMappers.ts, apps/server/src/modules/benefits/services/negativeApprovals.ts, apps/server/src/modules/benefits/services/policyMappers.ts, apps/server/src/modules/benefits/services/policyRepo.ts, apps/server/src/modules/benefits/services/policyVersion.ts, apps/server/src/modules/benefits/services/weekInputs.ts, apps/server/src/modules/benefits/services/weeklyAccrual.ts, apps/server/src/modules/benefits/services/windowBuilder.ts

export interface CalendarParts {
  year: number;
  month: number;
  day: number;
}

export interface CascadeAdjustmentInput {
  benefitCode: BenefitCode;
  /**
   * The posted net movement for this benefit and week: the sum of accrual,
   * usage, substituted usage, prior corrections and reversals, not credited
   * hours alone.
   */
  postedMovementHours: number;
  /**
   * What the same week's net movement computes to when recomputed from
   * current data — the same five transaction types, recomputed.
   */
  recomputedMovementHours: number;
  weekStartDate: LocalDate;
  /**
   * Where the correction lands in the AC-03 replay order.
   *
   * `uq_blt_sequence` is on (profile, category, week, sequence), so a week
   * corrected twice needs two different sequences or the second INSERT fails.
   * The caller knows what is already posted; the default is only the first.
   */
  intraWeekSequence?: number;
}

export interface CascadeRunResult {
  claimed: number;
  completed: number;
  failed: number;
  /** Adjustment rows actually posted. Usually far fewer than weeks visited. */
  adjustmentsPosted: number;
}

export interface ClassificationContext {
  /**
   * Whether any PC-09 floor exists at all.
   *
   * The only piece of data a classification depends on. MD-04 calls
   * jurisdiction non-blocking BECAUSE rates are universal while the table is
   * empty; EQ-06 flips it the moment that stops being true.
   */
  anyJurisdictionFloorExists: boolean;
}

export interface FloatingUsageEntry {
  localWorkDate: LocalDate;
  timeEntryId: number | null;
}

export interface FloatingUsageInput {
  /** The week's `paid_holiday` entries. Every one of them counts. */
  entries: readonly FloatingUsageEntry[];
  /** The stored rounded trailing weekly average of EL-11. */
  roundedTrailingAverage: number;
  policy: BenefitHolidayPolicy;
}

export interface FloatingUsageRow {
  usedDate: LocalDate;
  hours: number;
}

export interface FloatingSummaryInput {
  used: readonly FloatingUsageRow[];
  entitlement: number;
  /**
   * The stored rounded trailing average of EL-11, or null when no week has
   * been calculated for this member yet.
   *
   * REQUIRED, NOT OPTIONAL, ON PURPOSE. HD-03 decides whether the entitlement
   * can be drawn on at all, and this summary used to be built without it — so
   * `planFloatingUsage` refused to deliver a holiday while the screen beside
   * it advertised twelve. Making the average an input every caller must supply
   * is what stops that pair drifting apart again.
   */
  roundedTrailingAverage: number | null;
  policy: BenefitHolidayPolicy;
  benefitYear?: number;
}

/** The entitlement count and the HD-03/HD-05 knobs, read together. */
export interface FloatingPolicy {
  entitlement: number;
  policy: BenefitHolidayPolicy;
}

export interface MyBalanceInput {
  /** Posted and decided, per benefit code. */
  confirmed: Record<string, number>;
  /** As the ledger stands, including pending negative-balance usage (NB-08). */
  projected: Record<string, number>;
  /** Entered but not posted, as positive hours (MV-03). */
  unposted: Record<string, number>;
  /** Cumulative cap forfeiture (CP-07). */
  forfeited: Record<string, number>;
  /** From the most recent accrual row for each benefit. */
  appliedRates: Record<string, number | null>;
  /** The stored rounded trailing average of EL-17. */
  trailingAverage: number | null;
}

export interface ReadMySummaryOptions {
  /**
   * Skip the ledger read (MV-04) and return an empty array for it.
   *
   * For the Daily Log strip, which shows four balances and no transactions.
   * The ledger is the largest part of this response and the only part that
   * grows without bound — four rows a week per member, forever — and the
   * Daily Log is the most-visited page in the module. Fetching it there to
   * display none of it would make the busiest page pay the biggest cost.
   */
  compact?: boolean;
}

export interface BenefitBalances {
  confirmed: Record<string, number>;
  projected: Record<string, number>;
}

export interface LedgerWriteContext {
  profileId: number;
  /** Resolved once per write rather than joined per row (US-01). */
  categoryIdByCode: Record<BenefitCode, number>;
  weekStartDate: LocalDate;
  weekEndDate: LocalDate;
  sourceTimesheetWeekId: number | null;
  sourceSubmissionVersion: number | null;
  /** chk_blt_actor: one of these two must be present. */
  systemActor?: string;
  actorUserId?: number;
  /** 'YYYY-MM-DD HH:MM:SS' in UTC. */
  postedAtUtc: string;
}

export interface ApprovalRecord {
  ledgerTxnId: number;
  profileId: number;
  categoryId: number;
  weekStartDate: string;
  requestedHours: number;
  projectedBalanceHours: number;
}

export interface BenefitPolicyRowSet {
  version: Row;
  benefits: Row[];
  rates: Row[];
  floors: Row[];
  /** The team member's work jurisdiction (MD-04). Either part may be missing. */
  jurisdiction: { country: string | null; region: string | null };
}

export interface LoadedWeekPolicy {
  policy: BenefitWeekPolicy;
  holidayPolicy: BenefitHolidayPolicy;
  /** HD-04's five per benefit year, held as a policy value per PC-02. */
  floatingEntitlementCount: number;
}

export interface PolicyVersionCandidate {
  id: number;
  effective_from: unknown;
  effective_to: unknown;
}

export interface BuildWeekInputOptions {
  profileId: number;
  weekStartDate: LocalDate;
  weekEndDate: LocalDate;
  policy: BenefitWeekPolicy;
  trailingWindowWeeks: number;
  /** The member's choice at submission when S&S falls short (US-04). */
  substitutionPath: BenefitWeekInput['substitutionPath'];
}

export interface WeeklyAccrualResult {
  /** Ledger rows written. Zero when the week was queued instead. */
  posted: number;
  /**
   * True when the week already had transactions and was queued for the CO-16
   * correction cascade rather than re-posted.
   */
  queuedForCascade: boolean;
  /**
   * True when no policy version covers this week. EQ-02 makes that an
   * exception, not a failure — a historical week before the earliest version
   * must still be submittable.
   */
  noEffectivePolicy: boolean;
  /** Null when nothing was posted. */
  plan: BenefitWeekPlan | null;
  /**
   * Floating holidays recorded against the HD-04 entitlement.
   *
   * Separate from `posted` because holidays have no ledger (HD-01): these are
   * rows in `benefit_floating_usage`, not transactions, and they move no
   * balance.
   */
  floatingRecorded: number;
}

export interface RunWeeklyAccrualOptions {
  profileId: number;
  weekStartDate: LocalDate;
  weekEndDate: LocalDate;
  timesheetWeekId: number;
  submissionVersion: number;
  actorUserId: number;
}

export interface WeekMinutesAggregate {
  weekStartDate: LocalDate;
  workedMinutes: number;
  paidLeaveMinutes: number;
}

export type Row = Record<string, unknown>;
