// apps/server/src/modules/time/services/timer.ts
import type { IanaTimezone, LocalDate, TimerSegment } from '@argos/types';

const MS_PER_MINUTE = 60_000;

/**
 * A corrupt end timestamp must not turn into an unbounded minute walk.
 *
 * Exported because the timer-stop path must detect an over-long span BEFORE
 * calling `splitTimerSpan` — see `decideTimerStop` in `entryRules.ts`. The
 * alternative, catching the throw below and classifying it by matching its
 * message text, is exactly the fragility `writeErrors.ts` exists to avoid.
 */
export const MAX_TIMER_MINUTES = 31 * 24 * 60;

const formatterCache = new Map<IanaTimezone, Intl.DateTimeFormat>();

function formatterFor(timezone: IanaTimezone): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    // 'en-CA' formats as YYYY-MM-DD, which is exactly the LocalDate shape.
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timezone, formatter);
  }
  return formatter;
}

/** The local calendar date an instant falls on, in the given timezone. */
export function localDateIn(instant: Date, timezone: IanaTimezone): LocalDate {
  return formatterFor(timezone).format(instant);
}

/**
 * Split a timer span into one segment per local date (TM-06).
 *
 * Walks the span a minute at a time and attributes each minute to the local
 * date it begins in. This is deliberately the simple implementation rather
 * than computing zone-offset boundaries: it is obviously correct across DST
 * transitions in both directions, and even a timer left running for a month
 * is only ~43,000 iterations.
 */
export function splitTimerSpan(
  startUtc: Date,
  endUtc: Date,
  timezone: IanaTimezone,
): TimerSegment[] {
  const startMs = startUtc.getTime();
  const endMs = endUtc.getTime();

  if (endMs < startMs) {
    throw new Error('Timer end precedes start');
  }
  if (endMs === startMs) return [];

  // Round up, so a span shorter than a minute still records a minute of work
  // rather than vanishing.
  const totalMinutes = Math.max(1, Math.round((endMs - startMs) / MS_PER_MINUTE));

  if (totalMinutes > MAX_TIMER_MINUTES) {
    throw new Error(`Timer span exceeds ${MAX_TIMER_MINUTES} minutes`);
  }

  const minutesByDate = new Map<LocalDate, number>();
  for (let minute = 0; minute < totalMinutes; minute += 1) {
    const localDate = localDateIn(new Date(startMs + minute * MS_PER_MINUTE), timezone);
    minutesByDate.set(localDate, (minutesByDate.get(localDate) ?? 0) + 1);
  }

  return [...minutesByDate.entries()]
    .map(([localDate, minutes]) => ({ localDate, minutes }))
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
}
