// apps/server/src/modules/clients/portfolio-performance-over-time/services/weekGrid.ts

/**
 * Week maths for the over-time report.
 *
 * Weeks are Monday-start because Google Ads `segments.week` returns the Monday
 * of each week — snapping the grid to Monday means buckets arrive pre-aligned
 * from the API instead of being re-derived here.
 *
 * A week's prior-year counterpart is exactly 364 days (52 weeks) earlier, which
 * keeps weekdays aligned Monday-to-Monday at the cost of 1-2 days of calendar
 * drift.
 */

import type { WeekGridEntry, WeekGrid } from '@argos/types';

export const PRIOR_YEAR_OFFSET_DAYS = 364;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toUtcDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00Z`);
}

function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftDays(dateStr: string, days: number): string {
  return toDateString(new Date(toUtcDate(dateStr).getTime() + days * MS_PER_DAY));
}

/** Monday of the week containing `dateStr`. */
export function snapToMonday(dateStr: string): string {
  const date = toUtcDate(dateStr);
  // getUTCDay: 0 = Sunday, 1 = Monday. Sunday belongs to the week that began 6 days earlier.
  const offset = (date.getUTCDay() + 6) % 7;
  return shiftDays(dateStr, -offset);
}



/**
 * Build the Monday grid covering [startDate, endDate], plus the current and
 * prior query spans.
 *
 * The prior span is truncated by the same offset as the current one, so a
 * partial final week compares against an equally partial week last year and the
 * YoY figure stays honest.
 */
export function buildWeekGrid(startDate: string, endDate: string): WeekGrid {
  const currentStartDate = snapToMonday(startDate);
  const currentEndDate = endDate;

  if (toUtcDate(currentEndDate) < toUtcDate(currentStartDate)) {
    throw new Error('endDate must not be earlier than startDate');
  }

  const weeks: WeekGridEntry[] = [];
  let cursor = currentStartDate;

  while (toUtcDate(cursor) <= toUtcDate(currentEndDate)) {
    const weekEnd = shiftDays(cursor, 6);
    weeks.push({
      weekStart: cursor,
      priorWeekStart: shiftDays(cursor, -PRIOR_YEAR_OFFSET_DAYS),
      isPartial: toUtcDate(weekEnd) > toUtcDate(currentEndDate),
    });
    cursor = shiftDays(cursor, 7);
  }

  return {
    weeks,
    currentStartDate,
    currentEndDate,
    priorStartDate: shiftDays(currentStartDate, -PRIOR_YEAR_OFFSET_DAYS),
    priorEndDate: shiftDays(currentEndDate, -PRIOR_YEAR_OFFSET_DAYS),
  };
}
