// apps/server/src/modules/benefits/services/floatingHolidays.test.ts
import { describe, it, expect } from 'vitest';
import type { BenefitHolidayPolicy } from '@argos/types';
import { benefitYearOf, planFloatingUsage, summariseFloating } from './floatingHolidays';

/**
 * Counting paid holidays (HD-03, HD-05, HD-06, HD-08).
 *
 * EVERY PAID HOLIDAY IS A FLOATING ONE. There used to be a classification
 * step here: an entry on a company holiday date was a company holiday, an
 * entry anywhere else was floating. It is gone. The entitlement is a single
 * pool of twelve days — the old split added up: 5 original floating, 5 for
 * the winter break's working days, and 2 for Ides of March and International
 * Labour Day. Every one of them can be taken on any date, so the calendar
 * holds suggestions and decides nothing.
 *
 * That removes the failure the old tests guarded: nothing can now be
 * misclassified, because there is only one class.
 */

const POLICY: BenefitHolidayPolicy = {
  eligibilityMinAverage: 20,
  hoursBandBoundary: 30,
  hoursAtOrAboveBoundary: 8,
  hoursBelowBoundary: 4,
};

function entry(localWorkDate: string, timeEntryId = 1) {
  return { localWorkDate, timeEntryId };
}

describe('benefitYearOf', () => {
  // HD-08: the benefit year is the calendar year, and governs floating
  // entitlement only.
  it('is the calendar year of the date used', () => {
    expect(benefitYearOf('2026-05-01')).toBe(2026);
  });

  it('rolls over at 1 January, not at a hire anniversary', () => {
    expect(benefitYearOf('2026-12-31')).toBe(2026);
    expect(benefitYearOf('2027-01-01')).toBe(2027);
  });
});

describe('planFloatingUsage — classification', () => {
  it('records a paid holiday on an ordinary date as floating', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12')],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned).toHaveLength(1);
    expect(planned[0]?.usedDate).toBe('2026-06-12');
  });

  it('consumes an entitlement on a formerly-scheduled holiday date', () => {
    // International Labour Day. Under the old model the calendar exempted
    // this date; now it is one of the twelve like any other, which is the
    // whole point of the change — a suggested date that somebody actually
    // took is a day taken.
    const planned = planFloatingUsage({
      entries: [entry('2026-05-01')],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned).toHaveLength(1);
    expect(planned[0]?.usedDate).toBe('2026-05-01');
  });

  it('counts a winter-break day like any other', () => {
    // Five of the twelve are nominally the winter break, so those days spend
    // the entitlement they were always meant to spend.
    const planned = planFloatingUsage({
      entries: [entry('2026-12-28')],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned).toHaveLength(1);
    expect(planned[0]?.benefitYear).toBe(2026);
  });

  it('keeps the time entry it came from, so the row can be traced back', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12', 4242)],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned[0]?.timeEntryId).toBe(4242);
  });

  it('stamps the benefit year of the date used', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12')],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned[0]?.benefitYear).toBe(2026);
  });

  /**
   * `uq_bfu_profile_date` permits one floating usage per person per date. Two
   * paid-holiday entries on one day — a split morning and afternoon, say — are
   * one floating holiday, and planning two rows would fail the insert.
   */
  it('collapses two entries on the same date into one floating holiday', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12', 1), entry('2026-06-12', 2)],
      roundedTrailingAverage: 35,
      policy: POLICY,
    });

    expect(planned).toHaveLength(1);
  });
});

describe('planFloatingUsage — hours', () => {
  /**
   * HD-05, and AS-40, AS-41 and AS-53. The hours are what the policy DELIVERS
   * for a floating holiday, read from the trailing average — not the hours the
   * person happened to log. That is the hand calculation this replaces.
   */
  it('delivers 8 hours at a trailing average of 30.00 or above', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12')],
      roundedTrailingAverage: 31,
      policy: POLICY,
    });

    expect(planned[0]?.hours).toBe(8);
  });

  it('delivers 4 hours from 20.00 to below 30.00', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12')],
      roundedTrailingAverage: 24,
      policy: POLICY,
    });

    expect(planned[0]?.hours).toBe(4);
  });

  it('delivers 4 hours at 29.99, since the 8-hour tier requires 30.00', () => {
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12')],
      roundedTrailingAverage: 29.99,
      policy: POLICY,
    });

    expect(planned[0]?.hours).toBe(4);
  });

  /**
   * HD-03: below the minimum average there is no holiday pay at all, so
   * nothing is delivered and no entitlement is spent. `chk_bfu_hours` refuses
   * a zero-hour row anyway, which makes planning one a database error.
   */
  it('records nothing at all below the eligibility minimum', () => {
    expect(
      planFloatingUsage({
        entries: [entry('2026-06-12')],
        roundedTrailingAverage: 18,
        policy: POLICY,
      }),
    ).toEqual([]);
  });

  it('does not spend an entitlement on an ineligible week', () => {
    // Same as above stated as the consequence: someone below the minimum this
    // week has not used one of their twelve.
    const planned = planFloatingUsage({
      entries: [entry('2026-06-12'), entry('2026-06-19')],
      roundedTrailingAverage: 19.99,
      policy: POLICY,
    });

    expect(planned).toHaveLength(0);
  });
});

