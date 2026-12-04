// apps/server/src/modules/benefits/services/calendar.ts
import type { LocalDate, CalendarParts } from '@argos/types';

/**
 * LocalDate primitives for the benefits module.
 *
 * SUBSTRATE: UTC-anchored Date, built with `Date.UTC` and read with `getUTC*`.
 * A LocalDate carries no zone, and anchoring to UTC keeps the arithmetic free
 * of DST entirely — the same convention, and the same reason, as the time
 * module's `weeks.ts`.
 *
 * Do NOT reach for these when mapping driver output: mysql2 returns DATE at
 * LOCAL midnight, and mixing the two substrates shifts the day by one.
 */

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;


/**
 * Parse a LocalDate, refusing anything that is not exactly 'YYYY-MM-DD'.
 *
 * The guard is not decoration. A malformed date would otherwise produce NaN,
 * and NaN compares false against every threshold — so it would slip past a
 * tenure band or an eligibility test and silently award or withhold a rate,
 * which is the precise failure MD-03 and EQ-05 exist to prevent.
 */
export function parseLocalDate(date: LocalDate): CalendarParts {
  const match = LOCAL_DATE.exec(date);
  if (!match) throw new Error(`Invalid LocalDate: ${JSON.stringify(date)}`);

  const [, year, month, day] = match;
  return { year: Number(year), month: Number(month), day: Number(day) };
}

export function formatLocalDate(parts: CalendarParts): LocalDate {
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return `${parts.year}-${month}-${day}`;
}

/** Last day of a 1-based month. Handles February in a leap year. */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 0 for Sunday through 6 for Saturday. */
export function dayOfWeek(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Shift by whole days, crossing month and year boundaries. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const { year, month, day } = parseLocalDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));

  return formatLocalDate({
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  });
}

/**
 * Normalise a value from the driver to a LocalDate.
 *
 * mysql2 returns DATE as a JS Date at LOCAL midnight unless `dateStrings` is
 * set, and the pool does not set it. `toISOString()` on such a Date shifts the
 * day by one west of UTC — a start date of 1 December read back as 30 November
 * would move someone's tenure band a month early — so the local parts are read
 * instead. This is the same reasoning `rowMappers.ts` documents in the time
 * module.
 */
export function driverDateToLocalDate(value: unknown): LocalDate | null {
  if (value === null || value === undefined) return null;

  if (value instanceof Date) {
    return formatLocalDate({
      year: value.getFullYear(),
      month: value.getMonth() + 1,
      day: value.getDate(),
    });
  }

  return String(value);
}
