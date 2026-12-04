# Argos Time Tracking — Google Calendar Import Design

**Status:** Design agreed 2026-08-23. Awaiting review before the implementation plan.
**Parent spec:** `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md`. This is **new scope**: §11 lists "Upwork / Gusto / calendar integration" as deferred by requirements §2. The project owner has asked for it anyway, so there is no prior design to lean on and no acceptance criterion it has to satisfy.
**Branch:** `feat/time-calendar-import`, off `main`.
**Deliberately short.** Records the four decisions that were open, the three things that are easy to get wrong, and the walkthrough. Everything else follows patterns already in the module.

**No DDL, and no new table.** D1 exists specifically to avoid needing one.

**None of the forbidden shared files is modified.** Not `passport.ts`, not `authService.ts`, not `sessionService.ts`, not `database.ts` — D1 exists to avoid that. Two shared-ish files are touched, both sanctioned and both additively:

- `config/env.ts` gains one variable. `CLAUDE.md` explicitly directs new env vars here, and it is not on the forbidden list.
- One `.d.ts` under `src/types/` augments `express-session`'s `SessionData` so the token bag is typed rather than cast. Module augmentation adds a field; it changes nothing for any existing consumer.

---

## 1. What already exists

| Already there | This feature's use |
|---|---|
| Users sign in with Google (`passport-google-oauth20`, `config/passport.ts`) | Establishes that every user has a Google identity — but **not** a usable token: login requests only `profile` and `email`, and the verify callback names its token arguments `_accessToken` and `_refreshToken` and discards both |
| `googleapis` and `google-auth-library` in `apps/server/package.json` | The calendar client and the OAuth exchange. No new dependency |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` in `config/env.ts` | Reused by the module's own flow. Only the redirect URI is new |
| `express-session` on `express-mysql-session`, mounted before `/api` | D1's token store. The MySQL session store persists arbitrary JSON, so this needs no schema of its own |
| `EntryForm` and the Phase 2 write path | Clicking an event pre-fills this form; nothing bypasses it (D4) |
| `localToday.ts`, `timerWrites.ts`'s timezone handling | The local-day window (I1) |

## 2. Decisions

**D1 — The Google tokens live in the express session, not in a new table.**

Both obvious routes are blocked by a project rule. Adding `calendar.readonly` to the login scope means editing `passport.ts`, which `CLAUDE.md` lists as untouchable. Persisting a refresh token properly means a new table, which is forbidden without the owner's approval.

So the time module owns a **small OAuth flow of its own** — its own consent URL requesting only `calendar.readonly`, its own callback — and keeps the resulting tokens on `req.session`. `express-mysql-session` already persists session data as JSON, so this needs no column and no table. `passport.ts` is untouched because this flow never goes through passport.

**The cost, accepted:** the session cookie's `maxAge` is 7 days, and the tokens die at logout. So the connection needs re-establishing roughly weekly. Each reconnect shows Google's consent screen again, because `prompt: 'consent'` is required to obtain a refresh token on any authorization after the very first one for this client, scope and user — and without a refresh token the grant would expire about an hour into a session meant to last days.

Moving to a table later changes only where `calendarAuth` reads and writes; the endpoints, the UI and the mapping are unaffected. This is deliberately the reversible choice.

**D2 — Timed events the user has not declined.** Everything on the **primary** calendar with a real start and end time, minus anything the user responded `declined` to. All-day events are excluded: they carry no duration to import, and a day with three all-day markers on it would push the real meetings off the top of the panel. Tentative and unanswered invitations are shown — people who never RSVP to internal meetings would otherwise see an empty panel.

**D3 — The remembered settings are derived from previous entries, not stored.**

Clicking an event looks for the caller's most recent `time_entry` whose `note` equals the event title, and pre-fills that entry's client and category. No new storage of any kind.

Three things make this better than a mapping table, not merely cheaper: it works **retroactively** against the 38,799 imported entries already in the table, so a recurring meeting is pre-filled the first time it is ever clicked; it **self-corrects**, because changing the client once changes what the next import suggests; and it cannot drift out of sync with reality the way a separate mapping can.

The limit, accepted: an event title that has never been logged fills in nothing. The feature gets faster with use rather than being fast on day one.

**D4 — Clicking an event pre-fills the entry form; it does not write.**

Harvest inserts directly. This does not, because every entry write in this module goes through one validated path (`entryWrites.ts`) that enforces TE-09's 24-hour daily cap, derives billability from the entity and category (BL-02, BL-03), snapshots role and rates, and writes the audit event. A silent insert would either duplicate all of that or skip it, and skipping it is how a feature quietly produces entries the rest of the module considers impossible.

The cost is one extra click. What it buys is that calendar-imported entries are indistinguishable from hand-entered ones everywhere downstream.

## 3. Invariants that are easy to get wrong

**I1 — "The day" means the day in the PROFILE's timezone.** Not the server's, not the calendar's default, not the browser's. The `timeMin`/`timeMax` window handed to Google is computed from `time_profile.timezone`, the same value `timerWrites.ts` uses to decide a timer's local work date. This module already has five date substrates and a documented history of being bitten by mixing them (`rowMappers.ts`, `entryRowMappers.ts`, `weeks.ts`, `localToday.ts`, `timerWrites.ts`); a sixth is not being added. Google returns RFC 3339 instants, which are real UTC instants and may be parsed as such — unlike a `YYYY-MM-DD` local date, which must never be.

**I2 — The OAuth callback verifies a `state` parameter.** Generated at connect, stored in the session, compared on return, and cleared either way. Without it the callback accepts an authorization code from anywhere, which is both CSRF and a login-confusion vector. The state is a random 32-byte value, not anything derived from the user.

**I3 — Tokens are never logged and never leave the server.** `GET /calendar/status` returns a boolean and an expiry, never the token itself. The client has no reason to hold one and is never given one.

**I4 — An event already logged that day is marked, not hidden.** Detected by an existing entry on that local date whose `note` matches the title. Marked rather than removed, because a genuinely repeated meeting on one day is real and hiding it would make the panel lie. This is the same instinct as Phase 5's duplicate rows: the data says it happened twice, so show it twice.

**I5 — Failure to reach Google is not failure to log time.** The panel is an accelerator. If the token is stale, the API errors, or the user never connected, the Daily Log works exactly as it does today and the panel says why in a sentence. Nothing about the entry form depends on the calendar being reachable.

## 4. Surface

All under `/api/time`, in the module's own router, all requiring `canViewTime` — with ONE exception, noted below. Every one of them acts on the **calling user's** own calendar; there is no route by which one user reads another's, because the token in play is always the caller's own.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/calendar/status` | Connected or not, and when the grant expires |
| `GET` | `/calendar/connect` | 302 to Google's consent screen, with `state` |
| `GET` | `/calendar/callback` | Google's redirect target. Mounted OUTSIDE the module's permission gate and touches no session; serves a tiny page that reads `code` and `state` from its own URL and POSTs them to `/calendar/complete` |
| `POST` | `/calendar/complete` | The same-site follow-up: verifies `state`, exchanges the code, and stores the tokens in session |
| `GET` | `/calendar/events?date=` | The day's events, each with its suggested client and category |
| `DELETE` | `/calendar` | Forget the tokens — the disconnect button |

