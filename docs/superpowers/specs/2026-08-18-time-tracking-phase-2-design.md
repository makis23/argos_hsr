# Argos Time Tracking — Phase 2 (Entry Workflow) Design

**Status:** Design agreed 2026-08-18. Awaiting project-owner review before an implementation plan is written.
**Parent spec:** `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md` — the binding authority. This document resolves what §4 left open and records three deliberate amendments to it.
**Requirements:** v1.1, Confluence page 828702761. Phase 2 covers **AC-1 through AC-6**.
**Branch:** `feature/time-tracking-phase-2`, off `feature/time-tracking-phase-1b`.

---

## 1. Scope

Phase 2 delivers the entry workflow end to end: manual entry, edit and delete, the persistent timer, duration validation, automatic billability derivation, the audited admin billability override, recent selections, and a Daily Log screen that makes AC-1 through AC-5 demonstrable rather than merely endpoint-testable.

**In scope**

- `POST`/`PATCH`/`DELETE` `/api/time/entries`, and the daily-log read.
- Timer start, stop, discard, and read.
- The billability override, set and cleared, both with a mandatory reason.
- `touchWeek` in full, including the two branches Phase 2 cannot yet reach.
- A Daily Log feature in the client time module.

**Out of scope** — Phase 3 and later: submission, resubmission, the outstanding-weeks dashboard, payment batches and the payment-lock *transition* (Phase 2 only *enforces* an already-locked week), all six report views, CSV export, and the Harvest importer.

**No DDL.** Every table Phase 2 reads or writes already exists; `apps/server/scripts/verify-time-schema.ts` covers `time_entry`, `time_timer`, `timesheet_week` and `time_audit_event`. Phase 2 adds no column and no table.

---

## 2. What Phase 2 reuses

Phase 0 produced tested pure logic and Phase 1b produced the write conventions. Phase 2 imports both and reimplements neither.

| From | Used for |
|---|---|
| `services/weeks.ts` — `weekStartFor` | The Monday of an entry's week, for `touchWeek` and the daily-log status join |
| `services/timer.ts` — `splitTimerSpan`, `localDateIn`, `MAX_TIMER_MINUTES` | Midnight splitting (TM-06) and the runaway-timer bound |
| `services/rates.ts` — `resolveRateFor` | Rate resolution at entry-write time (see §3.2) |
| `services/billability.ts` — `deriveBillable`, `defaultBillableFor` | BL-02, BL-03. `effectiveBillable` has no Phase 2 caller: at create the effective value *is* the derived one, the override endpoint writes its value directly, and an update either clears the override or leaves the stored value untouched |
| `services/validation.ts` — `checkDailyCap`, `isLongEntry` | TE-09 and the per-entry read-time TE-10 flag. `isHighWeek` is week-level and waits for Phase 3's submission view |
| `services/duration.ts` — `toMinutes` | The entry form's hours-and-minutes input to stored minutes (ME-01, ME-04). `toDecimalHours` stays unused until Phase 4's export |
| `services/rowMappers.ts` — `toLocalDate`, `mapRateRow` | DATE and DECIMAL column mapping |
| `services/writeErrors.ts` — `classifyWriteError`, `ValidationError`, `NotFoundError`, `ConflictError` | Every controller's error path |
| `services/transactions.ts` — `rollbackAndRethrow` | Every transactional write |
| `services/auditWriter.ts` — `writeAuditEvent` | Every audit event, joining the caller's transaction |

`categoryWrites.ts` and `profileWrites.ts` are the shape every new transactional write follows: acquire, begin, read with `FOR UPDATE` where the read will be audited as a prior value, write, audit on the same connection, commit, `rollbackAndRethrow` on error, `release` in `finally`.

**One change to a Phase 0 file.** `MAX_TIMER_MINUTES` is currently a private `const` in `timer.ts`. The runaway-timer path must detect an over-long span *before* `splitTimerSpan` throws, because the alternative — classifying the failure by matching its message text — is exactly the fragility `writeErrors.ts` was built to avoid. Phase 2 adds `export` to that one declaration and changes nothing else in the file.

---

## 3. The three things Phase 2 must not get wrong

Restated because they are load-bearing, each with the mechanism that satisfies it.

### 3.1 The entry write path must lock the rate row it snapshots

The doc comment on `deleteRate` in `services/rateWrites.ts` states the obligation: without a matching lock taken by the entry-write path, `deleteRate`'s own `FOR UPDATE` is worthless, because MySQL row locks block only conflicting *lockers* of the locked row — not an unlocked `SELECT`, and not an `INSERT` into `time_entry`. A costed entry could then outlive the rate row it snapshotted.

Phase 2 discharges it by locking the whole candidate set inside the entry transaction:

```sql
SELECT id, profile_id, effective_from, role_name,
       expected_weekly_hours, cost_rate, billable_rate
  FROM time_profile_rate
 WHERE profile_id = ? AND effective_from <= ?
   FOR UPDATE
```

