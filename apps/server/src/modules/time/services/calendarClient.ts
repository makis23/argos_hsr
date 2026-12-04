// apps/server/src/modules/time/services/calendarClient.ts
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { RawCalendarEvent } from '@argos/types';

/**
 * One call to Google, returning raw events for a UTC window.
 *
 * The window is deliberately WIDER than the day being shown — see `toDrafts`
 * in `calendarRules.ts` for why: selecting the local day by filtering already
 * fetched events reuses the module's tested forward timezone conversion
 * instead of adding an inverse one.
 *
 * `singleEvents: true` expands a recurring series into its instances, which is
 * what makes a weekly meeting appear on the day it actually occurs rather than
 * once on the series start date.
 *
 * Confined to this file on purpose: the pure rules and the UI do not know the
 * Google API exists, so a change in its shape or quota lands here alone.
 */
export async function listEventsInWindow(
  auth: OAuth2Client,
  timeMinIso: string,
  timeMaxIso: string,
): Promise<RawCalendarEvent[]> {
  const calendar = google.calendar({ version: 'v3', auth });
  const response = await calendar.events.list({
    calendarId: 'primary',
    timeMin: timeMinIso,
    timeMax: timeMaxIso,
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 250,
  });
  return (response.data.items ?? []) as RawCalendarEvent[];
}
