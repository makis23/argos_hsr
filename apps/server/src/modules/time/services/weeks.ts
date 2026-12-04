// apps/server/src/modules/time/services/weeks.ts
import type { LocalDate } from '@argos/types';

const MS_PER_DAY = 86_400_000;

/**
 * Parse 'YYYY-MM-DD' into a UTC-midnight Date.
 *
 * UTC is used purely as a calendar substrate here — a LocalDate carries no
 * zone, and anchoring to UTC keeps the arithmetic free of DST entirely.
 */
function toUtcDate(localDate: LocalDate): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    throw new Error(`Invalid LocalDate: ${localDate}`);
  }

  const parts = localDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    throw new Error(`Invalid LocalDate: ${localDate}`);
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject out-of-range components (e.g. '2026-02-30') that Date.UTC rolls
  // forward instead of rejecting: the round trip must reproduce the input.
  if (toLocalDate(date) !== localDate) {
    throw new Error(`Invalid LocalDate: ${localDate}`);
  }
  return date;
}

/**
 * SUBSTRATE: UTC-anchored Date (built with `Date.UTC`, read with `getUTC*`).
 * `toISOString()` is correct only because of that anchoring. Do NOT copy this
 * into a mapper for driver output — mysql2 returns DATE at LOCAL midnight, and
 * `services/rowMappers.ts` has the formatter for those; `localToday.ts` has the
 * one for `new Date()`. Mixing them shifts the day by one (commit 2c815e1a).
 */
function toLocalDate(date: Date): LocalDate {
  return date.toISOString().slice(0, 10);
}

/** Monday of the week containing `localWorkDate`. Weeks run Monday–Sunday (TS-01). */
export function weekStartFor(localWorkDate: LocalDate): LocalDate {
  const date = toUtcDate(localWorkDate);
  // getUTCDay: 0 = Sunday. Shift so 0 = Monday.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return toLocalDate(new Date(date.getTime() - daysSinceMonday * MS_PER_DAY));
}

/** Sunday of the week containing `localWorkDate`. */
export function weekEndFor(localWorkDate: LocalDate): LocalDate {
  const monday = toUtcDate(weekStartFor(localWorkDate));
  return toLocalDate(new Date(monday.getTime() + 6 * MS_PER_DAY));
}

/**
 * Every Monday from the week containing `from` through the week containing `to`.
 *
 * This is what the submission dashboard iterates over: `timesheet_week` has no
 * row for an unsubmitted week, so the expected set has to be generated rather
 * than queried (spec §5.1).
 */
export function expectedWeekStarts(from: LocalDate, to: LocalDate): LocalDate[] {
  if (toUtcDate(to).getTime() < toUtcDate(from).getTime()) return [];

  const last = toUtcDate(weekStartFor(to)).getTime();
  const weeks: LocalDate[] = [];

  for (let t = toUtcDate(weekStartFor(from)).getTime(); t <= last; t += 7 * MS_PER_DAY) {
    weeks.push(toLocalDate(new Date(t)));
  }
  return weeks;
}
