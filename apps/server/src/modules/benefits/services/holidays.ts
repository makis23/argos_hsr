// apps/server/src/modules/benefits/services/holidays.ts
import type { BenefitHolidayEntitlement, BenefitHolidayPolicy, LocalDate } from '@argos/types';
import { addDays, dayOfWeek } from './calendar';

/**
 * Paid-holiday eligibility and floating-holiday hours (HD-02, HD-03, HD-05).
 *
 * Holidays are not accrual-based and have no ledger or balance (HD-01). They
 * are in scope only because the entitlement needs the shared trailing weekly
 * average, and because the calculation is currently done by hand.
 */

const SATURDAY = 6;
const SUNDAY = 0;

/**
 * The entitlement for one holiday, from the stored ROUNDED trailing weekly
 * average of EL-11.
 *
 * Read from the rounded average rather than from the two accrual hours bands
 * on purpose: the 20-hour tier is not one of those bands, so deriving the
 * tiers from `hoursBand` would have needed a boundary the shared derived value
 * does not carry. The full-day tier reuses the accrual boundary, so there is
 * one 30.00 in the system rather than two.
 *
 * The 500-hour worked-hours threshold does not apply to holidays: a
 * weekly-average test already establishes participation, and the threshold
 * meant somebody averaging 35 hours a week waited roughly fourteen weeks to be
 * paid for a company holiday falling in week three (HD-03).
 */
export function holidayEntitlementFor(
  roundedTrailingAverage: number,
  policy: BenefitHolidayPolicy,
): BenefitHolidayEntitlement {
  if (roundedTrailingAverage < policy.eligibilityMinAverage) {
    return { eligible: false, hours: 0 };
  }

  return {
    eligible: true,
    hours:
      roundedTrailingAverage >= policy.hoursBandBoundary
        ? policy.hoursAtOrAboveBoundary
        : policy.hoursBelowBoundary,
  };
}

/**
 * The weekend observance rule (HD-02): a Saturday holiday is observed on the
 * preceding Friday, a Sunday holiday on the following Monday.
 *
 * The result is stored on the calendar row rather than recomputed at read
 * time, so a one-off company decision to observe a holiday on some other day
 * needs no code change. This function produces the default.
 *
 * SINGLE-DAY HOLIDAYS ONLY. Do not run this over the days of a contiguous
 * multi-day break. The shift exists so a holiday is not LOST to a weekend, and
 * a break that already spans its own weekend loses nothing — applying it there
 * moves days onto days that are themselves already holidays, and can invent
 * one that does not exist. Winter Break 2027 opens on Saturday 25 December, so
 * a per-day shift would observe it on Friday the 24th and grant a ninth day of
 * a break the policy defines as eight.
 *
 * The seeded calendar already stores the right `observed_date` for every day
 * of Winter Break. An admin screen that defaults `observed_date` from this
 * function must therefore skip multi-day holidays, not re-derive them.
 */
export function observedDateFor(holidayDate: LocalDate): LocalDate {
  const weekday = dayOfWeek(holidayDate);

  if (weekday === SATURDAY) return addDays(holidayDate, -1);
  if (weekday === SUNDAY) return addDays(holidayDate, 1);

  return holidayDate;
}
