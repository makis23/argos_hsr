// apps/server/src/modules/time/services/calendarRules.ts
import { timingSafeEqual } from 'node:crypto';
import type { IanaTimezone, LocalDate, RawCalendarEvent, CalendarDraft } from '@argos/types';
import { localDateIn } from './timer';

/**
 * The pure half of the calendar import: which events are importable, how long
 * they are, and which local day they belong to.
 *
 * Kept free of network, database and `config/env` deliberately. `env.ts` calls
 * `process.exit(1)` at import time, so anything a test touches must not reach
 * it, and `vi.mock` is banned project-wide — which together mean the only
 * testable design is one where the rules do not know Google exists. This file
 * takes already-fetched objects and returns plain data.
 */



/** TE-09 caps one entry at 24 hours. A longer event could never become a valid
 *  entry, so offering it would only produce a save the server rejects. */
export const MAX_EVENT_MINUTES = 24 * 60;

/**
 * Constant-time comparison for the OAuth `state` nonce (design I2).
 *
 * Length is compared first and short-circuits, which leaks only the length —
 * `timingSafeEqual` throws on a length mismatch, so there is no way to avoid
 * that and nothing sensitive in it.
 */
export function statesMatch(expected: string | undefined, actual: string | undefined): boolean {
  if (expected === undefined || actual === undefined) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** True when this user declined. Another attendee declining is irrelevant, and
 *  tentative or unanswered still shows (design D2). */
function declinedBySelf(event: RawCalendarEvent): boolean {
  return (event.attendees ?? []).some(
    (attendee) => attendee?.self === true && attendee.responseStatus === 'declined',
  );
}

/**
 * The importable events for one local day.
 *
 * THE LOCAL DAY IS DECIDED BY `localDateIn`, not by arithmetic here. The caller
 * fetches a UTC window deliberately WIDER than the target day — a day either
 * side — and this function keeps the events whose start instant falls on
 * `localDate` in `timezone`. That reuses the module's existing, tested forward
 * conversion instead of adding an inverse (local date + zone -> UTC window),
 * which is the part that goes wrong across DST and is exactly the sixth date
 * substrate this module does not need. Over-fetching two days of events costs
 * nothing measurable.
 *
 * A Google `dateTime` is an RFC 3339 instant — a real UTC instant — so `new
 * Date(...)` on it is correct here, unlike on a bare `YYYY-MM-DD` local date.
 */
export function toDrafts(
  events: RawCalendarEvent[],
  timezone: IanaTimezone,
  localDate: LocalDate,
): CalendarDraft[] {
  const drafts: CalendarDraft[] = [];

  for (const event of events) {
    if (event.status === 'cancelled') continue;
    if (declinedBySelf(event)) continue;

    const startIso = event.start?.dateTime;
    const endIso = event.end?.dateTime;
    // An all-day event carries `date` instead of `dateTime` and has no
    // duration to import.
    if (!startIso || !endIso) continue;

    const eventId = event.id;
    if (!eventId) continue;

    const start = new Date(startIso);
    const end = new Date(endIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;

    if (localDateIn(start, timezone) !== localDate) continue;

    const minutes = Math.round((end.getTime() - start.getTime()) / 60_000);
    if (minutes <= 0 || minutes > MAX_EVENT_MINUTES) continue;

    drafts.push({
      eventId,
      title: (event.summary ?? '').trim() === '' ? '(no title)' : event.summary!.trim(),
      startUtc: startIso,
      endUtc: endIso,
      minutes,
    });
  }

  // `Date.parse`, not `localeCompare`: Google returns `dateTime` in the
  // event's own offset form (e.g. `-07:00`), not always `Z`, and string
  // comparison across mixed offsets is not chronological order.
  return drafts.sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}
