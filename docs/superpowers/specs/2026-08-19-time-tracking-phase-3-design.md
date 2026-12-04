# Argos Time Tracking — Phase 3 (Weekly Workflow) Design

**Status:** Design agreed 2026-08-19. Awaiting review before the implementation plan.
**Parent spec:** `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md` §5 and §7 — the binding authority.
**Covers:** AC-7 through AC-10. **Branch:** `feature/time-tracking-phase-3`, off `feature/time-tracking-phase-2`.
**Deliberately short.** Phases 0–2 produced designs that restated settled requirements at length. This one records only what was genuinely open, and the invariants that are easy to get wrong. Everything else follows patterns already in the module.

**No DDL.** `timesheet_week`, `payment_batch` and `payment_batch_week` all exist.

---

## 1. What Phase 2 already built for this

Working, reviewed code with no caller yet. Do not rebuild any of it.

| Already there | Phase 3's use |
|---|---|
| `touchWeek` — all three branches, including `submitted → resubmission_required` with its `week.resubmit` audit event, and the `payment_locked` rejection | Phase 3 adds the transitions *into* the states it already guards. **Its contract does not change.** |
| `expectedWeekStarts(from, to)` in `weeks.ts` — tested, no caller | Generating the outstanding list, which cannot be queried from `timesheet_week` |
| `isHighWeek(weekMinutes, expectedWeeklyHours)` — tested, no caller | The high-week exception flag |
| `isLongEntry(minutes)` — in use | The long-entry flag, already surfaced per entry |
| `timer.stop_partial` — written, unreachable | Becomes reachable the moment a week can be payment-locked |
| `TimesheetWeekStatus`, `WeekStatusRow`, `readWeekStatus` | Reused as-is |

## 2. Decisions

**D1 — A week in a payment batch is uneditable; reopening is the only route.** Already true: `touchWeek` rejects `payment_locked`, and Phase 3's lock is what sets that status. Reopening returns the week to `submitted` and leaves the batch's `submission_version_at_lock` untouched, so what was actually paid stays answerable. TS-11's "record corrections in the next period" remains guidance in the reopen dialog's copy, not a constraint — the schema cannot enforce it.

**D2 — The dashboard is two things, not one.** An **outstanding list**, bounded by each profile's `tracking_start_date`, and a **browsable week history** that is not bounded.

This resolves a conflict. TS-12 and HM-08 require imported history to generate no outstanding-submission tasks, and §5.6 delivers that by having the importer create no `timesheet_week` rows and letting `tracking_start_date` bound the outstanding query. Showing pre-`tracking_start_date` weeks in the *outstanding* list would put roughly 33 weeks × 29 people ≈ 950 un-submittable weeks in front of Saira on the first day of the Harvest import — the exact failure §5.6 exists to prevent. But *visibility* is not what TS-12 forbids.

So: a week before `tracking_start_date` appears with its hours, totals and flags, and is **derived** as historical — `week_start_date < tracking_start_date` — never stored. TS-02's four statuses hold; no fifth is added. Historical weeks are excluded from outstanding counts and from anything that reads as a task.

