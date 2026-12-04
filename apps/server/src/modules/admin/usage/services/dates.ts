// apps/server/src/modules/admin/usage/services/dates.ts
//
// Day boundaries for the usage tracker. Every screen reports days in one
// company timezone, decided on the spec's open question #2: a single zone keeps
// the Overview totals comparable and avoids depending on the Time module's
// per-person profiles, which not every Argos user has.
//
// Pure. No database, no clock reads except where a caller passes one in.

import { USAGE_COMPANY_TIMEZONE } from '@argos/types';

/** `YYYY-MM-DD`. */
export type LocalDate = string;

const PART_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: USAGE_COMPANY_TIMEZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockIn(instant: Date): WallClock {
  const parts = PART_FORMATTER.formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type);
    if (!found) throw new Error(`Intl did not return a ${type} part`);
    return Number(found.value);
  };
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  };
}

/**
 * How far the company zone is ahead of UTC at this instant, in milliseconds.
 * Derived by formatting rather than by a table, so DST is handled by the
 * runtime's own zone data.
 */
function zoneOffsetMs(instant: Date): number {
  const w = wallClockIn(instant);
  const asIfUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // Intl drops sub-second precision, so compare against a whole second.
  return asIfUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** The company-timezone calendar date that an instant falls on. */
export function companyDate(instant: Date): LocalDate {
  const w = wallClockIn(instant);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/**
 * The UTC instant of a wall-clock time in the company zone.
 *
 * Applied twice: the first offset is read at the guessed instant, which is
 * wrong by up to an hour when the guess lands on the far side of a DST change,
 * and the second reading corrects it.
 */
export function companyWallTimeToUtc(
  date: LocalDate,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  const guessUtcMs = Date.UTC(y, m - 1, d, hour, minute, second);
  const firstPass = guessUtcMs - zoneOffsetMs(new Date(guessUtcMs));
  const secondPass = guessUtcMs - zoneOffsetMs(new Date(firstPass));
  return new Date(secondPass);
}

/**
 * Half-open UTC bounds `[start, end)` covering an inclusive range of company
 * days. Half-open so an interval starting at 23:59:59.999 on the last day is
 * included without the end bound having to name a fictional last millisecond.
 */
export function companyDayRangeToUtc(
  startDate: LocalDate,
  endDate: LocalDate,
): { start: Date; end: Date } {
  return {
    start: companyWallTimeToUtc(startDate),
    end: companyWallTimeToUtc(addDays(endDate, 1)),
  };
}

/** Shift a `YYYY-MM-DD` by whole days, staying on calendar dates. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

/** Every date from `startDate` to `endDate`, inclusive. */
export function eachDay(startDate: LocalDate, endDate: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  let cursor = startDate;
  // Guard against a reversed range rather than looping forever.
  for (let i = 0; cursor <= endDate && i < 1000; i += 1) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

/**
 * Parse a MySQL `DATETIME` that was selected as a string and holds UTC.
 *
 * `argosPool` sets no `timezone` option, so letting mysql2 build the Date would
 * read the column in the Node process's local zone. Every usage query therefore
 * selects datetimes with `CAST(col AS CHAR)` and parses them here.
 */
export function parseUtcDateTime(value: string): Date {
  return new Date(`${value.replace(' ', 'T')}Z`);
}

/** Format a Date as a MySQL `DATETIME` literal in UTC, for writes. */
export function toUtcDateTimeLiteral(instant: Date): string {
  return instant.toISOString().slice(0, 19).replace('T', ' ');
}
