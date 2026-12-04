// apps/server/src/modules/benefits/services/trailingWindow.ts
import type { BenefitTrailingAverage, BenefitWindowWeek } from '@argos/types';

/**
 * The trailing weekly average and the hours band it selects (EL-06 to EL-12).
 *
 * This is the shared derived value of EL-17: computed once per team member per
 * week, stored, and read by every consumer — the accrual engine, holiday
 * entitlement, and the explanation fields in the individual view. Nothing
 * recomputes it, which is what keeps the figure a team member sees and the
 * figure the system decided on the same figure.
 *
 * The caller decides which weeks are in the window. This function averages
 * what it is given, so EL-10's ramp-up is simply a shorter list rather than a
 * special case here.
 */

/** Round half up to two decimals (EL-11). Hours are never negative. */
function roundToCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function trailingAverageFor(
  windowWeeks: readonly BenefitWindowWeek[],
  hoursBandBoundary: number,
): BenefitTrailingAverage {
  const counted = windowWeeks.filter((w) => !w.isUnpaidLeaveOfAbsence);

  if (counted.length === 0) {
    // Returning zero here would put the team member in the lower band and
    // quietly reduce their accrual rate, which is precisely the class of
    // silent default the exception queue exists to prevent (EQ-05).
    throw new Error('Trailing window has no weeks in the denominator');
  }

  // EL-07: worked hours plus paid leave, for tier determination only.
  const numeratorHours = counted.reduce((sum, w) => sum + w.workedHours + w.paidLeaveHours, 0);
  const denominatorWeeks = counted.length;

  const unrounded = numeratorHours / denominatorWeeks;
  const rounded = roundToCents(unrounded);

  return {
    numeratorHours,
    denominatorWeeks,
    unrounded,
    rounded,
    // EL-12: the comparison uses the ROUNDED value, so any margin resolves in
    // the team member's favour.
    hoursBand: rounded >= hoursBandBoundary ? 'at_or_above_boundary' : 'below_boundary',
  };
}
