// apps/server/src/modules/benefits/services/eligibility.ts
import type { BenefitEligibility, BenefitEligibilityInput } from '@argos/types';

/**
 * Whether a benefit type accrues for a team member in a given week (EL-01 to
 * EL-05).
 *
 * EL-01 is the v0.3 resolution of MSCO Finding 8. PTO, VPTO and MHD require
 * BOTH 500 cumulative actual worked hours AND three completed months of
 * tenure; the later of the two governs, and meeting one without the other
 * begins nothing. The old reading — a 500-hour test against rate tables that
 * started at three months — is what left the question open for a year.
 *
 * EL-05 needs no state here: cumulative worked hours are lifetime and tenure
 * runs from the original start date (MD-02), so once met, eligibility stays
 * met on its own, including across separation and rehire (CO-13).
 *
 * Exclusions (MD-10, MD-11) are a separate gate and deliberately not checked
 * here — an exclusion is a record about a person, not a property of the
 * eligibility arithmetic.
 */
export function eligibilityFor(input: BenefitEligibilityInput): BenefitEligibility {
  // EL-03. S&S is exempt from both conditions and accrues from the first
  // submitted week.
  //
  // The exemption also survives a missing original start date. S&S rates are
  // flat across tenure so a rate can be selected without one, and Washington
  // accrual begins on day one — blocking it would delay something the statute
  // does not permit delaying. EQ-06's table currently reads as though a
  // missing start date blocks every accrued benefit type; the governing
  // principle resolves that ambiguity in the team member's favour.
  if (input.isExemptFromEligibility) {
    return { accrues: true, blockers: [] };
  }

  const blockers: BenefitEligibility['blockers'] = [];

  // EL-02 is upstream of this function: cumulativeWorkedHours counts actual
  // worked hours only, so paid leave never advances the threshold.
  if (input.cumulativeWorkedHours < input.workedHoursThreshold) {
    blockers.push('worked_hours');
  }

  // MD-03. Never infer a date and never default a person into a tenure tier —
  // blank joining dates are what produced 1,519 months of tenure and top-tier
  // rates in the legacy workbook (Finding 5).
  if (input.tenureMonths === null) {
    blockers.push('missing_start_date');
  } else if (input.tenureMonths < input.tenureMonthsThreshold) {
    blockers.push('tenure');
  }

  return blockers.length === 0 ? { accrues: true, blockers: [] } : { accrues: false, blockers };
}
