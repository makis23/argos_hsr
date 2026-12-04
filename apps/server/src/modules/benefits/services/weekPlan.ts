// apps/server/src/modules/benefits/services/weekPlan.ts
import type {
  BenefitCode,
  BenefitEligibility,
  BenefitEligibilityBlocker,
  BenefitPlannedTransaction,
  BenefitWeekInput,
  BenefitWeekPlan,
} from '@argos/types';
import { creditWithHeadroom, grossAccrualHours } from './accrual';
import { eligibilityFor } from './eligibility';
import { applyJurisdictionFloor, selectStandardRate } from './rates';
import { planSickLeaveUsage } from './substitution';
import { completedMonths } from './tenure';
import { trailingAverageFor } from './trailingWindow';

/**
 * The whole weekly sequence for one team member (AC-10).
 *
 * Pure: it takes a week's inputs and returns the transactions to write, so the
 * ordering rules can be proved without a database. The engine's job is to
 * assemble the input, persist what comes back inside the same transaction as
 * the week-status write, and raise the exceptions this reports.
 *
 * Order matters in three places, and each is a requirement rather than a
 * preference:
 *
 *  1. The derived tier is computed ONCE for the week (EL-17) and every benefit
 *     type reads it. Recomputing per benefit is how the figure a team member
 *     sees drifts from the figure the system decided on.
 *  2. Accrual is credited AFTER usage and adjustments have posted (AC-03,
 *     AC-04), so a day taken off in the week it was earned makes room instead
 *     of being penalised.
 *  3. S&S resolves BEFORE PTO, because an S&S shortfall becomes PTO usage
 *     (US-04, US-06) and that usage has to be in place before PTO's own
 *     headroom is computed.
 *
 * Exclusions (MD-10, MD-11) are not checked here: an exclusion is a record
 * about a person rather than part of the weekly arithmetic, and MD-11 stops
 * the leave being entered in the first place.
 */

/** Benefit order is fixed so that a replay and a report always agree. */
const CODES: readonly BenefitCode[] = ['pto', 'vpto', 'mhd', 'safe_sick'];

function round4(value: number): number {
  const scaled = value * 10000;
  return (Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON)) / 10000;
}

interface AccrualDraft {
  gross: number;
  standardRate: number;
  appliedRate: number;
  floorReason: string | null;
}