An empty result is a hard `ValidationError` — never a substituted default, per `resolveRateFor`'s own contract. A concurrent `deleteRate` of the winning row now blocks on this transaction, and because the *set* is locked rather than one pre-chosen row, a row that vanished before this read simply is not in the set: the resolution re-runs over what actually exists, which is what "treat a vanished row as a signal to re-resolve" means in practice.

### 3.2 The greatest-effective-date rule has one production home

**`resolveRateFor` in `services/rates.ts` is the owner for the entry write path**, and Phase 2 is its first production caller. The locked rows above are mapped through `mapRateRow` and handed to it, so the rule is never expressed in SQL and no third copy appears.

`pickLatestRateRow` in `services/rateSelection.ts` remains the owner for the profiles read, for the reason its own doc comment gives: a cost-omitted view cannot satisfy `TimeProfileRate`'s required `costRate`/`billableRate`. Phase 2 adds a cross-reference to both doc comments naming the other. **If the rule ever moves, both change together.**

### 3.3 An unsubmitted week has no row

Open is the absence of a `timesheet_week` row. Two places in Phase 2 must therefore `LEFT JOIN` and coalesce:

- `readWeekStatus` — no row is a legitimate `open`, not a `NotFoundError`.
- The daily-log read, which needs each entry's week status to decide `canEdit`:

```sql
LEFT JOIN timesheet_week tw
       ON tw.profile_id = te.profile_id
      AND tw.week_start_date = DATE_SUB(te.local_work_date,
                                        INTERVAL WEEKDAY(te.local_work_date) DAY)
...
COALESCE(tw.status, 'open') AS week_status
```

An inner join here would silently hide every entry in an unsubmitted week — that is, almost all of them. Both sites carry a comment saying so.

---

## 4. Decisions this phase makes

Each was open in §4 of the parent spec, or arose from it. Numbering continues the parent's §13.

| # | Question | Decision |
|---|---|---|
| 25 | What does a timer do across a server restart? | Nothing — it is a `time_timer` row plus `started_at_utc`, so TM-03 needs no work. The real gap was the **forgotten** timer: a span over `MAX_TIMER_MINUTES` (31 days) makes `splitTimerSpan` throw, leaving the timer un-stoppable. Phase 2 adds `DELETE /timer` (discard, audited, writes no entry) and a confirmation step on a long stop. **The confirmation threshold is 24 hours, not the 31-day bound** — a timer forgotten over a weekend is the case that actually happens, and a 409 that only fires after a month would never see it. Over 24 hours the member confirms the split as-is, corrects the duration, or discards; over 31 days confirm-as-is is unavailable because `splitTimerSpan` cannot produce the segments, leaving correct or discard. No cron, no fabricated hours, member never stuck |
| 26 | What does "flagged" mean for a timer stop over the 24-hour daily cap? | **Derived at read time**, like every other TE-10 flag: the day's `SUM(minutes) > 1440` *is* the flag. No column, no DDL, and no stored flag to go stale when an entry is later edited |
| 27 | What does a midnight-split stop do when one of its dates is unwritable? | **Writes what it can.** Segments in `payment_locked` weeks are set aside; the rest are written. The dropped dates and minutes go into a `timer.stop_partial` audit event, so the hours survive outside the HTTP response. All of it still commits in one transaction — skipping a date is not the same as a partial commit |
| 28 | What happens on an entry against a client with no `time_entity_config` row? | **The row is auto-created** from `entity_type` via `defaultBillableFor`, attributed to the actor, with a distinct `entity_config.autocreate` audit action. This is one of the two outcomes `entityConfig.ts` permits ("either fail or cause a config row to be created"); it is never the silent derivation that file forbids. Because the table has no column distinguishing an admin's choice from an entry's side effect, the Setup screen surfaces these rows as needing review — the audit trail is the only place that distinction lives |
| 29 | How is the caller's profile resolved? | **Server-side, own profile only.** `profile_id` is never accepted from a request body. §7 gives `POST /entries` the bare `access` capability with no `canEditOthersTime` alternative, and TE-01 links every entry to the *authenticated* member. No profile, or an inactive one, is a `ConflictError` naming the gap. Admin-on-behalf work stays on `PATCH`/`DELETE`, where §7 puts it |
| 30 | Can a member see cost data on their own entries? | **No.** Requirements §4.2 restricts cost rates and amounts from all team members, and a `time_entry` carries `cost_rate_snapshot` and `billable_rate_snapshot`. Cost columns are omitted from the SELECT clause when `canViewCost` is false rather than blanked afterwards, following `mapRateViewRow` — an unauthorized response cannot carry a cost key even by accident |
| 31 | Which snapshots does an edit re-resolve? | Rates re-resolve **only** when `local_work_date` changes (amendment A). Billability is **always** re-derived, because it derives from client and category rather than from the rate table |
| 32 | What happens to an existing override when the entry's client or category changes? | **Cleared** — value, reason, actor and timestamp — because the override was a judgment about a combination the entry no longer has. The audit event records the clearing and why. An admin who still wants it re-applies it against the new combination |
| 33 | How is an override undone? | `DELETE /entries/:id/billability-override`, with its own mandatory reason. Without it, undoing means posting an override equal to the derived value, leaving the entry permanently carrying override metadata that reports cannot distinguish from a live override |
| 34 | Where does the leave to StatBid entity assignment live? | **The server coerces**, so decision 12 holds however the endpoint is reached; the UI locks the entity dropdown to StatBid when a leave type is selected so the coercion is never a surprise. `resolveInternalEntity` reads `clients WHERE entity_type = 'internal'`; anything other than exactly one row is a hard error, not a silent pick |
| 35 | Does starting a timer write an audit event? | **No.** The `time_timer` row *is* the visible state and nothing is destroyed. Discard and partial-stop do write events, because they destroy state that would otherwise leave no trace — the same reasoning `deleteRate` applies to its own prior value |

