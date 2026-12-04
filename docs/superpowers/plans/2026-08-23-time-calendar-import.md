# Google Calendar Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sidebar on the Daily Log showing the day's Google Calendar events; clicking one pre-fills the entry form with its title, duration, and the client and category last used for that title.

**Architecture:** The time module owns a small OAuth flow of its own and keeps the tokens in the express session — no new table, and `passport.ts` untouched. The pure half (filtering, duration, local-day selection, state comparison) lives in `calendarRules.ts` and carries the tests; the I/O half is verified by build, typecheck and walkthrough, as every SQL layer in this module already is.

**Tech Stack:** `googleapis` and `google-auth-library` (both already installed), express-session on `express-mysql-session`, React + Tailwind, vitest, pnpm.

**Spec:** `docs/superpowers/specs/2026-08-23-time-calendar-import-design.md`

## Global Constraints

- **No DDL and no new table.** Design D1 exists to avoid needing one. No `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, `DELETE FROM`.
- **There is exactly one database and it is production.** The only query this feature adds is one `SELECT` (Task 3's defaults lookup).
- **Do not modify `passport.ts`, `authService.ts`, `sessionService.ts`, or `database.ts`.** The module's own OAuth flow exists so none of these is touched.
- Two shared-ish files ARE touched, additively and by sanction: `config/env.ts` gains one variable (CLAUDE.md directs new env vars there), and `src/types/express.d.ts` gains one `SessionData` field — that file already carries this module's `timeCapabilities` and an existing `keywordDataStream` session field, so the pattern is established.
- **All types live in `packages/types/src/time/index.ts`.** Never inline in a service or component. After editing, run `pnpm --filter @argos/types build` or the server typecheck reports phantom errors.
- **`vi.mock` is banned.** Test pure functions directly. Never mock `googleapis`.
- **`config/env.ts` calls `process.exit(1)` at import time.** A test file that transitively imports it kills the whole vitest run — which is exactly why the tested logic must be free of network, database and env.
- **Never log a token, and never send one to the client.** `GET /calendar/status` returns a boolean and an expiry.
- **Only `argosPool`,** from `config/database`. Parameterized queries, connection released in a `finally`.
- **A `YYYY-MM-DD` local date must never be parsed with `new Date(iso)`.** An RFC 3339 instant from Google is a real UTC instant and may be. This module has five date substrates; do not add a sixth.
- **Every file starts with a comment giving its path.**
- **Both client themes.** Brand `#346ED9` light / `#4A88FB` dark, tokens from `docs/DESIGN_SYSTEM.txt`. Use `../shared/timeStyles`.
- **pnpm only.** Branch: `feat/time-calendar-import`, already created off `main`. Never work on or push to `main`.

**Gates:**

```bash
pnpm --filter @argos/server exec vitest run
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/server typecheck        # covers scripts/ and tests
pnpm --filter @argos/client build
cd apps/client && npx tsc --noEmit -p tsconfig.json   # filter to modules/time
```

