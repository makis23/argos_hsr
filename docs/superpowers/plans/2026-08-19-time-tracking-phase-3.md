# Argos Time Tracking Phase 3 — Weekly Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Weekly submission and resubmission, the three exception flags, the payment lock and its batch, and the submission dashboard — AC-7 through AC-10.

**Architecture:** Same shape Phase 2 established and reviewers validated: rules in pure modules with unit tests, thin SQL layers that acquire the connection, take locks in the module's fixed order, and audit on the same connection. Phase 3 adds transitions *into* the states `touchWeek` already guards; its contract does not change.

**Tech Stack:** Express, raw `mysql2/promise` on `argosPool`, React 18 + Vite + Tailwind, vitest, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-08-19-time-tracking-phase-3-design.md`. Parent: `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md` §5, §7.

**Deliberately shorter than the Phase 2 plan** (17 tasks, 5,700 lines). Code appears only where the exact values matter — the outstanding query, the submit upsert, the payment-lock transaction, and the pure rules' test cases. Endpoints and screens that follow the Daily Log's existing patterns get task boundaries and interfaces, and the implementer follows the pattern.

## Global Constraints

- **pnpm only**, from the monorepo root. Never npm or yarn.
- **No DDL.** `timesheet_week`, `payment_batch`, `payment_batch_week` all exist. Never `CREATE`/`ALTER`/`DROP TABLE`.
- **Only `argosPool`** from `config/database`. `dataPool`/`poolarooPool` are legacy.
- **Parameterized queries only.** Module-level column constants assembled by a boolean are the established pattern and are fine.
- **A function either owns its connection** (acquire, begin, commit, `rollbackAndRethrow` in `catch`, `release` in `finally`) **or takes the caller's and does none of those.** Never both. Nothing after `commit()` inside a `try` but the return.
- **Lock order, module-wide:** `time_entity_config` → `timesheet_week` → `time_profile_rate` → `time_entry`. Phase 3 extends it: `timesheet_week` → `payment_batch` → `payment_batch_week`. Phase 2's review found three inversions of this order, each a real deadlock cycle. State the order where the code lives.
- **`vi.mock` is banned.** No test database, no HTTP harness, no component test framework — that is deliberate. Pure logic gets unit tests; thin SQL is verified by build, typecheck and a manual walkthrough. A test file that transitively imports `config/database` kills the vitest run, because `config/env.ts` calls `process.exit(1)` at import time.
- **All types in `packages/types/src/time/index.ts`.** A per-component props interface or a private options bag inside one service file is the established exception. Rebuild the types package before the server or client build.
- **Run `pnpm --filter @argos/server typecheck` as well as `build`** — vitest transpiles without typechecking.
- **Client gate:** `cd apps/client && npx tsc --noEmit -p tsconfig.json 2>&1 | grep "modules/time"` must be empty. `apps/client` has no typecheck script and its `build` is bare `vite build`, so esbuild strips types unchecked — this gate caught three real errors in Phase 2. Ignore pre-existing errors under `dev-tools`, `sem/pivot-table`, `sem-budgets`, `toaster`. **Do not run client lint**; `eslint.config.js` imports `globals`, absent from the client's dependencies, since commit 544bc9b7.
- **mysql2 returns DATE at LOCAL midnight and DATETIME parsed in the process's local zone.** Never `toISOString()` on driver output. Four date substrates exist — `rowMappers.ts`, `entryRowMappers.ts`, `weeks.ts`, `localToday.ts` — plus explicit `DATE_FORMAT` UTC strings in `timerWrites.ts`. Pick the one matching your input.
- **Production is the only database.** `argos-31415:us-west2:argos-db` via the Cloud SQL proxy; credentials come from Secret Manager through `src/bootstrap.ts`, not `apps/server/.env`. **Never run a write against it.** Do not start the dev server as a write test.
- **Every file starts with a path comment.** No mock data. No README. Doc comments explain WHY.
- **Latency is round-trip count, not query cost.** `SELECT 1` measures ~200ms and every request pays ~556ms of middleware. Prefer one query returning more over several returning less; never add a query per profile or per week.
- **Branch:** `feature/time-tracking-phase-3`, off `feature/time-tracking-phase-2`. Never work on `main`, never push to `main`.
- End every commit message with:
  `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>`

---

## File Structure

**Created — pure, unit tested:**

| File | Responsibility |
|---|---|
| `services/weekRules.ts` | `computeWeekExceptions`, `isHistoricalWeek`, `nextSubmissionVersion` |
| `services/weekRules.test.ts` | Their tests |

**Created — thin SQL:**

| File | Responsibility |
|---|---|
| `services/weekReads.ts` | `readWeek` (the review-and-submit view), `listOutstandingWeeks` (the dashboard) |
| `services/weekWrites.ts` | `submitWeek`, `reopenWeek` |
| `services/paymentBatches.ts` | `createPaymentBatch` |

**Modified — server:** `controller.ts` and `routes.ts` (five endpoints); `services/weekStatus.ts` gains nothing but a comment noting Phase 3 is what reaches its previously unreachable branches.

**Created — client:** `weekly/WeeklyView.tsx`, `weekly/WeekTotals.tsx`, `submissions/SubmissionDashboard.tsx`, `submissions/PaymentBatchDialog.tsx`.

**Moved — client:** `daily/EntryRow.tsx` → `shared/EntryRow.tsx` (inside the time module), because the weekly view renders the same rows. `daily/dailyStyles.ts` → `shared/timeStyles.ts` for the same reason.

---

## Task 1: Pure week rules

**Files:** create `services/weekRules.ts`, `services/weekRules.test.ts`; append to `packages/types/src/time/index.ts`.

**Interfaces produced:**
- `WeekExceptionFlags { hasLongEntry: boolean; isHighWeek: boolean; hasOverCapDay: boolean }` (types package)
- `computeWeekExceptions(input: { entryMinutes: number[]; minutesByDate: Record<LocalDate, number>; expectedWeeklyHours: number }): WeekExceptionFlags`
- `isHistoricalWeek(weekStart: LocalDate, trackingStartDate: LocalDate | null): boolean`
- `nextSubmissionVersion(current: number | null): number`

Also add to the types package: `WeekView`, `WeekDayGroup`, `WeekOutstandingRow`, `PaymentBatchInput`, `WeekReopenInput`, and extend `TimeAuditAction` with `week.submit`, `week.lock`, `week.reopen`.

**Consumes:** `isLongEntry`, `isHighWeek` from `./validation` — both already exist and are tested. Do not reimplement either; `computeWeekExceptions` composes them.

- [ ] **Step 1 — write the tests.** Cover, with these exact cases:
  - `computeWeekExceptions` returns all false for a normal week (entries of 480, expected 35h, no day over 1440).
  - `hasLongEntry` true when any single entry exceeds 960 minutes, false at exactly 960 (`isLongEntry` is `> LONG_ENTRY_MINUTES`).
  - `isHighWeek` true when the week's total exceeds 120% of expected (35h expected → true above 2520 minutes), false at exactly 2520, and **false when `expectedWeeklyHours` is 0** — `isHighWeek`'s existing contract, because with no expectation there is nothing to be over.
  - `hasOverCapDay` true when any single date exceeds 1440 minutes, false at exactly 1440. Verify it reads the per-date map and not the week total.
  - `isHistoricalWeek` true when `weekStart` is strictly before `trackingStartDate`; false when equal; **false when `trackingStartDate` is null** (nothing to be before).
  - `nextSubmissionVersion(null)` is 1; `nextSubmissionVersion(3)` is 4.
- [ ] **Step 2** — run them, watch them fail on the missing module.
- [ ] **Step 3** — implement. `weekRules.ts` may import only `@argos/types` (types) and `./validation`. Nothing that reaches `config/database`.
- [ ] **Step 4** — run the suite (whole suite; `test -- <name>` does not narrow scope in this repo) and typecheck. Rebuild the types package first.
- [ ] **Step 5** — commit.

---

## Task 2: The weekly view read

**Files:** create `services/weekReads.ts` with `readWeek` only. `listOutstandingWeeks` is Task 4.

**Interface:** `readWeek(profileId: number, weekStart: LocalDate, options: { includeCost: boolean; canEditOthers: boolean; ownUserId: number }): Promise<WeekView>`

`WeekView` carries the week's identity and status, the seven day groups with their entries, totals by client and by category, the exception flags, whether the week is historical, and whether submission is currently blocked by a running timer.

**Follow `entryReads.ts`'s `readDay` exactly** for the parts that repeat: `ENTRY_FROM`'s joins, `entryColumnsFor(includeCost)` deciding the column list before any row is read, the `LEFT JOIN timesheet_week` with `COALESCE(tw.status, 'open')`, and the scalar subquery resolving the caller's own profile id for the ownership half of `canEdit`. Reuse `mapEntryRow`. Do not write a second entry mapper.

Three things specific to this task:

1. **One query for the week's entries, not seven for the days.** Filter `te.local_work_date BETWEEN ? AND ?` using `weekStartFor`/`weekEndFor`, then group in JavaScript. Latency is round-trip count.
2. **`expected_weekly_hours` comes from the rate row effective for that week, not today's.** Read the profile's rate rows with `effective_from <= ?` (the week start) and resolve with `resolveRateFor` — the same rule the entry write path uses. Do not join to whatever rate happens to be current.
3. **The exception flags come from `computeWeekExceptions`,** fed the entry minutes, the per-date totals and the resolved expected hours. Nothing is stored.

- [ ] **Step 1** — implement, reusing the above.
- [ ] **Step 2** — typecheck, build, full suite green.
- [ ] **Step 3** — commit.

---

## Task 3: Submit and reopen

**Files:** create `services/weekWrites.ts`.

**Interfaces:**
- `submitWeek(weekStart: LocalDate, actorUserId: number): Promise<WeekView>`
- `reopenWeek(timesheetWeekId: number, input: WeekReopenInput, actorUserId: number): Promise<void>`

Both own their connection and follow `entryWrites.ts`'s transactional shape.

**`submitWeek` — the exact SQL, because the concurrency matters:**

```sql
-- Refuse while a timer runs (TS-04). One extra read, before anything is written.
SELECT 1 FROM time_timer WHERE profile_id = ? 