---

## 5. Amendments to the parent spec

Three, each recorded so it does not later read as an oversight. All are additive to `2026-08-16-argos-time-tracking-design.md` and should be folded into it when Phase 2 merges.

### Amendment A — §4.6, snapshot freezing, narrowed

§4.6 currently reads "Edits never re-resolve snapshots — the frozen role and rates stay frozen." §13 decision 5 says the applicable rate is the one effective for `local_work_date`. The two agree until the date is edited: moving a July entry to August under §4.6 leaves it carrying a July rate that decision 5 says was never correct for August.

**Amended:** *edits never re-resolve snapshots, except a change to `local_work_date`, which re-resolves for the new date under the same `FOR UPDATE` lock a create takes.* The stored snapshot then always matches the stored date, so no entry can carry a rate that was never in effect on it — which is what Phase 4's labor-cost reporting depends on. The audit event carries both snapshots.

Rejected alternative: make the date non-editable. It preserves both rules untouched, but a mistyped date is the most common correction there is, and forcing delete-and-recreate for it produces a new entry id and two audit events for what the member experiences as fixing a typo.

### Amendment B — §4.6, `touchWeek` on a billability override

§4.6 says every mutation calls `touchWeek`. **An override rejects on `payment_locked` but does not flip `submitted` to `resubmission_required`.**

Two reasons. First, §5.5 excludes resubmission-required weeks from payment preparation, so flipping would let an admin's billability correction silently pull a week out of payroll and delay someone's pay. Second, submission is the member's acknowledgement that *hours and leave* are complete (Requirements §6); an override changes neither, so there is nothing for the member to re-acknowledge.

### Amendment C — §7, three endpoints added

`DELETE /timer` (decision 25), `DELETE /entries/:id/billability-override` (decision 33), and `GET /entries/recents` (TE-07, which §4.1 requires but §7 never gave a route).

---

## 6. Architecture

### 6.1 The pure/thin seam

There is no test database and no component test framework, and `vi.mock` is banned. `config/env.ts` calls `process.exit(1)` at import time, so any file reaching `config/database` transitively kills a vitest run. The seam is therefore not a style preference — it decides what can be tested at all.

Phase 2 follows the plan-then-execute shape the module already uses (`rateRules.ts` against `rateWrites.ts`, `categoryUpdateClause.ts` against `categoryWrites.ts`):

| File | Kind | Responsibility |
|---|---|---|
| `services/entryPlan.ts` | **pure** | Every entry rule. Takes what has already been read — profile, category, entity config, the locked rate rows, the date's existing minutes — and returns an `EntryPlan`: coerced entity, snapshots, `derivedBillable`, `effectiveBillable`, the cap verdict, and whether that verdict rejects or flags. Week status is deliberately *not* an input: `touchWeek` throws before the planner runs and the stop path filters before it, so the planner can never see a locked week |
| `services/entryRules.ts` | **pure** | Request-level rules for both entry and timer writes: required fields, `minutes` bounds, reason trimming and length, `LocalDate` shape, and `decideTimerStop` with its `TIMER_CONFIRM_MINUTES` threshold. `decideTimerStop` lives here rather than in a file of its own for the same reason `readTimer` does not get one |
| `services/weekTouchRules.ts` | **pure** | `decideWeekTouch(status)` returning `'none' \| 'flip' \| 'reject'` — the three-branch rule itself, so it has a real test rather than living inside a file no test can import |
| `services/entryWrites.ts` | thin SQL | `createEntry`, `updateEntry`, `deleteEntry`, `setBillabilityOverride`, `clearBillabilityOverride` |
| `services/entryReads.ts` | thin SQL | The daily-log read and `listRecentCombos` |
| `services/timerWrites.ts` | thin SQL | `startTimer`, `stopTimer`, `discardTimer`, `readTimer` |
| `services/weekStatus.ts` | thin SQL | `readWeekStatus`, `touchWeek` |