`main` currently has two pre-existing `rowMappers` date-test failures (fixed in PR #827). Expect **423/425** and treat only *new* failures as yours. Client ESLint is broken repo-wide; not a gate.

---

## File Structure

**Create (server):**
- `services/calendarRules.ts` — pure: filter, duration, local-day selection, state compare. No env, no DB, no network.
- `services/calendarRules.test.ts`
- `services/calendarAuth.ts` — OAuth client, consent URL, code exchange. Imports env.
- `services/calendarClient.ts` — the Google Calendar call.
- `services/calendarDefaults.ts` — the suggested client/category lookup. Imports `argosPool`.

**Modify (server):** `config/env.ts`, `src/types/express.d.ts`, `modules/time/controller.ts`, `modules/time/routes.ts`

**Create (client):** `modules/time/daily/CalendarPanel.tsx`

**Modify (client):** `modules/time/daily/DailyLog.tsx`, `modules/time/daily/EntryForm.tsx`, `modules/time/apiClient.ts`

**Modify (types):** `packages/types/src/time/index.ts`

---

## Task 1: Types, env var, and the session field

**Files:** Modify `packages/types/src/time/index.ts`, `apps/server/src/config/env.ts`, `apps/server/src/types/express.d.ts`

**Interfaces produced:** `CalendarEventView`, `CalendarStatus`; `env.GOOGLE_CALENDAR_CALLBACK_URL`; `SessionData.timeCalendar`.

- [ ] **Step 1: Add the types**

Append to `packages/types/src/time/index.ts`:

```ts
// ---- Google Calendar import ----

/** One importable calendar event, as the sidebar receives it.
 *
 *  `suggestedClientRecordId` / `suggestedCategoryId` come from the caller's own
 *  most recent entry carrying this exact title (design D3) and are null the
 *  first time a title is seen. `alreadyLogged` is true when an entry already
 *  exists on this local date with this title — marked, never hidden (I4). */
export interface CalendarEventView {
  eventId: string;
  title: string;
  /** RFC 3339 instants, straight from Google. Real UTC instants. */
  startUtc: string;
  endUtc: string;
  minutes: number;
  suggestedClientRecordId: number | null;
  suggestedCategoryId: number | null;
  alreadyLogged: boolean;
}

/** Whether this session holds a usable calendar grant. Never carries a token. */
export interface CalendarStatus {
  connected: boolean;
  /** ISO instant the access token expires, when known. */
  expiresAtUtc: string | null;
}
```

- [ ] **Step 2: Add the env var**

In `apps/server/src/config/env.ts`, beside `GOOGLE_OAUTH_CALLBACK_URL`:

```ts
  GOOGLE_CALENDAR_CALLBACK_URL: z.string().default('http://localhost:5000/api/time/calendar/callback'),
```

- [ ] **Step 3: Add the session field**

In `apps/server/src/types/express.d.ts`, inside the existing `declare module 'express-session'` block, alongside `keywordDataStream`:

```ts
    /** The time module's own Google Calendar grant (design D1).
     *
     *  Lives here rather than in a table so no schema change is needed and
     *  `passport.ts` stays untouched. `express-mysql-session` persists session
     *  data as JSON, so this costs no column. It dies with the session, which
     *  is why the connection needs re-establishing roughly weekly.
     *
     *  `state` is the CSRF nonce, present only between connect and callback. */
    timeCalendar?: {
      accessToken: string;
      refreshToken?: string;
      expiryDate?: number;
      state?: string;
    };
```

- [ ] **Step 4: Build types and verify**

```bash
pnpm --filter @argos/types build
pnpm --filter @argos/server exec tsc --noEmit
```
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add packages/types/src/time/index.ts apps/server/src/config/env.ts apps/server/src/types/express.d.ts
git commit -m "feat(time): add calendar import types, env var and session field"
```

---

## Task 2: `calendarRules.ts` — the pure half

**Files:** Create `apps/server/src/modules/time/services/calendarRules.ts` and `calendarRules.test.ts`

**Interfaces:**
- Consumes: `localDateIn` from `./timer` (pure — imports only types), `IanaTimezone`/`LocalDate` from `@argos/types`.
- Produces: `RawCalendarEvent`, `CalendarDraft`, `toDrafts(events, timezone, localDate)`, `statesMatch(a, b)`, `MAX_EVENT_MINUTES`.

Named `calendarRules.ts` to match the module's convention — `weekRules`, `entryRules`, `categoryRules`, `profileRules`, `rateRules` are all the pure, tested half of their feature.

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/modules/time/services/calendarRules.test.ts`:

```ts
// apps/server/src/modules/time/services/calendarRules.test.ts
import { describe, it, expect } from 'vitest';
import { toDrafts, statesMatch, type RawCalendarEvent } from './calendarRules';

const TZ = 'America/Los_Angeles';

/** A timed event on 2026-08-20 in Los Angeles (UTC-7 in August). */
const timed = (over: Partial<RawCalendarEvent> = {}): RawCalendarEvent => ({
  id: 'e1',
  summary: 'Revo weekly call',
  status: 'confirmed',
  start: { dateTime: '2026-08-20T16:00:00Z' },   // 09:00 local
  end: { dateTime: '2026-08-20T17:00:00Z' },     // 10:00 local
  ...over,
});

describe('toDrafts', () => {
  it('maps a timed event to a draft with whole minutes', () => {
    const [draft] = toDrafts([timed()], TZ, '2026-08-20');
    expect(draft).toEqual({
      eventId: 'e1',
      title: 'Revo weekly call',
      startUtc: '2026-08-20T16:00:00Z',
      endUtc: '2026-08-20T17:00:00Z',
      minutes: 60,
    });
  });

  it('excludes an all-day event, which has a date rather than a dateTime', () => {
    expect(toDrafts([timed({
      start: { date: '2026-08-20' }, end: { date: '2026-08-21' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes an event this user declined', () => {
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'declined' }],
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('keeps a tentative or unanswered invitation', () => {
    // People who never RSVP to internal meetings would otherwise see nothing.
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'needsAction' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
    expect(toDrafts([timed({
      attendees: [{ self: true, responseStatus: 'tentative' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
  });

  it('ignores another attendee declining', () => {
    expect(toDrafts([timed({
      attendees: [{ self: false, responseStatus: 'declined' }],
    })], TZ, '2026-08-20')).toHaveLength(1);
  });

  it('excludes a cancelled event', () => {
    expect(toDrafts([timed({ status: 'cancelled' })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes a zero-length event', () => {
    expect(toDrafts([timed({
      end: { dateTime: '2026-08-20T16:00:00Z' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('excludes an event longer than 24 hours, which could never be a valid entry', () => {
    // TE-09 caps a single entry at 24 hours, so a multi-day block is not
    // importable and offering it would only produce a rejected save.
    expect(toDrafts([timed({
      end: { dateTime: '2026-08-21T17:00:00Z' },
    })], TZ, '2026-08-20')).toEqual([]);
  });

  it('selects by the LOCAL day, not the UTC day', () => {
    // 2026-08-21T02:00Z is 19:00 on 2026-08-20 in Los Angeles. It belongs to
    // the 20th locally even though its UTC date is the 21st.
    const evening = timed({
      start: { dateTime: '2026-08-21T02:00:00Z' },
      end: { dateTime: '2026-08-21T03:00:00Z' },
    });
    expect(toDrafts([evening], TZ, '2026-08-20')).toHaveLength(1);
    expect(toDrafts([evening], TZ, '2026-08-21')).toEqual([]);
  });

  it('names an untitled event rather than emitting an empty string', () => {
    const [draft] = toDrafts([timed({ summary: null })], TZ, '2026-08-20');
    expect(draft?.title).toBe('(no title)');
  });

  it('rounds a part-minute duration to the nearest minute', () => {
    const [draft] = toDrafts([timed({
      end: { dateTime: '2026-08-20T16:00:40Z' },
    })], TZ, '2026-08-20');
    expect(draft?.minutes).toBe(1);
  });

  it('sorts by start time so the panel reads down the day', () => {
    const later = timed({ id: 'e2', start: { dateTime: '2026-08-20T18:00:00Z' }, end: { dateTime: '2026-08-20T19:00:00Z' } });
    expect(toDrafts([later, timed()], TZ, '2026-08-20').map((d) => d.eventId)).toEqual(['e1', 'e2']);
  });

  it('skips an event with no id rather than emitting an unidentifiable row', () => {
    expect(toDrafts([timed({ id: null })], TZ, '2026-08-20')).toEqual([]);
  });
});

describe('statesMatch', () => {
  it('accepts an exact match', () => {
    expect(statesMatch('abc123', 'abc123')).toBe(true);
  });

  it('rejects a mismatch, a missing expectation and a missing value', () => {
    expect(statesMatch('abc123', 'abc124')).toBe(false);
    expect(statesMatch(undefined, 'abc123')).toBe(false);
    expect(statesMatch('abc123', undefined)).toBe(false);
    expect(statesMatch(undefined, undefined)).toBe(false);
  });

  it('rejects a different-length value without throwing', () => {
    expect(statesMatch('abc', 'abcdef')).toBe(false);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @argos/server exec vitest run calendarRules`
Expected: FAIL — cannot resolve `./calendarRules`.

- [ ] **Step 3: Write the implementation**

Create `apps/server/src/modules/time/services/calendarRules.ts`:

```ts
// apps/server/src/modules/time/services/calendarRules.ts
import { timingSafeEqual } from 'node:crypto';
import type { IanaTimezone, LocalDate } from '@argos/types';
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

/** The subset of Google's Calendar `Event` this feature reads. Declared here
 *  rather than importing googleapis' type so this file pulls in nothing. */
export interface RawCalendarEvent {
  id?: string | null;
  summary?: string | null;
  status?: string | null;
  start?: { dateTime?: string | null; date?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null } | null;
  attendees?: Array<{ self?: boolean | null; responseStatus?: string | null }> | null;
}

export interface CalendarDraft {
  eventId: string;
  title: string;
  startUtc: string;
  endUtc: string;
  minutes: number;
}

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

  return drafts.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @argos/server exec vitest run calendarRules`
Expected: PASS, 16 tests.

Then confirm nothing else broke: `pnpm --filter @argos/server exec vitest run` — expect 441/443 (the two pre-existing `rowMappers` failures remain).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/calendarRules.ts apps/server/src/modules/time/services/calendarRules.test.ts
git commit -m "feat(time): add the pure calendar import rules

Filtering, duration and local-day selection, free of network, database and
env so it is testable at all — env.ts exits at import time and vi.mock is
banned. The local day is decided by reusing timer.ts's tested localDateIn
against a deliberately wide UTC window, rather than adding an inverse
conversion that would be a sixth date substrate and the part that breaks
across DST."
```

---

## Task 3: The I/O layer — auth, client, defaults

**Files:** Create `services/calendarAuth.ts`, `services/calendarClient.ts`, `services/calendarDefaults.ts`

**Interfaces:**
- Consumes: `RawCalendarEvent` (Task 2), `env` from `../../../config/env`, `argosPool` from `../../../config/database`.
- Produces: `newState()`, `buildConsentUrl(state)`, `exchangeCode(code)`, `authorizedClient(tokens)`, `CalendarTokens`; `listEventsInWindow(auth, timeMinIso, timeMaxIso)`; `suggestDefaults(profileId, titles, localDate)`.

No test files — all three import env or the pool. Verified by typecheck, build and the walkthrough.

- [ ] **Step 1: Write `calendarAuth.ts`**

```ts
// apps/server/src/modules/time/services/calendarAuth.ts
import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import env from '../../../config/env';

/**
 * The time module's OWN OAuth flow (design D1).
 *
 * Deliberately not passport's. Adding `calendar.readonly` to the login scope
 * would mean editing `config/passport.ts`, which CLAUDE.md lists as
 * untouchable, and would force calendar consent on every Argos user including
 * those who never open time tracking. This flow reuses the same OAuth client
 * credentials but its own redirect URI, and asks for one scope.
 */

/** Read-only, and nothing else. Anything wider than this is a bug. */
const SCOPES = ['https://www.googleapis.com/auth/calendar.readonly'];

export interface CalendarTokens {
  accessToken: string;
  refreshToken?: string;
  expiryDate?: number;
}

function client(): OAuth2Client {
  return new OAuth2Client({
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: env.GOOGLE_CALENDAR_CALLBACK_URL,
  });
}

/** A CSRF nonce for the round trip (design I2). Random, not derived from the
 *  user — a predictable state is no state at all. */
export function newState(): string {
  return randomBytes(32).toString('hex');
}

/**
 * `access_type: 'offline'` is what makes Google issue a refresh token, without
 * which the grant dies in about an hour and the panel breaks mid-session.
 * `prompt: 'consent'` is deliberately NOT set: Google returns a refresh token
 * on first consent, and forcing the consent screen on every reconnect is the
 * thing that would make the weekly reconnect annoying rather than invisible.
 */
export function buildConsentUrl(state: string): string {
  return client().generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    state,
    include_granted_scopes: true,
  });
}

