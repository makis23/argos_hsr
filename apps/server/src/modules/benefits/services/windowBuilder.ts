// apps/server/src/modules/benefits/services/windowBuilder.ts
import type { BenefitWindowWeek, LocalDate, WeekMinutesAggregate } from '@argos/types';
import { addDays } from './calendar';

/**
 * Assembling the trailing window from what the database returns (EL-06,
 * EL-08, EL-09, EL-10).
 *
 * THE POINT OF THIS FILE IS THE ZERO-FILL. EL-09 says a week within the window
 * with no submission contributes zero worked hours but stays in the
 * denominator. A query returns rows only for weeks that HAVE entries, so
 * building the window straight from those rows would silently shrink the
 * denominator and inflate the average — moving people into the higher hours
 * band and quietly over-accruing. The window is therefore generated first and
 * the rows folded into it, never the other way round.
 */


/**
 * The window's Mondays, oldest first, ending with and including `weekStart`.
 *
 * `notBefore` expresses EL-10's ramp-up: before a full window of history
 * exists, the denominator is the number of weeks since the first submitted
 * week, which is simply a matter of not generating the weeks before it.
 */
export function weekStartsEndingAt(
  weekStart: LocalDate,
  windowWeeks: number,
  notBefore?: LocalDate,
): LocalDate[] {
  const weeks: LocalDate[] = [];

  for (let back = windowWeeks - 1; back >= 0; back -= 1) {
    const week = addDays(weekStart, -7 * back);
    if (notBefore !== undefined && week < notBefore) continue;
    weeks.push(week);
  }

  return weeks;
}

/** Minutes are the unit of storage (parent ME-04); hours appear only here. */
function toHours(minutes: number): number {
  return minutes / 60;
}

export function buildWindowWeeks(
  weekStarts: readonly LocalDate[],
  aggregates: readonly WeekMinutesAggregate[],
  unpaidLeaveWeeks: ReadonlySet<LocalDate>,
): BenefitWindowWeek[] {
  const byWeek = new Map(aggregates.map((a) => [a.weekStartDate, a]));

  // Driven by the generated weeks, not by the rows — an aggregate for a week
  // outside the window is ignored rather than widening it.
  return weekStarts.map((weekStartDate) => {
    const aggregate = byWeek.get(weekStartDate);

    return {
      weekStartDate,
      workedHours: aggregate === undefined ? 0 : toHours(aggregate.workedMinutes),
      paidLeaveHours: aggregate === undefined ? 0 : toHours(aggregate.paidLeaveMinutes),
      // EL-08: an approved unpaid leave week leaves the denominator entirely.
      isUnpaidLeaveOfAbsence: unpaidLeaveWeeks.has(weekStartDate),
    };
  });
}