-- Submission is the first thing in the module to CREATE a timesheet_week row.
-- Open is the absence of one, so this is an upsert. uq_tw_profile_week is what
-- makes a concurrent double-submit safe: the second one increments rather than
-- inserting a duplicate.
INSERT INTO timesheet_week
    (profile_id, week_start_date, status, submission_version, submitted_at_utc)
  VALUES (?, ?, 'submitted', 1, UTC_TIMESTAMP())
  ON DUPLICATE KEY UPDATE
    status = 'submitted',
    submission_version = submission_version + 1,
    submitted_at_utc = UTC_TIMESTAMP()
```

Then read the row back for its id and version, and audit `week.submit` carrying the version, the week's total minutes and the exception flags as they stood — **prior submissions survive nowhere else** (TS-07).

Refuse submission of a `payment_locked` week with a `ConflictError` before the upsert. Use `readWeekStatus` for that; do not compare the status string by hand — `decideWeekTouch` returning `'reject'` is the module's single expression of that rule.

**`reopenWeek`:** requires a reason (trimmed, non-empty, ≤500 — reuse `entryRules.ts`'s reason validation rather than writing a second one), returns the week to `submitted`, and audits `week.reopen` with the reason populated. **Leaves `payment_batch_week.submission_version_at_lock` untouched** — that frozen version is what makes "what did we actually pay against" answerable, and the reopen dialog's copy carries TS-11's guidance about adjustments in the next period.

- [ ] **Step 1** — implement both.
- [ ] **Step 2** — typecheck, build, suite.
- [ ] **Step 3** — commit.

---

## Task 4: The outstanding dashboard read

The one genuinely novel query in this phase. Everything else follows a pattern.

**Files:** append `listOutstandingWeeks` to `services/weekReads.ts`.

**Interface:** `listOutstandingWeeks(range: { from: LocalDate; to: LocalDate }, options: { includeCost: boolean }): Promise<WeekOutstandingRow[]>`

**Why it cannot be a single ordinary query:** an unsubmitted week has no `timesheet_week` row, so the set of weeks that *should* exist has to be generated rather than selected. Use `expectedWeekStarts(from, to)` from `weeks.ts` — already built and tested, no caller until now.

**Shape it as three queries total, never one per profile or per week:**

```sql
-- 1. Active profiles and their tracking start, for the historical derivation.
SELECT id, display_name, tracking_start_date, is_paid_hourly
  FROM time_profile WHERE is_active = 1 ORDER BY display_name