export async function exchangeCode(code: string): Promise<CalendarTokens> {
  const { tokens } = await client().getToken(code);
  if (!tokens.access_token) throw new Error('Google returned no access token');
  return {
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    ...(tokens.expiry_date ? { expiryDate: tokens.expiry_date } : {}),
  };
}

/**
 * An OAuth client carrying this session's grant.
 *
 * `google-auth-library` refreshes the access token itself when a refresh token
 * is present and the current one is stale, so the caller does not have to. The
 * refreshed value is NOT written back to the session: it lives for an hour, the
 * library will refresh again next request, and writing to the session on a read
 * path would mean a session write per calendar fetch.
 */
export function authorizedClient(tokens: CalendarTokens): OAuth2Client {
  const auth = client();
  auth.setCredentials({
    access_token: tokens.accessToken,
    ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
    ...(tokens.expiryDate ? { expiry_date: tokens.expiryDate } : {}),
  });
  return auth;
}
```

- [ ] **Step 2: Write `calendarClient.ts`**

```ts
// apps/server/src/modules/time/services/calendarClient.ts
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { RawCalendarEvent } from './calendarRules';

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
```

- [ ] **Step 3: Write `calendarDefaults.ts`**

```ts
// apps/server/src/modules/time/services/calendarDefaults.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { LocalDate } from '@argos/types';
import { argosPool } from '../../../config/database';