**The callback is a two-step handoff, not one request.** The session cookie is `SameSite=Strict` in production, and Google's redirect back from consent is a cross-site **top-level navigation** — exactly the case `SameSite=Strict` withholds the cookie on. So `GET /calendar/callback` can never see a session: a permission check or a token write there could only ever fail or silently do nothing. Instead it serves a small, dependency-free HTML page that reads `code` and `state` from its own `window.location.search` (never server-interpolated) and immediately issues a same-site `fetch` to `POST /calendar/complete` with `credentials: 'include'`. That request **is** same-site, so the Strict cookie is sent, and everything requiring a session — the `state` check (I2), the permission check, and the token exchange — happens there instead.

`GET /calendar/events` costs **three calls with no overlap**: the profile is read (for the timezone) on its own connection, which is released before Google is ever contacted; the Google call (plus a possible token refresh) holds no database connection; and one grouped query resolves the suggested defaults for every event title at once, acquiring and releasing its own connection. Not one lookup per event, and no connection held across the external call.

**One new environment variable**, `GOOGLE_CALENDAR_CALLBACK_URL`, added to `config/env.ts` with a localhost default, exactly as `GOOGLE_OAUTH_CALLBACK_URL` already is. `CLAUDE.md` sanctions adding env vars there.

## 5. Testing

`config/env.ts` calls `process.exit(1)` at import time, so any test file that transitively imports it kills the vitest run, and **`vi.mock` is banned project-wide**. Both constraints point the same way: the logic worth testing has to be free of network and database.