-- 2. Hours per profile per week, grouped in SQL. The Monday is derived, never
--    stored on time_entry.
SELECT te.profile_id,
       DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY) AS week_start,
       SUM(te.minutes) AS total_minutes,
       MAX(te.minutes) AS longest_entry_minutes
  FROM time_entry te
 WHERE te.local_work_date BETWEEN ? AND ?
 GROUP BY te.profile_id, week_start

-- 3. The week rows that DO exist, for status and version.
SELECT id, profile_id, week_start_date, status, submission_version, submitted_at_utc
  FROM timesheet_week
 WHERE week_start_date BETWEEN ? AND ?
```

Then compose in JavaScript: for each active profile × each expected Monday, look up hours and any existing row, coalesce a missing row to `'open'`, and derive `isHistorical` with `isHistoricalWeek(weekStart, profile.trackingStartDate)`.

**The decision this implements (design D2):** historical weeks are returned with their hours and flags but flagged `isHistorical: true`, and the caller excludes them from outstanding counts. TS-12 and HM-08 forbid imported history *generating outstanding tasks*, not being visible. Without this, the Harvest import puts roughly 950 un-submittable weeks in the dashboard on day one.

`hasOverCapDay` needs per-date totals, which query 2 does not carry. Add a fourth grouped query for it, or accept that the dashboard reports the long-entry and high-week flags and the weekly view reports all three — **decide and say which in a comment.** Do not issue a query per week to find out.

- [ ] **Step 1** — implement.
- [ ] **Step 2** — typecheck, build, suite.
- [ ] **Step 3** — commit.

---

## Task 5: The payment batch

**Files:** create `services/paymentBatches.ts`.

**Interface:** `createPaymentBatch(input: PaymentBatchInput, actorUserId: number): Promise<{ batchId: number; weeks: number; hours: number; cost: number }>`

The module's first multi-row state change. **One transaction, in this order** — it extends the module-wide lock order and a deviation is the same class of mistake review caught three times in Phase 2:

1. Select qualifying weeks `FOR UPDATE`: status `submitted` (never Open or Resubmission Required, §5.5), for profiles with `is_paid_hourly = 1`, whose `week_start_date` falls in the period. `is_paid_hourly` is confirmed correct as seeded, so it can be relied on.
2. `INSERT INTO payment_batch` with `generated_by`, `generated_at_utc = UTC_TIMESTAMP()`, and the period.
3. One `INSERT INTO payment_batch_week` per week, capturing `submission_version_at_lock` from the row read in step 1, plus that week's hours and cost.
4. `UPDATE timesheet_week SET status = 'payment_locked', payment_locked_at = UTC_TIMESTAMP(), payment_locked_by = ?` for exactly those weeks.
5. One `week.lock` audit event per week.

**Hours and cost come from the entry snapshots** — `SUM(minutes)` and `SUM(minutes / 60 * cost_rate_snapshot)` — never from the current profile or rate (AC-13). Compute the money in SQL or in JS, but round once at the end, not per entry; `entryRowMappers.ts`'s `money` helper documents why.

`payment_batch` deliberately stores no totals (§13 decision 16) — the return value sums them from the rows for the response, and later reads sum them again. Do not add a totals column.

- [ ] **Step 1** — implement.
- [ ] **Step 2** — typecheck, build, suite.
- [ ] **Step 3** — commit.

---

## Task 6: Endpoints

**Files:** modify `controller.ts`, `routes.ts`.

Five routes per parent spec §7. Follow the existing handlers exactly: read `req.timeCapabilities`, check the capability in the handler rather than trusting the mount point, validate ids and date params before the `try`, and funnel errors through the existing `sendWriteError`.

| Method | Route | Capability | Notes |
|---|---|---|---|
| `GET` | `/weeks/outstanding` | `canViewSubmissions` | Register **before** `/weeks/:weekStart`, or Express captures the literal as a param — the same trap `/entries/recents` had |
| `GET` | `/weeks/:weekStart` | `canViewTime` | `weekStart` must be a real date **and a Monday**; reject anything else rather than silently snapping to one |
| `POST` | `/weeks/:weekStart/submit` | `canViewTime` | Own week only; profile resolved from the session, never from the body |
| `POST` | `/weeks/:id/reopen` | `canLockPayment` | Reason required |
| `POST` | `/payment-batches` | `canLockPayment` | Period required |

- [ ] **Step 1** — implement handlers and routes.
- [ ] **Step 2** — typecheck, build, suite.
- [ ] **Step 3** — start `pnpm dev` once, confirm the routes register with no import cycle, stop it. **Call no endpoint.**
- [ ] **Step 4** — commit.

---

## Task 7: Move the shared client pieces

Do this before the new screens, so they import the moved files rather than needing a follow-up.

**Files:** move `daily/EntryRow.tsx` → `shared/EntryRow.tsx` and `daily/dailyStyles.ts` → `shared/timeStyles.ts`, both inside `apps/client/src/modules/time/`. Update every importer: `DailyLog.tsx`, `EntryForm.tsx`, `ComboSelect.tsx`, `TimerBar.tsx`, `BillabilityOverrideDialog.tsx`, `DayPicker.tsx`, `TimezonePrompt.tsx`.

**`apps/client/src/shared/` is off limits** — this is `modules/time/shared/`, the module's own folder. Do not confuse the two.

Pure move plus import rewrites. No behaviour change, no restyling.

- [ ] **Step 1** — move, rewrite imports.
- [ ] **Step 2** — client build, and the scoped typecheck must be empty.
- [ ] **Step 3** — commit as a pure move so the diff reads as one.

---

## Task 8: The weekly view screen

**Files:** create `weekly/WeeklyView.tsx`, `weekly/WeekTotals.tsx`; register a `Weekly` feature in `module.tsx`.

Follows `DailyLog.tsx`'s patterns: `getJson`/`sendJson`, both themes, focus rings on every control, tokens `#346ED9`/`#4A88FB`, error surfaced in a panel rather than swallowed.