export interface TitleDefault {
  clientRecordId: number;
  categoryId: number;
  alreadyLoggedToday: boolean;
}

/**
 * The suggested client and category for each event title (design D3).
 *
 * ONE round trip for every title at once, never one lookup per event. The
 * suggestion is the caller's own most recent entry carrying that exact note,
 * which is why this needs no storage of its own: it reads what already
 * happened. It works retroactively against imported Harvest history too — a
 * recurring meeting logged in Harvest for two years is pre-filled the first
 * time it is ever clicked in Argos.
 *
 * `alreadyLoggedToday` rides along on the same query (design I4): an event
 * already logged on this date is MARKED, not hidden, because a meeting really
 * can happen twice in a day and hiding it would make the panel lie.
 *
 * Matching is exact on the note. A retitled meeting simply gets no suggestion,
 * which degrades to the feature's day-one behaviour rather than to a wrong one.
 */
export async function suggestDefaults(
  profileId: number,
  titles: string[],
  localDate: LocalDate,
  existing?: PoolConnection,
): Promise<Map<string, TitleDefault>> {
  const result = new Map<string, TitleDefault>();
  if (titles.length === 0) return result;

  const connection = existing ?? await argosPool.getConnection();
  try {
    // `query` (not `execute`) is this codebase's way of expanding an `IN (?)`
    // from an array. The array is the event titles Google returned, and every
    // value is a placeholder — nothing is interpolated.
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT note, client_record_id, category_id,
              MAX(local_work_date = ?) AS logged_today
         FROM time_entry
        WHERE profile_id = ? AND note IN (?)
        GROUP BY note, client_record_id, category_id
        ORDER BY MAX(local_work_date) DESC, MAX(id) DESC`,
      [localDate, profileId, titles],
    );

    // The first row per note wins: the ORDER BY put the most recently used
    // client/category combination first.
    for (const row of rows) {
      const note = String(row.note);
      const seen = result.get(note);
      if (seen) {
        // A later row for the same note only contributes its logged-today flag.
        if (Number(row.logged_today) === 1) seen.alreadyLoggedToday = true;
        continue;
      }
      result.set(note, {
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
        alreadyLoggedToday: Number(row.logged_today) === 1,
      });
    }

    return result;
  } finally {
    if (!existing) connection.release();
  }
}
```

- [ ] **Step 4: Verify**

```bash
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/server exec vitest run
```
Expected: tsc clean; suite unchanged at 441/443.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/services/calendarAuth.ts apps/server/src/modules/time/services/calendarClient.ts apps/server/src/modules/time/services/calendarDefaults.ts
git commit -m "feat(time): add the calendar OAuth, Google client and defaults lookup

The module's own OAuth flow rather than passport's, asking for one scope so
calendar consent is not forced on every Argos user. The defaults lookup is
one round trip for all titles at once and needs no storage, because the
suggestion is simply what the caller last did with that title — which also
makes it work against two years of imported Harvest history."
```

---

## Task 4: Endpoints

**Files:** Modify `apps/server/src/modules/time/controller.ts`, `apps/server/src/modules/time/routes.ts`

**Interfaces:** Produces `timeController.getCalendarStatus`, `.connectCalendar`, `.calendarCallback`, `.getCalendarEvents`, `.disconnectCalendar`.

- [ ] **Step 1: Add imports to `controller.ts`**

```ts
import { newState, buildConsentUrl, exchangeCode, authorizedClient } from './services/calendarAuth';
import { listEventsInWindow } from './services/calendarClient';
import { suggestDefaults } from './services/calendarDefaults';
import { toDrafts, statesMatch } from './services/calendarRules';
```

Add `CalendarEventView`, `CalendarStatus`, `IanaTimezone` to the existing `@argos/types` import. `findProfileByUserId` and `argosPool` are already imported by this file; reuse them.

- [ ] **Step 2: Add the five handlers**

Add to the `timeController` object:

```ts
  async getCalendarStatus(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const grant = req.session.timeCalendar;
    const status: CalendarStatus = {
      connected: typeof grant?.accessToken === 'string',
      expiresAtUtc: grant?.expiryDate ? new Date(grant.expiryDate).toISOString() : null,
    };
    res.json({ success: true, data: status });
  },

  async connectCalendar(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    // The nonce is stored before the redirect and checked on return (I2).
    const state = newState();
    req.session.timeCalendar = { ...(req.session.timeCalendar ?? { accessToken: '' }), state };
    res.redirect(buildConsentUrl(state));
  },

  /**
   * Google's redirect target. Returns a REDIRECT, not JSON: the browser lands
   * here from Google, so the only sensible response is to put the user back on
   * the Daily Log with the panel working.
   */
  async calendarCallback(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    const expected = req.session.timeCalendar?.state;
    // Cleared whether the check passes or fails, so a nonce is never reusable.
    if (req.session.timeCalendar) delete req.session.timeCalendar.state;

    const actual = typeof req.query.state === 'string' ? req.query.state : undefined;
    if (!statesMatch(expected, actual)) {
      res.status(400).json({ success: false, error: 'Calendar connection could not be verified. Start again from the Daily Log.' });
      return;
    }
    const code = typeof req.query.code === 'string' ? req.query.code : null;
    if (code === null) {
      res.status(400).json({ success: false, error: 'Google did not return an authorization code' });
      return;
    }

    try {
      const tokens = await exchangeCode(code);
      req.session.timeCalendar = tokens;
      res.redirect('/time/daily?calendar=connected');
    } catch (error) {
      // Never log the error object wholesale — a token exchange failure can
      // carry the code and the client secret in its response body.
      console.error('[time] calendar token exchange failed');
      res.status(502).json({ success: false, error: 'Could not complete the Google connection' });
    }
  },

  async disconnectCalendar(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    delete req.session.timeCalendar;
    res.status(204).send();
  },

  /**
   * The day's importable events.
   *
   * TWO database round trips and one external call: the profile for its
   * timezone, Google, then one grouped query resolving every title's suggested
   * default at once.
   *
   * The Google window is deliberately a day wider on each side than the day
   * being shown — `toDrafts` selects the local day from the results using the
   * module's tested `localDateIn`, rather than this handler computing a
   * local-date-to-UTC window and becoming a sixth date substrate (design I1).
   */
  async getCalendarEvents(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    const date = parseLocalDateParam(req.query.date);
    if (date === null) {
      res.status(400).json({ success: false, error: 'date must be a real date as YYYY-MM-DD' });
      return;
    }

    const grant = req.session.timeCalendar;
    if (!grant?.accessToken) {
      res.status(409).json({ success: false, error: 'Google Calendar is not connected' });
      return;
    }

    const connection = await argosPool.getConnection();
    try {
      const profile = await findProfileByUserId(connection, Number(req.user?.id));
      if (profile === null) {
        res.status(409).json({ success: false, error: 'You do not have a time profile yet' });
        return;
      }

      // A day either side, so no local day can fall outside the window at any
      // UTC offset. Over-fetching two days of events costs nothing.
      const dayMs = 24 * 60 * 60 * 1000;
      const anchor = Date.parse(`${date}T00:00:00Z`);
      const timeMin = new Date(anchor - dayMs).toISOString();
      const timeMax = new Date(anchor + 2 * dayMs).toISOString();

      const raw = await listEventsInWindow(authorizedClient(grant), timeMin, timeMax);
      const drafts = toDrafts(raw, profile.timezone as IanaTimezone, date);

      const defaults = await suggestDefaults(
        profile.id, drafts.map((d) => d.title), date, connection,
      );

      const events: CalendarEventView[] = drafts.map((draft) => {
        const suggestion = defaults.get(draft.title);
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

      res.json({ success: true, data: events });
    } catch (error) {
      // I5: a calendar failure is not an entry failure. The Daily Log keeps
      // working; only the panel reports the problem.
      console.error('[time] calendar events failed');
      res.status(502).json({ success: false, error: 'Could not read your Google Calendar. Try reconnecting.' });
    } finally {
      connection.release();
    }
  },
```

- [ ] **Step 3: Register the routes**

Add to `routes.ts`, after the Phase 4 reporting block:

```ts
// Google Calendar import. `/calendar/events` and the OAuth pair are all
// literal paths, so no ordering hazard with a parameterised sibling — unlike
// `/reports/filter-options`, there is no `/calendar/:something` route.
router.get('/calendar/status', timeController.getCalendarStatus);
router.get('/calendar/connect', timeController.connectCalendar);
router.get('/calendar/callback', timeController.calendarCallback);
router.get('/calendar/events', timeController.getCalendarEvents);
router.delete('/calendar', timeController.disconnectCalendar);
```

- [ ] **Step 4: Verify**

```bash
pnpm --filter @argos/server exec tsc --noEmit
pnpm --filter @argos/server exec vitest run
```
Expected: tsc clean; 441/443.

Then confirm the scope is exactly one:
`grep -n "auth/calendar" apps/server/src/modules/time/services/calendarAuth.ts`
Expected: one line, `calendar.readonly`, and nothing else.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/modules/time/controller.ts apps/server/src/modules/time/routes.ts
git commit -m "feat(time): expose the calendar connect, callback and events endpoints

The callback verifies a state nonce and clears it whether the check passes
or fails, so a nonce is never reusable. The events handler asks Google for a
window a day wider than the day being shown and lets the pure rules select
the local day, rather than computing a local-to-UTC window here and becoming
a sixth date substrate. A calendar failure returns 502 from the panel alone;
the Daily Log is unaffected."
```

---

## Task 5: The sidebar

**Files:** Create `apps/client/src/modules/time/daily/CalendarPanel.tsx`; modify `DailyLog.tsx`, `EntryForm.tsx`, `apiClient.ts`

**Interfaces:** Consumes `CalendarEventView`, `CalendarStatus`. `EntryForm` gains an optional `prefill` prop.

Read `DailyLog.tsx` and `EntryForm.tsx` before starting — this must look like part of that screen, not a bolted-on panel.

- [ ] **Step 1: Add `prefill` to `EntryForm`**

Extend `EntryFormProps`:

```ts
  /** Set when the calendar panel hands an event over. Applied when the object
   *  identity changes, so clicking the same event twice re-fills the form
   *  rather than silently doing nothing. Null fields mean "no suggestion" —
   *  the member picks, exactly as they would for a hand-typed entry. */
  prefill?: {
    clientRecordId: number | null;
    categoryId: number | null;
    minutes: number;
    note: string;
  } | null;
```

Apply it with an effect keyed on the prop, setting the existing client, category, hours, minutes and note state. Do not change `onSubmit`'s shape: a calendar-sourced entry must be indistinguishable from a typed one (design D4).

- [ ] **Step 2: Add `deleteJson` usage for disconnect**

`apiClient.ts` already exports `sendJson`, which accepts `'DELETE'`. No change needed — call `sendJson<void>('/calendar', 'DELETE')`.

- [ ] **Step 3: Write `CalendarPanel.tsx`**

```tsx
// apps/client/src/modules/time/daily/CalendarPanel.tsx
import { useCallback, useEffect, useState } from 'react';
import type { CalendarEventView, CalendarStatus } from '@argos/types';
import { CalendarDays, Check, Link2, RefreshCw, X } from 'lucide-react';
import env from '@/config/env';
import { getJson, sendJson } from '../apiClient';
import { cardClass, primaryButtonClass, secondaryButtonClass } from '../shared/timeStyles';

interface CalendarPanelProps {
  /** The day being viewed, in the member's own local calendar. */
  localDate: string;
  onImport: (event: CalendarEventView) => void;
  onClose: () => void;
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * The day's calendar events, as an accelerator for logging time.
 *
 * Nothing on the Daily Log depends on this panel working (design I5): if the
 * grant is missing, stale, or Google is unreachable, the panel says so in a
 * sentence and every other control on the screen behaves exactly as it does
 * with the panel closed.
 */
export default function CalendarPanel({ localDate, onImport, onClose }: CalendarPanelProps) {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [events, setEvents] = useState<CalendarEventView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await getJson<CalendarStatus>('/calendar/status');
      setStatus(next);
      if (!next.connected) { setEvents(null); return; }
      setEvents(await getJson<CalendarEventView[]>(`/calendar/events?date=${localDate}`));
    } catch (cause: unknown) {
      setEvents(null);
      setError(cause instanceof Error ? cause.message : 'Could not read your calendar');
    } finally {
      setLoading(false);
    }
  }, [localDate]);

  useEffect(() => { void load(); }, [load]);

  const disconnect = async () => {
    await sendJson<void>('/calendar', 'DELETE');
    await load();
  };

  return (
    <aside className={`${cardClass} w-80 shrink-0 p-3`} aria-label="Google Calendar">
      <header className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
          <CalendarDays className="h-4 w-4 text-[#346ED9] dark:text-[#4A88FB]" />
          Calendar
        </h2>
        <div className="flex items-center gap-1">
          <button type="button" className={secondaryButtonClass} onClick={() => { void load(); }} aria-label="Refresh">
            <RefreshCw className="h-4 w-4" />
          </button>
          <button type="button" className={secondaryButtonClass} onClick={onClose} aria-label="Close calendar">
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {error !== null && (
        <p role="alert" className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs
                                   text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {error}
        </p>
      )}

      {status !== null && !status.connected && (
        <div className="space-y-2 py-2">
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Connect your Google Calendar to log meetings in one click. Argos asks
            only to read your calendar, and the connection lasts until you sign out.
          </p>
          {/* A full navigation, not fetch: this starts an OAuth redirect. */}
          <a className={primaryButtonClass} href={`${env.API_URL}/api/time/calendar/connect`}>
            <Link2 className="h-4 w-4" />
            Connect Google Calendar
          </a>
        </div>
      )}

      {loading && <p className="py-2 text-xs text-gray-500 dark:text-gray-400">Loading…</p>}

      {status?.connected === true && events !== null && events.length === 0 && !loading && (
        <p className="py-2 text-xs text-gray-500 dark:text-gray-400">
          No timed events on this day. All-day events and meetings you declined are not shown.
        </p>
      )}

      <ul className="space-y-1">
        {(events ?? []).map((event) => (
          <li key={event.eventId}>
            <button
              type="button"
              onClick={() => onImport(event)}
              className="w-full rounded border border-gray-200 px-2 py-1.5 text-left hover:bg-gray-50
                         focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:border-gray-700
                         dark:hover:bg-gray-800 dark:focus:ring-[#4A88FB]"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-gray-900 dark:text-gray-100">{event.title}</span>
                {event.alreadyLogged && (
                  <span className="flex shrink-0 items-center gap-0.5 text-xs text-green-700 dark:text-green-400">
                    <Check className="h-3 w-3" /> logged
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                {timeLabel(event.startUtc)} · {durationLabel(event.minutes)}
                {event.suggestedClientRecordId !== null && ' · client remembered'}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {status?.connected === true && (
        <button type="button" className={`${secondaryButtonClass} mt-3`} onClick={() => { void disconnect(); }}>
          Disconnect
        </button>
      )}
    </aside>
  );
}
```

- [ ] **Step 4: Wire it into `DailyLog.tsx`**

Add a toggle button beside the date picker that opens the panel, lay the panel out beside the existing content (a flex row; the panel is `w-80 shrink-0`), and hold one piece of state:

```tsx
const [calendarOpen, setCalendarOpen] = useState(false);
const [prefill, setPrefill] = useState<EntryFormPrefill | null>(null);
```

`onImport` maps the event to a prefill and clears any edit in progress:

```tsx
onImport={(event) => {
  setPrefill({
    clientRecordId: event.suggestedClientRecordId,
    categoryId: event.suggestedCategoryId,
    minutes: event.minutes,
    note: event.title,
  });
}}
```

Pass `prefill` to `EntryForm`. Do not auto-submit — design D4 is that the member presses Save, so the entry goes through the same validated write path as a typed one.

- [ ] **Step 5: Verify the client gates**

```bash
pnpm --filter @argos/client build
cd apps/client && npx tsc --noEmit -p tsconfig.json
```
Expected: build clean; **zero** errors under `src/modules/time` (pre-existing errors elsewhere are not yours).

- [ ] **Step 6: Commit**

```bash
git add apps/client/src/modules/time
git commit -m "feat(time): add the Daily Log calendar sidebar

Clicking an event pre-fills the entry form with its title, duration and the
client and category last used for that title; the member presses Save, so
the entry goes through the same validated write path as a typed one and is
indistinguishable downstream. An event already logged that day is marked
rather than hidden, because a meeting really can happen twice. Nothing on
the Daily Log depends on the panel working."
```

---

## Final verification

- [ ] Run all five gates and record the real output. Server suite **441/443** (the two pre-existing `rowMappers` failures); everything else clean.
- [ ] Confirm no DDL and no new write path:
  `git diff main...feat/time-calendar-import -- apps/server | grep -inE 'CREATE TABLE|ALTER TABLE|DROP TABLE|DELETE FROM|INSERT INTO|UPDATE '`
  Expected: no matches. This feature adds exactly one `SELECT`.
- [ ] Confirm the scope: `grep -rn "googleapis.com/auth" apps/server/src/modules/time` returns `calendar.readonly` and nothing else.
- [ ] Confirm no token can be logged: `grep -rn "accessToken\|refreshToken" apps/server/src/modules/time | grep -i "console\|log("` returns nothing.
- [ ] Start `pnpm dev` once and load the Daily Log with the panel closed, to prove I5 — the screen works before the feature is ever connected.
- [ ] Hand §7 of the design to the project owner. It has not been run. Note that it needs the Google Cloud Console redirect URI added first.

---

## Self-Review

**Spec coverage:** D1 → Tasks 1, 3, 4 (session field, own OAuth flow, no table). D2 → Task 2's filter tests. D3 → Task 3's `suggestDefaults`. D4 → Task 5's prefill, no auto-submit. I1 → Task 2's local-day test and Task 4's wide window. I2 → `newState`/`statesMatch` and the callback. I3 → `CalendarStatus` carries no token; final verification greps for logging. I4 → `alreadyLoggedToday`. I5 → the panel's error states and the final `pnpm dev` check. §4's five routes → Task 4. §5's testing split → Tasks 2 and 3.

**Placeholder scan:** none. Task 5 steps 1 and 4 describe edits to files the implementer must read first rather than quoting them wholesale, but each names the exact prop, state and behaviour required.

**Type consistency:** `CalendarEventView` and `CalendarStatus` are defined in Task 1 and used with those names in Tasks 4 and 5. `RawCalendarEvent`, `CalendarDraft`, `toDrafts`, `statesMatch` are defined in Task 2 and consumed in Tasks 3 and 4 with matching signatures. `CalendarTokens` matches the `SessionData.timeCalendar` shape from Task 1 — both carry `accessToken`, optional `refreshToken`, optional `expiryDate`; the session type additionally carries `state`, which `authorizedClient` ignores.

**One known risk, flagged not hidden:** Task 5 step 4 is the least specified, because `DailyLog.tsx`'s layout has to be read before it can be changed sensibly. If the implementer finds the flex layout fights the existing structure, that is a reason to stop and say so rather than to restructure the screen.