Three functions that would each have justified a file of their own instead join the file that already owns their table: `resolveOwnProfile` goes into `profiles.ts`, `resolveInternalEntity` into `entityConfig.ts`, and `readTimer` into `timerWrites.ts`. The precedent is `rateWrites.ts`, which already holds the read `listRates` beside its writes. Both take the caller's `PoolConnection` where they run inside a transaction, the way `writeAuditEvent` does.

`entryPlan.test.ts` and `entryRules.test.ts` are real unit tests importing nothing that reaches `config/database`. The thin SQL layers are verified by build, typecheck and the manual walkthrough in §11 — the same standard Phase 1b's write services were held to.

### 6.2 Lock order

Every Phase 2 path acquires locks in one fixed order, so no two paths can deadlock against each other. Non-locking reads (profile, category, client) happen before any of it.

```
time_entity_config  ->  timesheet_week  ->  time_profile_rate  ->  time_entry (date range)
```

Where a path touches two weeks (an entry whose date moves), they are locked in date order.

### 6.3 `weekStatus.ts` — one rule, two shapes of caller

The payment-lock rule must live in one place, but the timer stop needs to *report* an unwritable week where every other path needs to *throw*. Rather than an options flag, the file exposes two primitives and one composition:

```ts
readWeekStatus(conn, profileId, weekStart): TimesheetWeekStatus   // 'open' when no row
touchWeek(conn, profileId, localWorkDate, actorUserId): void      // reads, decides, acts; throws on payment_locked
```

`touchWeek` is what `createEntry`, `updateEntry`, `deleteEntry` and the override paths call. `stopTimer` calls `readWeekStatus` first, to decide which segments to set aside, then plain `touchWeek` for each segment it does write — the second read is free, because the transaction already holds that row's lock. A third primitive taking a caller-supplied status was considered and cut: it saves nothing and its only distinctive capability is to be passed a stale value.

The branch decision itself is not in this file. `decideWeekTouch(status)` in the pure `weekTouchRules.ts` returns `'none'` for a missing row or `resubmission_required`, `'flip'` for `submitted`, and `'reject'` for `payment_locked`; `touchWeek` only executes that verdict. That split is what gives the rule a real unit test — `weekStatus.ts` imports `config/database` and so can never be imported by one.

All three branches are built now, even though in Phase 2 nothing can submit or lock a week yet. Two are correct but unreachable until Phase 3, which is cheap to write today and impossible to retrofit safely under live writes later.

---

## 7. The write paths

### 7.1 `createEntry`

One transaction. Steps 2–8 are the pure planner's; the rest is `entryWrites.ts`.

1. **Profile** — `resolveOwnProfile`. No row or `is_active = 0` gives a `ConflictError` naming the gap.
2. **Category** — absent gives `NotFoundError`; `is_selectable = 0` gives `ValidationError`, enforced server-side and not merely by omitting the option from the dropdown (AC-15).
3. **Leave coercion** — `category_type = 'leave'` replaces the supplied `clientRecordId` with `resolveInternalEntity(conn)`.
4. **Entity config** — `clients LEFT JOIN time_entity_config`. A missing row is inserted from `defaultBillableFor(entity_type)` with `updated_by = actorUserId` plus an `entity_config.autocreate` event. A concurrent creator's `ER_DUP_ENTRY` re-reads instead, so the event appears only when this transaction really created the row.
5. **`touchWeek`** — `payment_locked` gives a `ConflictError` (TS-10).
6. **Rate** — the locked candidate set of §3.1 through `resolveRateFor`. Null gives a `ValidationError`.
7. **Daily cap** — `SELECT id, minutes FROM time_entry WHERE profile_id = ? AND local_work_date = ? FOR UPDATE`, summed in JS. Selecting the *rows* rather than `SUM()` is deliberate: next-key locks on `idx_te_profile_date` cover the gap, which is the only thing that stops a concurrent insert for the same date. An aggregate would lock the rows that exist and let a new one slip in beside them. Then `checkDailyCap` — a `manual` entry over the cap is a `ValidationError` stating the overage; a `timer` entry proceeds, with the flag derived at read time (decision 26).
8. **Billability** — `deriveBillable(categoryType, entityDefaultBillable)`; `effective_billable` equals it. Overrides only ever arrive through their own endpoint.
9. **`INSERT`**, then an `entry.create` audit event, then commit. The response is the same `EntryView` the daily-log read produces, cost-gated identically.

### 7.2 `updateEntry`