- A Mon–Sun breakdown reusing `shared/EntryRow.tsx`, week navigation by arrows plus the `DayPicker` mechanism.
- Totals by client and by category, and the three exception flags shown before the submit action (TS-04 requires them visible before confirming).
- **Submit is disabled while a timer runs**, with the reason shown rather than an unexplained disabled button.
- **A review-and-submit surface, not an entry surface** (§5.4). Entries are editable here, but there is no add-entry form — the Daily Log stays where time is logged.
- A historical week renders its hours and a plain "imported history" note, and offers no submit action.

- [ ] **Step 1** — implement. **Step 2** — client build + scoped typecheck empty. **Step 3** — commit.

---

## Task 9: The submission dashboard

**Files:** create `submissions/SubmissionDashboard.tsx`, `submissions/PaymentBatchDialog.tsx`; register the feature in `module.tsx`.

- One row per profile per week: member, week, status, hours, version, flags.
- **Outstanding count excludes historical weeks** (`isHistorical`), which is the whole point of design D2. Historical rows are visible but visibly not actionable.
- Reopen action on a payment-locked week, with a required reason and TS-11's guidance in the dialog copy.
- Payment-batch creation over a period, showing what will be included before confirming, and stating plainly that it locks those weeks.
- Cost columns only when the payload carries them — their presence reflects what the server selected, never a client-side blank.