**D3 — Three exception flags, all derived at read time.** Long entry (any entry over 16 hours), high week (over 120% of the profile's expected hours for that week), and over-cap day (any local date in the week totalling more than 24 hours — reachable only via a timer stop, since manual entry is rejected). Nothing is stored, consistent with the module's existing rule that a stored flag goes stale the moment an entry is edited.

## 3. Invariants that are easy to get wrong

**I1 — Submission is the first thing in the module that CREATES a `timesheet_week` row.** Open is the absence of a row, so submit is an upsert keyed on `(profile_id, week_start_date)`. `uq_tw_profile_week` is what makes a concurrent double-submit safe — treat its duplicate-key error as "already submitted, re-read and increment" rather than an error to surface. Every status read continues to `LEFT JOIN` and coalesce.

**I2 — Prior submissions survive only in the audit trail (TS-07).** `submission_version` increments on the row; the previous version is not kept anywhere else. So the `week.submit` event must carry enough to reconstruct what was submitted — the version, the totals, and the exception flags as they stood.

**I3 — The payment lock is the module's first multi-row state change.** Select the qualifying weeks, create the batch, write one `payment_batch_week` per week capturing `submission_version_at_lock`, then set those weeks to `payment_locked` — in one transaction. Qualifying means submitted (never Open or Resubmission Required, per §5.5) for hourly-paid members in the period. **`is_paid_hourly` is confirmed correct as seeded** (the Harvest `Employee` column inverted, 21 hourly / 8 not), so it can be relied on.

Lock order extends the module's existing one and must be stated where the code lives: `timesheet_week` → `payment_batch` → `payment_batch_week`. Three inversions of the existing order were found by review in Phase 2; this is the same class of mistake.

**I4 — Submission is refused while a timer is running (TS-04).** One extra read, and the reason belongs in the refusal message.

**I5 — Week totals come from entry snapshots, never from the current profile (AC-13).** The dashboard sums `time_entry` and reads `expected_weekly_hours` from the rate row effective for that week — not today's. `resolveRateFor` already owns that rule.

**I6 — Reopening requires a reason** and writes an audit event (TS-10). Second use of `time_audit_event.reason` after Phase 2's billability override established the pattern.

## 4. Surface

Per parent spec §7, unchanged:

| Method | Route | Capability |
|---|---|---|
| `GET` | `/weeks/:weekStart` | `canViewTime` — own week, review-and-submit view |
| `POST` | `/weeks/:weekStart/submit` | `canViewTime` — own week only |
| `GET` | `/weeks/outstanding` | `canViewSubmissions` |
| `POST` | `/weeks/:id/reopen` | `canLockPayment`, reason required |
| `POST` | `/payment-batches` | `canLockPayment` |

The weekly view is a **review-and-submit surface, not an entry surface** (§5.4). Entries stay editable from it, but the Daily Log remains where time is logged.

New audit actions: `week.submit`, `week.lock`, `week.reopen`. `week.resubmit` already exists.

## 5. Risks

| Risk | Mitigation |
|---|---|
| The outstanding query is per-profile × per-week and cannot be driven from `timesheet_week` | Generate expected Mondays with `expectedWeekStarts`, then one grouped query for hours and one for existing week rows — not a query per profile. Latency here is round-trip count, not query cost |
| Imported history will be large — 29 people × months to years | D2 keeps it out of the outstanding path entirely; the history view is paged or date-ranged from the start |
| A reopen followed by edits diverges from what was paid | `submission_version_at_lock` is frozen in `payment_batch_week`; the dashboard should surface the divergence rather than hide it |

---

## 6a. Walkthrough outcome — run 2026-08-19

Steps 1 to 3 were run against production by the project owner with every result verified by
read-only query. Steps 4 to 7 were **deliberately skipped** by the owner, who judged the code
sufficiently reviewed and any defect recoverable as a post-launch fix. Step 8 was not run.

### Verified

| Step | What the database showed |
|---|---|
| 1 · Submit | `timesheet_week` id 1 created — the module's first ever row — `status='submitted'`, `submission_version=1`, `submitted_at_utc` from the database clock. `week.submit` audit event carrying `submissionVersion: 1`, `totalMinutes: 120`, and `prior_value.status: 'open'` — the coalesced absence, recorded honestly, since there was no row to read it from |
| 2 · Edit inside a submitted week | Flipped to `resubmission_required` with `submission_version` **unchanged at 2** — the flip does not increment, only a resubmit does. `week.resubmit` event with `prior 'submitted'` → `new 'resubmission_required'` and `reason` NULL, because the flip is a system consequence of the edit rather than a human judgment. The edit itself was not blocked, per TS-05 |
| 3 · Resubmit | `submission_version` 3, `status='submitted'`, and the event recorded `totalMinutes: 60` rather than 120 — each submission captures the week as it actually stood, so the trail shows the week shrinking across versions. **Versions 1 and 2 exist nowhere but those audit rows**; `timesheet_week` keeps only the latest and there is no history table. TS-07 demonstrated rather than asserted |

Eleven distinct audit actions were exercised across the Phase 2 and Phase 3 walkthroughs combined:
`week.submit` ×3, `week.resubmit`, `entry.create` ×2, `entry.update` ×2, `entry.delete`,
`billability.override`, `billability.clear`, `timer.discard`, `profile.update`.

### Not verified, and why

| Step | Reason |
|---|---|
| 4 · Timer blocks submission (TS-04) | Skipped by the owner. Enforced in two places — the client disables the button on `WeekView.timerRunning`, and `submitWeek` refuses independently with a `ConflictError` before any write |
| 5 · Payment batch (TS-09) | Skipped. Needed a temporary `is_paid_hourly` flip, because the walkthrough profile is one of the eight non-hourly members and `createPaymentBatch` selects only hourly-paid weeks |
| 6 · Locked week refuses edits (TS-10) | Skipped — depends on step 5 producing a locked week |
| 7 · Reopen preserves `submission_version_at_lock` | Skipped — depends on step 5 |
| 8 · Dashboard excludes historical weeks | Not run. Read-only and needs no setup, so it remains available at any time |

**`week.lock` and `week.reopen` have never fired against real data.** They are the two audit actions
the module has never written. That matters because the payment path is where this phase's Critical
finding was — `createPaymentBatch`'s cost aggregate reading a pre-lock snapshot, which would have
paired one submission version's money with another version's number — and where the reopen
reachability gap was, `POST /weeks/:id/reopen` being unreachable because nothing surfaced
`timesheet_week.id`. Both were found by review and fixed and re-reviewed, but neither fix has been
exercised end to end. If a payment-path defect appears in production, these are the first two things
to look at.

### Defect found by walking through

One, and it was invisible to every automated gate: **submitting a week produced no confirmation.**
The status chip changed in a corner and nothing else. A member who missed it would click again, and
the second click increments `submission_version` — the audit trail above shows exactly that happening
at 11:33, recording two submissions where there was one intent. Fixed in `aa1a1e97`: a confirmation
naming the version and total, a plain-words submitted state for a week submitted earlier, and a
sentence explaining why a week needs resubmitting.

---

## 6. Owner walkthrough

**EVERY STEP BELOW WRITES TO PRODUCTION.** There is one database (`argosPool`) and it is production — there is no staging copy. Each numbered action is a real write against real rows: submitting locks in a real submission, creating a payment batch really locks real weeks, reopening really writes a real audit event. This section is for the project owner to read, approve, and run by hand — nothing in it was executed as part of this task. Every verification query is a `SELECT` only; none of them should ever be turned into a write.

All 29 seeded profiles have `tracking_start_date = '2026-08-01'`. Step 8 needs a week that predates that, so use a Monday well before August 2026 (e.g. `2026-07-06`) for the historical check.

Pick one profile to walk through end to end and note its `time_profile.id` (call it `:profileId`) and the user id that owns it (`:userId`) before starting.

### 1. Submit a week from the weekly view

**UI:** Open the weekly review-and-submit view for a week that has at least one logged entry and no existing `timesheet_week` row (an "open" week — `GET /weeks/:weekStart`), then click Submit (`POST /weeks/:weekStart/submit`).

**Verify the row:**
```sql
SELECT id, profile_id, week_start_date, status, submission_version, submitted_at_utc
  FROM timesheet_week
 WHERE profile_id = :profileId AND week_start_date = ':weekStart';
```
Expect `status = 'submitted'`, `submission_version = 1`.

**Verify the audit event:**
```sql
SELECT id, action, record_id, prior_value, new_value, reason, occurred_at_utc
  FROM time_audit_event
 WHERE record_type = 'timesheet_week' AND action = 'week.submit'
 ORDER BY id DESC
 LIMIT 1;
```
Expect `new_value` to carry `submissionVersion: 1`, `totalMinutes`, and an `exceptions` object (the long-entry/high-week/over-cap flags as they stood at submission).

### 2. Edit an entry inside that submitted week

**UI:** From the Daily Log (not the weekly view — entries are edited there), change an entry that falls inside the week just submitted — e.g. adjust its minutes.

**Verify the flip:**
```sql
SELECT id, status, submission_version
  FROM timesheet_week
 WHERE profile_id = :profileId AND week_start_date = ':weekStart';
```
Expect `status = 'resubmission_required'`. `submission_version` is unchanged by the flip itself.

**Verify the event:**
```sql
SELECT id, action, prior_value, new_value, reason, occurred_at_utc
  FROM time_audit_event
 WHERE record_type = 'timesheet_week' AND action = 'week.resubmit'
 ORDER BY id DESC
 LIMIT 1;
```
Expect `prior_value.status = 'submitted'`, `new_value.status = 'resubmission_required'`, `reason` NULL (this is a system consequence of the edit, not a human judgment call).

### 3. Resubmit

**UI:** Back on the weekly view, click Submit again (`POST /weeks/:weekStart/submit`).

**Verify the version incremented:**
```sql
SELECT id, status, submission_version, submitted_at_utc
  FROM timesheet_week
 WHERE profile_id = :profileId AND week_start_date = ':weekStart';
```
Expect `status = 'submitted'`, `submission_version = 2`.

**Verify the first submission survives only in the audit trail** — there is no other table holding version 1:
```sql
SELECT id, action, new_value->>'$.submissionVersion' AS submission_version, occurred_at_utc
  FROM time_audit_event
 WHERE record_type = 'timesheet_week' AND record_id = :timesheetWeekId
   AND action IN ('week.submit', 'week.resubmit')
 ORDER BY id ASC;
```
Expect to see version 1's `week.submit`, the `week.resubmit` flip, and version 2's `week.submit` — three rows, in that order, and version 1 does not appear anywhere else.

### 4. Start a timer, then try to submit

**UI:** Start a timer for this profile (Daily Log's timer control), then attempt Submit on the weekly view again while it is still running.

**Verify the refusal names the running timer (TS-04):** the API call should return a 409 (`ConflictError`) with body text containing "A timer is running for this profile. Stop it before submitting this week." No row changes — confirm nothing moved:
```sql
SELECT status, submission_version FROM timesheet_week
 WHERE profile_id = :profileId AND week_start_date = ':weekStart';
```
Expect it unchanged from step 3. Stop the timer afterward so it does not interfere with later steps.

### 5. Create a payment batch over a period containing that week

**UI:** From the submissions/payment dashboard, open the payment-batch dialog and set a period (`periodStart`/`periodEnd`) that spans the week just resubmitted, then confirm (`POST /payment-batches`). Only `submitted`, paid-hourly weeks in the period are picked up.

**Verify `payment_batch` has no totals columns** — only what the schema defines:
```sql
SELECT id, generated_by, generated_at_utc, period_start, period_end
  FROM payment_batch
 ORDER BY id DESC
 LIMIT 1;
```

**Verify one `payment_batch_week` row per qualifying week, with the frozen version:**
```sql
SELECT batch_id, timesheet_week_id, submission_version_at_lock, hours, cost_amount
  FROM payment_batch_week
 WHERE batch_id = :batchId;
```
Expect the row for this week to show `submission_version_at_lock = 2` (the version submitted in step 3).

**Verify the week is now locked:**
```sql
SELECT id, status, payment_locked_at, payment_locked_by
  FROM timesheet_week
 WHERE id = :timesheetWeekId;
```
Expect `status = 'payment_locked'`.

**Verify one `week.lock` event per locked week:**
```sql
SELECT id, record_id, prior_value, new_value, reason
  FROM time_audit_event
 WHERE record_type = 'timesheet_week' AND action = 'week.lock'
   AND record_id = :timesheetWeekId
 ORDER BY id DESC
 LIMIT 1;
```
Expect `new_value.batchId = :batchId`, `new_value.submissionVersion = 2`, `reason` NULL.

### 6. Attempt to edit an entry in the locked week

**UI:** From the Daily Log, try to edit or delete an entry that falls inside the now-locked week.

**Verify the refusal (TS-10):** the write should be rejected with a 409 naming the week as locked for payment ("An admin can reopen it with a reason."). Confirm nothing changed:
```sql
SELECT id, status, submission_version
  FROM timesheet_week
 WHERE id = :timesheetWeekId;
```
Expect `status` still `'payment_locked'`, version still 2.

### 7. Reopen it with a reason

**UI:** From the admin reopen dialog (`canLockPayment` only), reopen this week, supplying a reason (e.g. "correcting a miskeyed entry").

**Verify the week returns to `submitted`:**
```sql
SELECT id, status, submission_version, reopened_reason
  FROM timesheet_week
 WHERE id = :timesheetWeekId;
```

**Verify the `week.reopen` event carries the reason:**
```sql
SELECT id, prior_value, new_value, reason, occurred_at_utc
  FROM time_audit_event
 WHERE record_type = 'timesheet_week' AND action = 'week.reopen'
   AND record_id = :timesheetWeekId
 ORDER BY id DESC
 LIMIT 1;
```
Expect `reason` populated with the text supplied above.

**Verify the batch's frozen version is UNCHANGED — this is the whole point of the reopen design:**
```sql
SELECT batch_id, timesheet_week_id, submission_version_at_lock, hours, cost_amount
  FROM payment_batch_week
 WHERE timesheet_week_id = :timesheetWeekId;
```
Expect `submission_version_at_lock` still `2`, exactly as frozen in step 5 — regardless of the week's current status or any future resubmission. This is what makes "what did we actually pay against" answerable after a reopen.

### 8. Check the dashboard — outstanding count and historical handling

**UI:** Open the submission dashboard (`GET /weeks/outstanding`) for a profile that has at least one week before its `tracking_start_date` (all 29 profiles have `tracking_start_date = '2026-08-01'`, so any Monday before that date — e.g. `2026-07-06` — qualifies).

**Verify the historical week is excluded from the outstanding/submitted/locked counts but still visible in the table:** the row for `2026-07-06` (or whichever pre-August Monday you pick) should render with `isHistorical: true` in the API response and appear dimmed with no Submit action in the UI, while the dashboard's outstanding count does not include it. No query against `timesheet_week` is meaningful here — a historical week before `tracking_start_date` has no `timesheet_week` row at all (nothing was ever submitted for it), so confirm the exclusion by inspecting the API response / UI directly rather than the database:
```sql
SELECT tracking_start_date FROM time_profile WHERE id = :profileId;
```
Confirm the profile's `tracking_start_date` is after the week being checked, and cross-check the dashboard's rendered `historicalCount` against the number of weeks before that date within the displayed range.