Lock the entry `FOR UPDATE` (`NotFoundError` if absent), authorize (own or `canEditOthersTime`), then in lock order: `touchWeek` on the old week and, when the date changed, the new one too — either can be locked and both change. Billability is always re-derived from the resulting client and category; an existing override is cleared when client or category changed (decision 32), with the reason recorded in the audit event. The rate re-resolves only when `local_work_date` changed (amendment A), under the same lock a create takes. The daily cap is re-checked for the target date excluding this entry, so its own old value is not counted twice. `entry.update` audits the full prior and new rows.

Editable: `clientRecordId`, `categoryId`, `localWorkDate`, `minutes`, `note`. Not editable here: any snapshot column directly, `entry_method`, the `source_*` columns, and the override columns.

### 7.3 `deleteEntry`

Lock, authorize, `touchWeek`, `DELETE`, and an `entry.delete` event whose `prior_value` is the **full** row. Deletes are hard deletes, so that payload is the only surviving record of the entry — the same standard `deleteRate` holds itself to.

### 7.4 The billability override

`POST /entries/:id/billability-override` with `{ effectiveBillable, reason }` and `DELETE` of the same path with `{ reason }`, both gated on `canOverrideBillability`. The reason is trimmed, required non-empty, and capped at 500 to match both `time_entry.billability_override_reason` and `MAX_AUDIT_REASON_LENGTH`.

`POST` writes `effective_billable`, `billability_override_reason`, `billability_override_by` and `billability_override_at`, and a `billability.override` event. `DELETE` returns `effective_billable` to `derived_billable`, nulls the four override columns, and writes `billability.clear`. Both populate `time_audit_event.reason`.

**These are the first two events in the module to use that column.** All seven existing audit actions pass `null`, so the trail today answers who, from what and to what, but never why. BL-04 is the first place a reason genuinely matters, so Phase 2 establishes the pattern the rest of the module copies: the reason is validated by `entryRules.ts` before any transaction opens, stored on the record where the record has a column for it, and always written to the audit event.

### 7.5 The timer

**`startTimer`** — resolve the profile, validate the category is selectable, coerce a leave category to the internal entity *at start* so the stored row already carries the right entity and stop never re-decides. `INSERT` into `time_timer`; the primary key on `profile_id` means `ER_DUP_ENTRY` *is* the TM-02 enforcement, surfaced as a `ConflictError`. No audit event (decision 35).

**`stopTimer(actorUserId, correctedMinutes?)`** — one transaction:

- `time_timer ... FOR UPDATE`; no row gives a `NotFoundError`.
- **Both instants are read as explicit UTC strings**, not as driver-parsed Dates: `DATE_FORMAT(started_at_utc, '%Y-%m-%dT%H:%i:%sZ')` and the same over `UTC_TIMESTAMP()`, parsed with `new Date(iso)`. `config/database.ts` sets neither `timezone` nor `dateStrings`, so mysql2 parses a DATETIME as if it were in the Node process's local zone: a stored 03:00 UTC becomes a Date *meaning* 03:00 local. Handing that to `localDateIn` would put the split on the wrong local day wherever the server is not UTC. Taking the stop instant from the database clock rather than `Date.now()` also makes it agree with `occurred_at_utc` and stops a skewed app server producing a negative span. This is a **fourth date substrate** in the module and gets the same `SUBSTRATE:` comment the other three carry (`weeks.ts`, `rowMappers.ts`, `localToday.ts`).
- The span goes to the pure `decideTimerStop(spanMinutes, { confirm, correctedMinutes })`, which returns one of four verdicts:
  - **`split`** — under `TIMER_CONFIRM_MINUTES` (1440). The normal path.
  - **`needsConfirm`** — over 24 hours with neither `confirm` nor `correctedMinutes`. A `ConflictError` carrying `elapsedMinutes` and the segment preview, which the UI renders as confirm / correct / discard. Over `MAX_TIMER_MINUTES` the preview is absent and confirm is refused, because `splitTimerSpan` cannot produce the segments.
  - **`corrected`** — `correctedMinutes` supplied (1–1440). One segment on the start's local date, still `entry_method = 'timer'`.
  - **`confirmed`** — `confirm: true` under the 31-day bound. Proceeds to the normal split.
- On `split` or `confirmed`, `splitTimerSpan(startUtc, endUtc, profile.timezone)`. Each distinct week's status is read once via `readWeekStatus`; segments in `payment_locked` weeks are set aside, and the rest run the §7.1 core with `entry_method = 'timer'` — so a cap breach saves and flags rather than rejecting.
- `DELETE` the timer row. If anything was set aside, a `timer.stop_partial` event records each dropped date and its minutes with a reason (decision 27).
- Commit. Response: `{ entries, skipped }`.

**`discardTimer`** — `FOR UPDATE`, `DELETE`, and a `timer.discard` event whose `prior_value` is the timer row plus its elapsed minutes at discard. That payload is the only surviving record of the timer.

---

## 8. The read paths

