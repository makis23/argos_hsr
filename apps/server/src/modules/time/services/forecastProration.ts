// apps/server/src/modules/time/services/forecastProration.ts
import type { LocalDate, MonthSpan } from '@argos/types';

/**
 * The two constants the owner's spreadsheet encodes (design D3).
 *
 * `DOLLARS_PER_EXPECTED_HOUR` is the rule of thumb converting a client's
 * invoice into the hours it should consume; `MIN_EXPECTED_HOURS_PER_WEEK` is
 * the floor below which a client is assumed to need a minimum of attention
 * regardless of how small the invoice is. Named rather than inlined because
 * both are business policy, not arithmetic, and will be argued about.
 */
export const DOLLARS_PER_EXPECTED_HOUR = 150;
export const MIN_EXPECTED_HOURS_PER_WEEK = 1.5;


function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * All date arithmetic here is UTC-only.
 *
 * A `LocalDate` is already a local calendar date — the whole module's premise
 * (§13 decision 14) — so it must never be re-interpreted in the Node
 * process's zone. `new Date('2026-07-20')` parses as UTC midnight, but
 * `getMonth()`/`getDate()` would read it back in local time and shift the day
 * for any process west of Greenwich. Every read below is `getUTC*`.
 */
function utcOf(date: LocalDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

const MS_PER_DAY = 86_400_000;

/** Inclusive of both ends: a Monday-to-Sunday week is 7, not 6. */
export function daysInRangeOf(from: LocalDate, to: LocalDate): number {
  return Math.round((utcOf(to).getTime() - utcOf(from).getTime()) / MS_PER_DAY) + 1;
}

/** Day 0 of the next month is the last day of this one, which is how February
 *  gets 28 or 29 without a leap-year branch. */
function daysInMonthOf(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function monthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
}

/**
 * Every calendar month the range touches, with how many of its days are in
 * range and how many it has in total (design D3).
 *
 * A range wholly inside one month yields one span whose `daysInRange` is the
 * range length. A range crossing a boundary yields one span per month, so the
 * caller prorates each month against ITS OWN forecast and day count — the
 * reason this returns a list rather than a single ratio.
 */
export function monthSpans(from: LocalDate, to: LocalDate): MonthSpan[] {
  const start = utcOf(from);
  const end = utcOf(to);
  const spans: MonthSpan[] = [];

  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();

  while (year < end.getUTCFullYear()
    || (year === end.getUTCFullYear() && month <= end.getUTCMonth())) {
    const daysInMonth = daysInMonthOf(year, month);
    const monthStart = new Date(Date.UTC(year, month, 1));
    const monthEnd = new Date(Date.UTC(year, month, daysInMonth));

    const overlapStart = monthStart > start ? monthStart : start;
    const overlapEnd = monthEnd < end ? monthEnd : end;
    const daysInRange =
      Math.round((overlapEnd.getTime() - overlapStart.getTime()) / MS_PER_DAY) + 1;

    spans.push({ month: monthKey(year, month), daysInRange, daysInMonth });

    month += 1;
    if (month > 11) { month = 0; year += 1; }
  }

  return spans;
}

/**
 * The range's share of each month's forecast, summed (design D3).
 *
 * Returns NULL — never 0 — when no month in range has a forecast at all. The
 * module's convention throughout: 0 is a real amount, and a reader cannot
 * otherwise tell "forecast to bill nothing" from "we do not know the
 * forecast". A month whose amount IS 0 therefore contributes a real 0 and
 * makes the result non-null.
 */
export function prorateForecast(
  spans: MonthSpan[],
  amountByMonth: Record<string, number>,
): number | null {
  let total = 0;
  let sawAny = false;

  for (const span of spans) {
    const amount = amountByMonth[span.month];
    if (amount === undefined) continue;
    sawAny = true;
    total += amount * (span.daysInRange / span.daysInMonth);
  }

  return sawAny ? round2(total) : null;
}

/**
 * Expected hours for the range, floored (design D3).
 *
 * The floor SCALES with range length — 1.5 hours per week, not 1.5 per
 * report — so a four-week range floors at 6.0. Without the scaling, widening
 * the range would make a small client's expectation shrink relative to the
 * hours it is compared against.
 *
 * Null forecast means null expectation, propagated rather than defaulted: the
 * floor exists to say "even a tiny invoice deserves some attention", which is
 * meaningless when there is no invoice to reason about.
 */
export function expectedHoursFor(
  forecastInvoice: number | null,
  daysInRange: number,
): number | null {
  if (forecastInvoice === null) return null;
  const fromInvoice = forecastInvoice / DOLLARS_PER_EXPECTED_HOUR;
  const floor = MIN_EXPECTED_HOURS_PER_WEEK * (daysInRange / 7);
  return round2(Math.max(fromInvoice, floor));
}