- [ ] **Step 1** — implement. **Step 2** — client build + scoped typecheck empty. **Step 3** — commit.

---

## Task 10: Verification and handoff

- [ ] **Step 1** — in order: `pnpm --filter @argos/types build`, then server `typecheck`, `build`, `test`, then client `build`, then the scoped client typecheck. Paste real output with exit codes. The suite must be green and no worse than it started.
- [ ] **Step 2** — `grep -rn "vi.mock" apps/server/src/modules/time/ apps/client/src/modules/time/` finds nothing; `grep -rniE "CREATE TABLE|ALTER TABLE|DROP TABLE" apps/server/src/modules/time/` finds nothing.
- [ ] **Step 3** — confirm the lock order in `paymentBatches.ts` matches the plan's stated order, and that `touchWeek`'s contract is unchanged.
- [ ] **Step 4** — write a walkthrough for the project owner covering: submit a week; edit an entry in it and confirm it flips to Resubmission Required with a `week.resubmit` event; resubmit and confirm the version incremented; create a payment batch and confirm the weeks lock and `submission_version_at_lock` is captured; attempt to edit a locked week and confirm the refusal; reopen with a reason and confirm the batch's frozen version is untouched. **Every step writes to production — it is the owner's to approve and run.**
- [ ] **Step 5** — report. Do not create the PR unless asked.

---

## Self-Review

**Spec coverage.** D1 → Tasks 3 and 5 (locked weeks refuse; reopen is the route). D2 → Tasks 1 and 4 and 9 (`isHistoricalWeek`, the flag on each row, the dashboard excluding them from counts). D3 → Tasks 1, 2, 4. I1 → Task 3's upsert. I2 → Task 3's audit payload. I3 → Task 5's ordered transaction. I4 → Tasks 3 and 8. I5 → Tasks 2 and 5 (`resolveRateFor`, snapshots). I6 → Task 3's reason. §7's five endpoints → Task 6.

**Deliberately left to the implementer's judgment**, with the constraint stated rather than the code: the shape of the week's day grouping, the dashboard's paging, and whether `hasOverCapDay` appears in the dashboard or only the weekly view (Task 4 requires the decision be recorded in a comment either way).

**One thing I could not settle from the spec** and have flagged in Task 4 rather than guessed: whether the dashboard's over-cap-day flag is worth a fourth grouped query. It costs one round trip for a flag reachable only through a timer stop.