`GET /entries?date=&profileId=` returns the day's entries and the day total. `profileId` defaults to the caller's own profile; any profile is viewable, because all time is visible (§7, TE-03, AC-6). Per entry: `canEdit` is (own or `canEditOthersTime`) and the week is not `payment_locked`, plus the read-derived TE-10 flags (`isLongEntry`, and the day-total-over-cap flag of decision 26). Cost columns are absent from the SELECT clause entirely without `canViewCost` (decision 30). The week status comes from the `LEFT JOIN` and `COALESCE` of §3.3.

`GET /entries/recents` — the caller's top 8 client and category pairs by frequency over the last 30 days (TE-07), derived on each request with nothing stored (§13 decision 9).

`GET /timer` — the running timer with `elapsedMinutes`, or `null`.

---

## 9. API surface

New routes in `apps/server/src/modules/time/routes.ts`, all under `/api/time` behind `attachTimeCapabilities`. Each handler re-checks its capability rather than trusting the mount point, as every existing handler does.

| Method | Route | Capability |
|---|---|---|
| `GET` | `/entries?date=&profileId=` | `canViewTime`; cost columns gated by `canViewCost` |
| `POST` | `/entries` | `canViewTime` (own profile, server-resolved) |
| `PATCH` | `/entries/:id` | `canViewTime` for own; `canEditOthersTime` for anyone else's |
| `DELETE` | `/entries/:id` | same as `PATCH` |
| `GET` | `/entries/recents` | `canViewTime` |
| `POST` | `/entries/:id/billability-override` | `canOverrideBillability` |
| `DELETE` | `/entries/:id/billability-override` | `canOverrideBillability` |
| `GET` | `/timer` | `canViewTime` |
| `POST` | `/timer/start` | `canViewTime` |
| `POST` | `/timer/stop` | `canViewTime` |
| `DELETE` | `/timer` | `canViewTime` |

Route ordering note: `/entries/recents` is registered before `/entries/:id` so the literal segment is not captured as an id.

Every write handler funnels its error through `classifyWriteError`, so a `ValidationError` is 400, a `NotFoundError` 404, a `ConflictError` 409 with its message forwarded verbatim, and anything unrecognised collapses to the fixed 500 message with the real text logged server-side. The runaway-timer 409 is the one response that carries a structured payload alongside its message (`elapsedMinutes`), because the UI needs the number to offer the correction.

### 9.1 Types

All in `packages/types/src/time/index.ts`: `EntryCreateInput`, `EntryUpdateInput`, `EntryView`, `RecentCombo`, `TimerView`, `TimerStartInput`, `TimerStopInput` (`confirm`, `correctedMinutes`), `TimerStopResult`, `TimerStopVerdict`, `SkippedSegment`, `BillabilityOverrideInput`, `BillabilityClearInput`, `EntryPlan`, `TimesheetWeekStatus`, and the audit action union extended with the new actions. Cost keys on `EntryView` are optional for the same reason `ProfileRateView`'s are — their presence reflects whether the columns were selected, not whether they were blanked.

**`pnpm --filter @argos/types build` must run before the server or client build** after any change here.

### 9.2 Audit actions added

`entry.create`, `entry.update`, `entry.delete`, `billability.override`, `billability.clear`, `timer.discard`, `timer.stop_partial`, `entity_config.autocreate`, and `week.resubmit` (written by `touchWeek`, first reachable in Phase 3).

`TimeAuditEventInput.recordType` is a closed union of four table names today; it gains `'time_entry'`, `'time_timer'` and `'timesheet_week'`. Both unions being closed is deliberate — a new action or record type that skips this file is a compile error, not a silently accepted string.

---

## 10. Frontend

A new Daily Log feature in `apps/client/src/modules/time/`, registered in `module.tsx` ahead of Setup and Profiles.

| File | Responsibility |
|---|---|
| `daily/DailyLog.tsx` | Date navigation defaulting to today in the profile's timezone (ME-02), the day's list and total, the empty state for a member with no profile |
| `daily/EntryForm.tsx` | The two dropdowns, hours-and-minutes duration, optional note. Locks the entity dropdown to StatBid when a leave category is selected (decision 34) |
| `daily/ComboSelect.tsx` | The fully browsable type-to-search list with pinned recents above the full list (§4.1, TE-07). Lives in the module's own folder — **not** `shared/` |
| `daily/EntryRow.tsx` | One entry, with edit and delete, exception-flag badges, and the override affordance for an admin |
| `daily/TimerBar.tsx` | Start, stop, discard, live elapsed rendered from server state; the long-stop dialog showing the segment preview with confirm, correct and discard |
| `daily/BillabilityOverrideDialog.tsx` | The override, with its mandatory reason and the clear action |

Both themes via `ThemeContext`, tokens from `docs/DesignSystem.txt`, and focus rings on every control to match the Phase 1b commits. Unconfigured clients are *not* hidden or disabled — decision 28 auto-creates their config row — but a client whose config row was auto-created shows as needing review on the Setup screen, since the row itself cannot say.

