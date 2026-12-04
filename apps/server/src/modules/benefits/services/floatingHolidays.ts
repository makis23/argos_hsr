// apps/server/src/modules/benefits/services/floatingHolidays.ts
import type {
  BenefitFloatingSummary,
  BenefitHolidayPolicy,
  BenefitPlannedFloatingUsage,
  LocalDate,
  FloatingUsageInput,
  FloatingSummaryInput,
} from '@argos/types';
import { holidayEntitlementFor } from './holidays';

/**
 * Counting paid holidays (HD-03, HD-05, HD-06, HD-08).
 *
 * EVERY PAID HOLIDAY IS A FLOATING ONE. There used to be a classification step
 * here, because nothing distinguishes the two at entry — a company holiday and
 * a floating holiday are both recorded as a `paid_holiday` time entry — so the
 * company calendar was the only thing that could separate them. Getting it
 * wrong in one direction silently spent an entitlement nobody used, and the
 * code carried a shifted-observance rule to avoid exactly that.
 *
 * That whole class of error is gone. The entitlement is one pool of twelve
 * days, which is the old split added up rather than a new number:
 *
 *   5  the original floating days
 *   5  the winter break (its working days: 25, 28, 29, 30 and 31 December)
 *   2  Ides of March and International Labour Day
 *
 * Every one of them is takeable on any date the member chooses. The calendar
 * still exists and still holds those dates, but it is a set of SUGGESTIONS
 * and no longer decides anything — so nothing here reads it.
 *
 * What survives is HD-03 (below the minimum average there is no holiday pay)
 * and HD-05 (the hours delivered come from the policy band, not from what was
 * logged) — which is what makes a part-time day four hours and a full-time day
 * eight, whatever the member happened to enter.
 *
 * Pure, with no import reaching `config/database`.
 */



/** HD-08: the benefit year is the calendar year, and governs floating only. */
export function benefitYearOf(date: LocalDate): number {
  return Number(date.slice(0, 4));
}

export function planFloatingUsage(input: FloatingUsageInput): BenefitPlannedFloatingUsage[] {
  // HD-03 first: below the minimum average there is no holiday pay at all, so
  // nothing is delivered and — the part worth stating — no entitlement is
  // spent. `chk_bfu_hours` refuses a zero-hour row, so planning one here would
  // surface as a database error later instead of a rule now.
  const entitlement = holidayEntitlementFor(input.roundedTrailingAverage, input.policy);
  if (!entitlement.eligible || entitlement.hours <= 0) return [];

  // One row per date. `uq_bfu_profile_date` permits a single floating usage
  // per person per day, and a split morning-and-afternoon entry is one
  // floating holiday, not two.
  const byDate = new Map<string, BenefitPlannedFloatingUsage>();

  for (const entry of input.entries) {
    if (byDate.has(entry.localWorkDate)) continue;

    byDate.set(entry.localWorkDate, {
      usedDate: entry.localWorkDate,
      benefitYear: benefitYearOf(entry.localWorkDate),
      // What the policy delivers, not what was logged. HD-07 exports this
      // figure, and computing it by hand is what HD-05 exists to end.
      hours: entitlement.hours,
      timeEntryId: entry.timeEntryId,
    });
  }

  return [...byDate.values()];
}



export function summariseFloating(input: FloatingSummaryInput): BenefitFloatingSummary {
  const { used, entitlement, roundedTrailingAverage, policy } = input;
  const benefitYear =
    input.benefitYear
    ?? (used[0] === undefined ? new Date().getFullYear() : benefitYearOf(used[0].usedDate));

  const days = used.length;

  // A member with no calculated week has no average to test. Treating that as
  // zero would report a confident "not eligible" derived from nothing, which
  // is the silent default EQ-05 exists to prevent — so it is reported as
  // ineligible WITH a null average, and the surface says why.
  const entitlementToday =
    roundedTrailingAverage === null
      ? { eligible: false, hours: 0 }
      : holidayEntitlementFor(roundedTrailingAverage, policy);

  return {
    benefitYear,
    entitlement,
    used: days,
    // Floored, never negative. HD-01 gives holidays no balance to go negative
    // into, and "5 of 5 used, 1 over" tells a team member more than "-1".
    remaining: Math.max(0, entitlement - days),
    overEntitlement: Math.max(0, days - entitlement),
    hours: used.reduce((total, row) => total + row.hours, 0),
    eligible: entitlementToday.eligible,
    hoursPerDay: entitlementToday.hours,
    trailingAverage: roundedTrailingAverage,
    minAverage: policy.eligibilityMinAverage,
  };
}