export function planWeek(input: BenefitWeekInput): BenefitWeekPlan {
  const { policy, state } = input;

  // 1. The shared derived value (EL-17). One trailing average, one tenure.
  const average = trailingAverageFor(input.windowWeeks, policy.hoursBandBoundary);
  const tenureMonths =
    input.originalStartDate === null
      ? null
      : completedMonths(input.originalStartDate, input.weekEndDate);

  // 2. Eligibility per benefit type (EL-01 to EL-03).
  const eligibility = {} as Record<BenefitCode, BenefitEligibility>;
  for (const code of CODES) {
    eligibility[code] = eligibilityFor({
      cumulativeWorkedHours: input.cumulativeWorkedHours,
      tenureMonths,
      isExemptFromEligibility: policy.benefits[code].isExemptFromEligibility,
      workedHoursThreshold: policy.workedHoursThreshold,
      tenureMonthsThreshold: policy.tenureMonthsThreshold,
    });
  }

  // 3. Gross accrual and the rate behind it, per accruing benefit type
  //    (AC-05, EL-12, EL-14, PC-09). Computed before anything is emitted
  //    because the S&S shortfall in step 4 needs the S&S figure.
  const drafts = {} as Record<BenefitCode, AccrualDraft | null>;
  for (const code of CODES) {
    if (!eligibility[code].accrues || input.workedMinutes === 0) {
      drafts[code] = null;
      continue;
    }

    // An exempt benefit can accrue with no start date, so tenure may be null
    // here. Its rates are flat across tenure, so month zero resolves them.
    const standard = selectStandardRate(
      policy.benefits[code].rates,
      average.hoursBand,
      tenureMonths ?? 0,
    );
    const applied = applyJurisdictionFloor(standard, policy.benefits[code].floor);

    drafts[code] = {
      gross: grossAccrualHours(input.workedMinutes, applied.appliedRate),
      standardRate: applied.standardRate,
      appliedRate: applied.appliedRate,
      floorReason: applied.floorReason,
    };
  }

  // 4. Resolve the S&S shortfall (US-04). Measured on the end-of-week net
  //    position AFTER that week's accrual, which is the first point at which
  //    the shortfall is knowable.
  //
  //    This reads the S&S accrual as fully credited. That is exact while S&S
  //    has No Cap, which §4.1 sets. If a ceiling were ever put on S&S the
  //    measurement would become circular — headroom depends on usage, usage
  //    depends on headroom — and the policy would need to say which wins.
  const sick = state.safe_sick;
  const sickAvailable =
    sick.openingBalanceHours +
    sick.systemAdjustmentHours +
    sick.manualAdjustmentHours +
    (drafts.safe_sick?.gross ?? 0);

  const sickPlan = planSickLeaveUsage({
    requestedHours: sick.requestedUsageHours,
    sickBalanceHours: sickAvailable,
    ptoBalanceHours:
      state.pto.openingBalanceHours +
      state.pto.systemAdjustmentHours +
      state.pto.manualAdjustmentHours,
    path: input.substitutionPath,
  });

  // 5. Emit in AC-03 order, numbering each benefit's transactions from one.
  const transactions: BenefitPlannedTransaction[] = [];
  const endingBalances = {} as Record<BenefitCode, number>;
  const projectedEndingBalances = {} as Record<BenefitCode, number>;
  const approvalsRequired: BenefitWeekPlan['approvalsRequired'] = [];

  for (const code of CODES) {
    const s = state[code];
    const emitted: BenefitPlannedTransaction[] = [];
    let sequence = 0;
    const next = () => (sequence += 1);

    const usageHours = code === 'safe_sick' ? sickPlan.sickUsageHours : s.requestedUsageHours;

    if (usageHours > 0) {
      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'usage',
        hours: round4(-usageHours),
      });
    }

    // The pending portion of an S&S request is its own transaction, because
    // the covered portion is confirmed and only the shortfall needs approval
    // (US-06, NB-04).
    if (code === 'safe_sick' && sickPlan.negativeSickHours > 0) {
      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'usage',
        hours: round4(-sickPlan.negativeSickHours),
        requiresApproval: true,
      });
    }

    // PTO covering an S&S shortfall. US-05 keeps leave reporting showing S&S
    // while the balance moves in the PTO ledger, which the link records.
    if (code === 'pto' && sickPlan.substitutedPtoHours > 0) {
      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'substituted_usage',
        hours: round4(-sickPlan.substitutedPtoHours),
        substitutedForBenefitCode: 'safe_sick',
      });
    }

    if (s.systemAdjustmentHours !== 0) {
      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'system_adjustment',
        hours: round4(s.systemAdjustmentHours),
      });
    }

    if (s.manualAdjustmentHours !== 0) {
      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'manual_adjustment',
        hours: round4(s.manualAdjustmentHours),
      });
    }

    // 6. Accrual last, with headroom measured against the balance as it now
    //    stands (AC-04).
    const draft = drafts[code];
    if (draft !== null && draft.gross > 0) {
      const balanceBeforeAccrual = round4(
        emitted.reduce((sum, t) => sum + t.hours, s.openingBalanceHours),
      );
      const credit = creditWithHeadroom({
        gross: draft.gross,
        balanceHours: balanceBeforeAccrual,
        maxBalanceHours: policy.benefits[code].maxBalanceHours,
      });

      emitted.push({
        benefitCode: code,
        intraWeekSequence: next(),
        txnType: 'accrual',
        hours: credit.netCreditedHours,
        grossAccrualHours: draft.gross,
        netCreditedHours: credit.netCreditedHours,
        capForfeitedHours: credit.capForfeitedHours,
        hitMaxBalance: credit.hitMaxBalance,
        policyVersionId: policy.policyVersionId,
        standardRate: draft.standardRate,
        appliedRate: draft.appliedRate,
        floorReason: draft.floorReason,
        hoursBand: average.hoursBand,
        tenureMonths,
      });
    }

    // 7. NB-03: the negative trigger is evaluated on the end-of-week net
    //    position, after the full sequence. Testing mid-sequence would raise
    //    approvals for negatives the same week's accrual cured (AS-17).
    const projected = round4(emitted.reduce((sum, t) => sum + t.hours, s.openingBalanceHours));

    // The allowance is the policy's headroom below zero, held as a positive
    // magnitude (PC-02) and negated here — this is the one place that knows
    // the sign. Zero is the original rule, which is what every benefit
    // carries unless a policy version says otherwise.
    //
    // `<` rather than `<=`, so a position exactly ON the allowance is within
    // it. An allowance of eight hours that refused a balance of -8 would be an
    // allowance of eight hours minus one cent, and nobody reading the policy
    // would expect that.
    const floorHours = -policy.benefits[code].negativeAllowanceHours;

    if (projected < floorHours) {
      // Already split for S&S. For every other benefit type NB-04 makes the
      // whole usage transaction pending.
      if (code !== 'safe_sick') {
        for (const t of emitted) {
          if (t.txnType === 'usage') t.requiresApproval = true;
        }
      }
      approvalsRequired.push({ benefitCode: code, hours: round4(-projected) });
    }

    const confirmed = round4(
      emitted.reduce((sum, t) => (t.requiresApproval ? sum : sum + t.hours), s.openingBalanceHours),
    );

    endingBalances[code] = confirmed;
    projectedEndingBalances[code] = projected;
    transactions.push(...emitted);
  }

  // Data faults only. "Not eligible yet" is the normal state of a new starter
  // and belongs in nobody's queue.
  const blockingExceptions = [
    ...new Set(
      CODES.flatMap((code) => eligibility[code].blockers).filter(
        (blocker): blocker is BenefitEligibilityBlocker => blocker === 'missing_start_date',
      ),
    ),
  ];

  return {
    tier: { ...average, tenureMonths },
    eligibility,
    transactions,
    endingBalances,
    projectedEndingBalances,
    approvalsRequired,
    blockingExceptions,
  };
}