---

## 11. Verification

Per the environment's constraints: pure logic is unit tested, thin SQL layers are verified by build plus manual walkthrough, and `vi.mock` is not used anywhere — if a test appears to need one, the file boundary is wrong.

1. `pnpm --filter @argos/server test` — `entryPlan.test.ts`, `entryRules.test.ts` and `weekTouchRules.test.ts`. Coverage: leave coercion, the `is_selectable` refusal, billability derivation across all three entity types, the manual-rejects/timer-flags cap split, the cap edge at exactly 1440, an absent rate row, override clearing on a client or category change, reason trimming and the 500-character bound, all four `decideWeekTouch` inputs including the missing row, and every `decideTimerStop` verdict including the 1440 boundary and the confirm refused above 31 days.
2. `pnpm --filter @argos/types build`, then `pnpm --filter @argos/server typecheck` **and** `build` — vitest transpiles without typechecking and `tsconfig` excludes tests and scripts, so neither alone is sufficient.
3. `pnpm --filter @argos/client build`.
4. `pnpm dev` and the manual walkthrough of §11.1.

### 11.1 Manual walkthrough — run 2026-08-18, outcome recorded

**These steps write to production.** There is one database, `argos-31415:us-west2:argos-db` via the Cloud SQL proxy on 127.0.0.1:3307, and there is no dev copy.

Run on 2026-08-18 with the project owner driving the UI and every result verified server-side by read-only query rather than by looking at the screen. Two prerequisites had to be met first, and neither was part of Phase 2: `time_profile` and `time_profile_rate` were both empty, so every entry path failed at `resolveOwnProfile`. 29 profiles and 29 rate rows were prepopulated through the Phase 1b `createProfile`/`addRate` services, rates effective 2026-08-01.

#### Verified

| # | Step | What the database showed |
|---|---|---|
| 1 | Manual entry against an external client | `role_snapshot` Strategist, `cost_rate_snapshot` 58.00, `billable_rate_snapshot` 200.00 — resolved for the work date, not for today. `derived_billable` 1, `week_monday` correctly derived, `week_status` coalesced to `open` with no `timesheet_week` row present |
| 2 | Leave category with the entity set elsewhere | Landed on StatBid (`record_id` 323, `entity_type` internal) regardless of what was sent; `derived_billable` 0. `billable_rate_snapshot` still 200.00 — the rate is frozen on every entry and it is the *amount* that is suppressed |
| 3 | Manual entry over the 24-hour daily cap | Rejected naming the exact overage (600 existing + 1410 proposed = 570 over 1440). No row written, no audit event, and the member's typed duration survived the rejection |
| 4 | Timer across reload, logout and login | Still running with elapsed continuing. Structural rather than lucky: the timer is a `time_timer` row plus `started_at_utc`, and the browser recomputes elapsed locally, so nothing client-side *can* fail to survive |
| 6 | Discard a timer | Timer row gone, **no entry created**, and `timer.discard` captured the full prior row plus `elapsedMinutes` — the span cannot be recomputed once its end no longer exists |
| 10 | Override billability, then clear it | Two events, **both carrying a populated `reason`** — the first in this module to do so. `derived_billable` stayed 1 throughout while `effective_billable` went 1 → 0 → 1, and all four override columns returned to NULL |

#### Unnecessary — the step tested something the design prevents from happening

| # | Step | Why it is not run |
|---|---|---|
| 5 | Start a second timer, expect a 409 | Not reachable through the UI, and correctly so: `TimerBar` hides the start control while a timer runs (`canStartTimer={timer === null}`), so the UI prevents the mistake rather than letting a member make it. The refusal is enforced by `PRIMARY KEY (profile_id)` on `time_timer`, not by an application check, so it cannot be forgotten — but the 409 is only reachable by a direct API caller. **The original step assumed the button stayed available; that was a defect in the step, not the feature.** |
| 12 | `entity_config.autocreate` fires exactly once | Unreachable without manufacturing the precondition. Phase 1 seeded a `time_entity_config` row for all 102 clients, so no unconfigured client exists, and creating one means deleting a config row — a destructive change to real billability policy. The code path is exercised only when a client is added after that seeder last ran. |

#### Unverified — real gaps, left open deliberately

| # | Step | What it would need |
|---|---|---|
| 7 | Timer spanning local midnight | A timer that genuinely crosses midnight, or back-dating `started_at_utc` directly in production. `splitTimerSpan` has unit tests covering the split arithmetic including DST in both directions; what is unverified is the SQL path that writes one entry per segment |
| 8 | Timer stop over 24 hours | A timer left running over a day. `decideTimerStop`'s five verdicts are unit tested at their boundaries; the 409 payload, the segment preview and the corrected-duration write are not |
| 9 | Edit a date across a rate boundary | A second `time_profile_rate` row for some profile. Only worth adding when it reflects a real rate change — Phase 1b deliberately creates one row per person at go-live |
| 11 | No cost data for a non-admin | A non-admin login. Note this is now specifically about the **API response**, not the screen: the Daily Log no longer displays cost to anyone (see §10). `entryColumnsFor` decides the column list before any row is read, so the guarantee is structural, but it is untested against a real unprivileged session |