describe('summariseFloating', () => {
  const used = (usedDate: string, hours = 8) => ({ usedDate, hours });

  /** An average comfortably over the 20.00 minimum, where eligibility is not the subject. */
  const ELIGIBLE = 35;

  const summarise = (
    rows: ReturnType<typeof used>[],
    entitlement: number,
    roundedTrailingAverage: number | null = ELIGIBLE,
  ) => summariseFloating({ used: rows, entitlement, roundedTrailingAverage, policy: POLICY });

  it('counts days used against the entitlement', () => {
    const summary = summarise([used('2026-05-04'), used('2026-06-12')], 5);

    expect(summary.used).toBe(2);
    expect(summary.entitlement).toBe(5);
    expect(summary.remaining).toBe(3);
  });

  it('reports a full entitlement as none remaining', () => {
    const summary = summarise(
      ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-06', '2026-05-05'].map((d) => used(d)),
      5,
    );

    expect(summary.remaining).toBe(0);
    expect(summary.overEntitlement).toBe(0);
  });

  /**
   * HD-03 ON THE SURFACE, NOT ONLY IN THE ENGINE.
   *
   * `planFloatingUsage` has always refused to deliver a holiday below the
   * minimum average, but the summary reported the raw policy count regardless
   * — so seven active members were shown "12 of 12 left" against an
   * entitlement none of them could currently spend. Kayley King raised it
   * herself, at an average of 16.93 against a 20.00 minimum.
   *
   * The entitlement and the remaining count stay as they are: HD-03 is
   * explicit that nothing is SPENT below the minimum, so the pool is intact
   * and the member may qualify later in the year. What was missing is the
   * eligibility flag saying the pool cannot be drawn on today.
   */
  it('reports ineligibility below the minimum average, without spending the pool', () => {
    const summary = summarise([], 12, 16.93);

    expect(summary.eligible).toBe(false);
    expect(summary.hoursPerDay).toBe(0);
    // The days are not forfeited — they simply deliver nothing right now.
    expect(summary.entitlement).toBe(12);
    expect(summary.remaining).toBe(12);
    expect(summary.trailingAverage).toBe(16.93);
    expect(summary.minAverage).toBe(20);
  });

  it('is eligible exactly at the minimum, not only above it', () => {
    // EL-12's principle: the comparison uses the rounded value and any margin
    // resolves in the member's favour, so 20.00 against a 20.00 minimum is in.
    expect(summarise([], 12, 20).eligible).toBe(true);
  });

  it('delivers the part-time day below the accrual boundary and the full day at or above', () => {
    expect(summarise([], 12, 25).hoursPerDay).toBe(4);
    expect(summarise([], 12, 30).hoursPerDay).toBe(8);
  });

  /**
   * A member with no calculated week has no average to test, and inventing a
   * zero would report a confident "not eligible" derived from nothing — the
   * silent default EQ-05 exists to prevent.
   */
  it('is not eligible when no week has been calculated, and says the average is unknown', () => {
    const summary = summarise([], 12, null);

    expect(summary.eligible).toBe(false);
    expect(summary.trailingAverage).toBeNull();
  });

  /**
   * The spec does not say what happens past five, and HD-01 gives holidays no
   * balance to go negative into. So this reports rather than blocks: remaining
   * floors at zero and the excess is counted separately, which keeps the
   * number a team member sees honest and gives an admin something to act on.
   */
  it('never reports negative remaining, and counts the excess separately', () => {
    const summary = summarise(
      ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-06', '2026-05-05', '2026-06-05']
        .map((d) => used(d)),
      5,
    );

    expect(summary.remaining).toBe(0);
    expect(summary.overEntitlement).toBe(1);
    expect(summary.used).toBe(6);
  });

  it('totals the hours delivered, which vary with the average at the time', () => {
    // Someone whose average crossed the boundary mid-year has floating
    // holidays worth different amounts, and the total is what was delivered.
    const summary = summarise([used('2026-05-04', 4), used('2026-06-12', 8)], 5);

    expect(summary.hours).toBe(12);
  });

  it('reports an unused entitlement without inventing usage', () => {
    expect(summarise([], 5)).toMatchObject({
      used: 0,
      remaining: 5,
      overEntitlement: 0,
      hours: 0,
    });
  });
});