So `calendarMapping.ts` is **pure** — it takes already-fetched Google event objects and returns drafts — and carries the unit tests: all-day events excluded, declined excluded, tentative kept, duration in whole minutes, an event crossing midnight, a zero-length event, an event longer than 24 hours, and the `state` comparison. `calendarAuth.ts` and `calendarClient.ts` do the I/O and are covered by build, typecheck and the owner walkthrough, the same way every SQL layer in this module is.

## 6. Risks

| Risk | Mitigation |
|---|---|
| A calendar read token is a real credential | Session-scoped, so it dies at logout and within 7 days regardless; never logged; never sent to the client (I3) |
| The weekly reconnect becomes annoying | Measured by using it. Moving to a table is a change to one file (D1), and the decision was made this way round deliberately |
| Event titles are not stable, so D3's inference misses | It degrades to filling in nothing, which is where the feature starts anyway. No wrong data, just no shortcut |
| Google's API shape or quota changes | Confined to `calendarClient.ts`; the pure mapping and the UI do not know the API exists |
| Timezone handling drifts from the rest of the module | I1, and the window is computed from the same profile field the timer already uses |

---

## 7. Owner walkthrough

**This feature writes nothing to the database.** The only state it creates is in your own session, and the only entries it produces come from the ordinary entry form with you pressing Save. Every step below is safe.

**Before starting**, add the callback URL as an authorized redirect URI in the Google Cloud Console for the existing Argos OAuth client — locally that is `http://localhost:5000/api/time/calendar/callback`. Nothing works until that exists, and the failure mode is a Google error page rather than anything subtle.

### 1. Connect

**UI:** Time Tracking → Daily Log. The calendar panel should offer a Connect button.

**Check:** the consent screen asks for calendar read access **and nothing else** — not Ads, not Drive, not profile. If it asks for more, the scope list is wrong. After consenting you should land back on the Daily Log with the panel populated, not on a blank page or a JSON blob.

### 2. The right day, in your timezone

**Check:** the events shown are today's, in your own timezone. Then move the Daily Log's date back a day and confirm the panel follows it.

**The one worth doing deliberately:** if your profile timezone differs from your computer's, check an event near midnight. An event at 11pm should appear on the day it is in *your profile's* zone. This is the check most likely to find something.

### 3. What is shown and what is not

**Check:** timed meetings appear with their real durations. An all-day event does not appear at all. An event you declined does not appear. An event you have not answered does.

### 4. Import one

**UI:** click an event.

**Check:** the entry form fills with the event's title as the note and its duration as the time — a 90-minute meeting reads 1h 30m. If you have logged that title before, the client and category are pre-filled too. Change anything you like, then Save.

**Verify it is an ordinary entry** — nothing about it should be special:
```sql
SELECT id, local_work_date, minutes, note, entry_method, role_snapshot,
       derived_billable, effective_billable, source_system
  FROM time_entry
 WHERE profile_id = :profileId AND local_work_date = ':today'
 ORDER BY id DESC LIMIT 1;
```
Expect `entry_method = 'manual'` and `source_system = 'argos'`, with role and rates snapshotted. A calendar-imported entry is a hand-entered entry; the calendar only filled the form in (D4).

### 5. The memory

**UI:** click the same recurring event on a different day.

**Check:** the client and category come back pre-filled from last time. Then change the client on one, save it, and import the same event again — the new suggestion should follow the change, not the original.

**Worth trying:** an event whose title matches something in the imported Harvest history. It should pre-fill from that, having never been logged in Argos — that is D3 working retroactively.

### 6. Already-logged marking

**Check:** after importing an event, it is marked as logged in the panel rather than disappearing. Click it again — you should be able to log it twice deliberately, because a meeting really can happen twice, but it should be obvious you are doing so.

### 7. Disconnect, and degrade

**UI:** disconnect.

**Check:** the panel returns to offering Connect, and **the Daily Log still works normally** — entry, timer, editing, everything. The calendar is an accelerator; nothing depends on it (I5).

**Then leave it disconnected and reload.** Still fine. The failure the walkthrough is really looking for is a calendar problem taking the whole screen down with it.

---

## 7a. Walkthrough outcome

*To be filled in after the owner runs it — verified versus skipped, honestly, in the style of Phase 3's §6a, Phase 4's §13a and Phase 5's §8a.*