#### Defects the walkthrough found

Four, three of which no unit test would have surfaced:

1. **Date navigation snapped back to today**, making every past date unreachable and defeating half of ME-03. A stale closure: `refresh` captured `date` from the render that created it, so navigating set the new date and the refresh that followed reloaded the old one over the top. The server was correct and all 379 tests passed while the screen could not do the thing. Fixed by mirroring the displayed date into a ref and taking navigation out of the mutation path.
2. **The Daily Log displayed labor cost** to any caller with `canViewCost`. Removed at the owner's decision — the daily log is a member's own entry surface, and cost belongs in the Phase 4 reporting views where it is the subject.
3. **The daily-cap message started lowercase**, reading as a fragment beside every other message in the module. Fixed.
4. **Step 5 was untestable as written** — recorded above.

## 12. Risks

| Risk | Mitigation |
|---|---|
| The gap lock in §7.1 step 7 depends on `idx_te_profile_date` being used for that predicate | Confirm with `EXPLAIN` during the walkthrough; the index exists and the predicate is its exact prefix |
| The timestamp substrate of §7.5 is the module's fourth, and mixing them has bitten this repo three times | Explicit UTC strings from `DATE_FORMAT`, never driver-parsed Dates, with a `SUBSTRATE:` comment naming the other three |
| Two unreachable `touchWeek` branches ship untested against real data | `decideWeekTouch` is unit tested for all four inputs; Phase 3 exercises the SQL for real the moment submission and the payment lock exist |
| `timer.stop_partial` is only reachable once a week can be payment-locked, which Phase 3 delivers | The code path is written and unit tested now; added to the Phase 3 walkthrough rather than this one |
| Auto-created config rows accumulate unreviewed | The Setup screen surfaces them; the audit action makes them queryable |

---

## 13. Follow-up work this phase surfaced

Not Phase 2's scope, recorded so it is not lost.

| Item | Note |
|---|---|
| ~~Timezone auto-detection~~ **BUILT** | Detect-and-prompt shipped on this branch: the Daily Log compares the browser's zone against the profile's and offers a one-click correction, self-service via `PATCH /profile/timezone`. Deliberately a prompt rather than a silent update — the field decides which Monday-to-Sunday week a member's hours land in, and moving it under someone who is travelling or on a VPN is worse than asking. Located in the time module, not at sign-in, so `passport.ts` and `authService.ts` stay untouched. Still true that a correction does not move entries already written, which is why the prompt appears on the entry screen itself |
| ~~`is_paid_hourly` needs review~~ **CONFIRMED CORRECT** | Seeded from the Harvest export's `Employee` column inverted (Employee=No → paid hourly), giving 21 true and 8 false. The project owner confirmed on 2026-08-18 that this mapping is correct as seeded. No change needed; Phase 4's payment preparation can rely on it |
| **Six profiles have no Argos user** | vishves, kyno, allie, kyryl, jamie, faisal exist as history-only profiles (`user_id` NULL). They cannot log in or record new time until accounts are created and linked. The Phase 5 Harvest import needs a profile for every person in the export |
| **Client ESLint cannot run** | `apps/client/eslint.config.js` imports `globals`, absent from the client's dependencies, since commit 544bc9b7. No client file in the repo can be linted |
| **`apps/client` has no typecheck script** | Its `build` is bare `vite build`, so esbuild strips types without checking them. A scoped `tsc --noEmit -p tsconfig.json 2>&1 \| grep "modules/time"` was used as the gate throughout this phase and caught a real type error the build would have shipped. A whole-project typecheck currently fails on pre-existing errors in `dev-tools`, `sem/pivot-table` and `sem-budgets` |
| **The development database credential is a superuser** | `ArgosCredentialsDevelopment` connects as `ruben-pc`, holding `ALL PRIVILEGES ... WITH GRANT OPTION` on `*.*` — including `DROP`, `SHUTDOWN` and `CREATE USER` — against the only copy of production data. Any local `pnpm dev` has that authority. Separately, a stale password for another person's account (`aalishan`) sits in `apps/server/.env` |
| **Two walkthrough entries remain in production** | Entry 1 (Weaver / SEM Module, 2h) and entry 2 (StatBid / MHD, 8h), both dated 2026-08-18 on Andrew Flicker's profile, plus their audit events. Delete them through the Daily Log if they are not real time — the audit trail retains `entry.delete` either way, which is correct |
