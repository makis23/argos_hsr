// apps/server/src/modules/time/services/calendarEvents.ts
import type { CalendarEventView, IanaTimezone, LocalDate, CalendarTokens } from '@argos/types';
import { argosPool } from '../../../config/database';
import { findProfileByUserId } from './profiles';
import { authorizedClient } from './calendarAuth';
import { listEventsInWindow } from './calendarClient';
import { suggestDefaults } from './calendarDefaults';
import { toDrafts } from './calendarRules';

/**
 * The day's importable calendar events for one user, or `null` when they have
 * no time profile.
 *
 * This is the module's ONE exception carved out on purpose, restated: it
 * exists so `controller.ts` does not import `argosPool` directly, matching
 * `entryReads.ts`'s convention that no handler in this module touches the
 * pool itself.
 *
 * THREE calls with NO overlap, each holding its own connection (or none):
 * the profile is read on its own connection, which is released before Google
 * is ever contacted; the Google HTTPS round trip (plus a possible token
 * refresh, with no default timeout) holds no connection at all; and
 * `suggestDefaults` is called without an `existing` connection so it acquires
 * and releases its own. `connectionLimit` is 5 in production — holding one
 * connection across the Google call for the span of this whole function would
 * starve the pool for the entire application, not just this module, on
 * nothing more than several members opening the sidebar at once.
 */
export async function getCalendarEventsForUser(
  userId: number,
  date: LocalDate,
  tokens: CalendarTokens,
): Promise<CalendarEventView[] | null> {
  const readConnection = await argosPool.getConnection();
  let timezone: string;
  let profileId: number;
  try {
    const profile = await findProfileByUserId(readConnection, userId);
    if (profile === null) return null;
    timezone = profile.timezone;
    profileId = profile.id;
  } finally {
    readConnection.release();
  }

  // A day either side, so no local day can fall outside the window at any
  // UTC offset. Over-fetching two days of events costs nothing.
  const dayMs = 24 * 60 * 60 * 1000;
  const anchor = Date.parse(`${date}T00:00:00Z`);
  const timeMin = new Date(anchor - dayMs).toISOString();
  const timeMax = new Date(anchor + 2 * dayMs).toISOString();

  const raw = await listEventsInWindow(authorizedClient(tokens), timeMin, timeMax);
  const drafts = toDrafts(raw, timezone as IanaTimezone, date);

  // No `existing` connection: this acquires and releases its own, so nothing
  // held above ever overlaps with this query either.
  const defaults = await suggestDefaults(profileId, drafts.map((d) => d.title), date);

  return drafts.map((draft) => {
    // `suggestDefaults` keys its map on `note.toLowerCase()` because the SQL
    // match runs under a case-insensitive collation; the lookup must use the
    // same lower-cased key or a case-only difference silently drops the match.
    const suggestion = defaults.get(draft.title.toLowerCase());
    return {
      eventId: draft.eventId,
      title: draft.title,
      startUtc: draft.startUtc,
      endUtc: draft.endUtc,
      minutes: draft.minutes,
      suggestedClientRecordId: suggestion?.clientRecordId ?? null,
      suggestedCategoryId: suggestion?.categoryId ?? null,
      alreadyLogged: suggestion?.alreadyLoggedToday ?? false,
    };
  });
}
