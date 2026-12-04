// apps/server/src/modules/benefits/services/substitution.ts
import type { BenefitSickUsageInput, BenefitSickUsagePlan } from '@argos/types';

/**
 * How a week's submitted S&S usage is charged when the balance will not cover
 * it (US-04 to US-07).
 *
 * ONE DIRECTION ONLY. S&S may draw from PTO; MHD and VPTO never substitute
 * from anything (US-07). This function is named for sick leave because there
 * is no other benefit it should ever be called for.
 *
 * The balances are the END-OF-WEEK NET position, after this week's accrual has
 * been calculated (US-04, NB-03). That is the whole reason the choice is
 * offered at submission rather than at data entry: until accrual has run, the
 * shortfall is not knowable, and the same week's accrual may cover part or all
 * of it.
 */
export function planSickLeaveUsage(input: BenefitSickUsageInput): BenefitSickUsagePlan {
  const { requestedHours, sickBalanceHours, ptoBalanceHours, path } = input;

  if (requestedHours < 0) throw new Error('Requested hours cannot be negative');

  // A balance already in deficit offers nothing to spend. Treating a negative
  // balance as available would deepen it silently, and NB-01 requires an
  // approval for that rather than an accident.
  const availableSick = Math.max(0, sickBalanceHours);

  const sickUsageHours = round4(Math.min(requestedHours, availableSick));
  const shortfall = round4(requestedHours - sickUsageHours);

  if (shortfall === 0) {
    return { sickUsageHours, substitutedPtoHours: 0, negativeSickHours: 0 };
  }

  // The approval route in §10: the shortfall stays in the benefit where the
  // leave was taken and becomes a pending negative there.
  if (path === 'go_negative') {
    return { sickUsageHours, substitutedPtoHours: 0, negativeSickHours: shortfall };
  }

  // The default. Substitution avoids an approval request and leaves nobody
  // with a negative balance — where PTO can cover it.
  const availablePto = Math.max(0, ptoBalanceHours);
  const substitutedPtoHours = round4(Math.min(shortfall, availablePto));

  return {
    sickUsageHours,
    substitutedPtoHours,
    // US-06. PTO covers what it can and the remainder goes negative on S&S,
    // never on PTO: the negative belongs in the benefit the leave was taken
    // from, so leave reporting and the balance tell the same story.
    negativeSickHours: round4(shortfall - substitutedPtoHours),
  };
}

/** Round half up to four decimals, matching AC-09's stored precision. */
function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}
