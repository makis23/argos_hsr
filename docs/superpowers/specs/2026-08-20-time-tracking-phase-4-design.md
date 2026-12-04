# Argos Time Tracking — Phase 4 (Reporting) Design

**Status:** Design agreed 2026-08-20. Awaiting review before the implementation plan.
**Parent spec:** `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md` §2.2, §6, §7 — the binding authority.
**Covers:** AC-11 through AC-13. **Branch:** `feature/time-tracking-phase-4`, off `feature/time-tracking-phase-3`.
**Deliberately short**, matching Phase 3. Phase 4 is read-mostly and its one genuinely subtle piece — the column gating — is already built. This records only what was open, and the invariants that are easy to get wrong.

**No DDL.** All 13 tables exist. Phase 4 adds no table, no column, and no index.

**Not in this phase.** Per parent spec §10 the Harvest migration is Phase 5. The importer, the review queue, promotion and reconciliation are explicitly out of scope here.

---

## 1. What earlier phases already built for this

Working, reviewed code. Do not rebuild any of it.

| Already there | Phase 4's use |
|---|---|
| `exportColumnsFor(view, capabilities)` in `capabilities.ts` — an exhaustive switch over `ReportView` returning the exact published column list, `[]` meaning "may not run this view" | THE gate. Phase 4 builds every SELECT from its output and adds nothing beside it. Its one open case, `paid-leave`'s cost opt-in, is D1 below |
| `adjustedExpectedHours`, `calculateUtilization` in `utilization.ts` — unit tested, uncapped, null on a zero denominator, no caller | The utilization view's arithmetic, unchanged |
| `ENTRY_FROM` in `entryReads.ts` — the shared FROM/JOIN block, already exported for `weekReads.ts` | Imported by `reporting.ts`. Copying it would let the two drift, which is the whole reason it is exported |
| `listOutstandingWeeks` in `weekReads.ts` — profile × week, five fixed round trips | IS the submission-status view. Phase 4 maps its rows; it does not write a second query that does the same thing |
| `resolveRateFor` in `rates.ts` | "the rate effective THAT week, never today's" for the utilization denominator (AC-13) |
| `parseLocalDateParam`, and the 371-day range cap in `getOutstandingWeeks` | Filter parsing and the range cap, reused verbatim |

## 2. Structure: one builder for four views, two composed views

`services/reporting.ts` is the shared entry-grain query builder required by §6.1 — one place where date range, member, role, client, category and billable-status filters compose, which is what makes EX-04's "exports respect the same permission checks" true rather than aspirational. Four of the six views are that builder plus one predicate:

| View | What it adds | Cost restricted (§6.1) |
|---|---|---|
| team-time | nothing | No |
| client-labor | cost columns when `canViewCost`; per-client roll-up in the summary | Yes |
| paid-leave | `tc.category_type = 'leave'` | Opt-in — see D1 |
| payment-prep | scoped by `batchId` through `payment_batch_week` → `timesheet_week`, carrying the stored paid totals (D2a) | Yes |

The other two are **not entry-grain** and are deliberately not forced through it. `services/reportViews.ts` owns them:

- **utilization** is profile × week, not entry × row. It composes `utilization.ts` over grouped hours.
- **submission-status** is week-grain and already exists: it calls `listOutstandingWeeks` and maps.

What §6.1 forbids is six hand-written report services with six copies of the filter logic. Two shapes for two genuinely different grains is not that — and pretending utilization is an entry query would mean either a fake GROUP BY or six columns that do not exist on `time_entry`.

## 3. The projection map is what makes screen and export the same thing

`exportColumnsFor` returns **published output names**, not SQL. Phase 4 adds exactly one map beside it, `COLUMN_SQL` in `reporting.ts`: output name → `{ sql, map }`.

The SELECT is built by walking the caller's column list through that map. A column the caller may not have is therefore never placed into the SQL in the first place — §2.2's enforce-by-omission, unchanged and now load-bearing in a second place. Screen rows and CSV rows come from **one read**; the CSV is that same row array serialized. There is no second query for export, which is the only way EX-04 holds by construction.

`duration_hours` selects `te.minutes` and divides in its mapper: decimal hours are computed from stored minutes at read time, never stored and never round-tripped (§6.5, ME-04).

**On joining `time_profile`.** `ENTRY_FROM` does join it, and §2.3 principle 3 forbids a reporting query joining back to `time_profile` *for a role or rate*. Only `tp.display_name` is ever read from it — identity, not role and not rate. Every role, cost and billable value comes from `te.role_snapshot`, `te.cost_rate_snapshot`, `te.billable_rate_snapshot`. That is what makes AC-13 true by construction: promoting someone cannot move last quarter's role breakdown, because no query looks at their current role.

## 4. Decisions

**D1 — Paid-leave cost opt-in.** `exportColumnsFor` gains a third, **optional** argument: `options?: { includeCost?: boolean }`. Only the `paid-leave` case reads it, and only when `capabilities.canViewCost` is already true — the toggle can widen nothing a caller was not already entitled to. Surfaced as `?includeCost=1`. Optional, so every existing call site and test is untouched. This closes the `// deferred to Phase 4` comment in that case.

**D2 — Payment prep is scoped to a batch, not to a date range.** `?batchId=`, read through `payment_batch_week`, which is what §5.5 means by the export being the OUTPUT of locking. Phase 3's `PaymentBatchDialog` already owns the pre-lock preview, and `f1053892` already fixed that preview to agree with what it locks; a second range-based preview here would be a third place obliged to agree with the other two. Batch scoping also lets the view answer *what batch 7 actually paid* — at `submission_version_at_lock` — which a range preview cannot, because a reopened and edited week would report today's numbers. A `GET /payment-batches` list endpoint is added so the screen has something to pick from.

**D2a — The paid totals are the stored ones, and a divergence is shown rather than reconciled.** `payment_batch_week` stores `hours` and `cost_amount` frozen at lock time (confirmed against `paymentBatches.ts`, which writes them). So the view's authoritative per-week totals are **read from those columns**, never re-aggregated from `time_entry` — re-aggregating is precisely how a reopened-and-edited week would report today's numbers as though they had been paid. The entry-grain detail rows still come from the join, because EX-02's column set is entry-grain, and their sum is displayed **beside** the stored figure. When the two disagree the week was edited after payment: the row is flagged, both numbers stay visible, and neither is quietly corrected to match the other. This is the same instinct as Phase 3's risk table — surface the divergence rather than hide it — and it is the only reason a batch report is worth more than a spreadsheet.

The batch's own period columns are `period_start` and `period_end` (not `period_start_date`); `generated_by` and `generated_at_utc` carry the actor and time. `payment_batch` stores no totals by design — they are summed from `payment_batch_week`, so there is one source of truth.

**D3 — The utilization denominator ends at the last entry-bearing week for departed members.** §6.4 decision 2 excludes weeks outside a profile's `tracking_start_date`→deactivation range from the denominator entirely, rather than counting them 0%. `time_profile` has `tracking_start_date` and `is_active` but **no deactivation date**, and DDL is forbidden, so "deactivation" has to be derived. It is derived as the profile's last entry-bearing week — a correlated `MAX(local_work_date)` on the profile query, costing zero extra round trips — applied only when `is_active = 0`. The alternative, dropping inactive profiles wholesale, would make a departed member's real logged weeks invisible rather than merely unbounded, which is a worse failure than the one §6.4 decision 2 guards against.

**D3a — The utilization denominator STARTS at the first entry-bearing week, not at `tracking_start_date`.** *Added 2026-08-22, after Phase 4 shipped.*

D3 derived the end of the range because no deactivation column exists. The start had the opposite problem: a column existed, but it meant something else. `tracking_start_date` is what marks a week historical so imported history generates no outstanding submission task (§5.6, TS-12, HM-08) — and Phase 5's Harvest import made the conflict concrete. All 29 seeded profiles carry `tracking_start_date = '2026-08-01'`, so every imported 2025 and 2026 week fell outside the denominator and the Utilization view showed nothing before August 2026 for current staff. Backdating the column would have fixed the report and created roughly two years of un-submittable weeks for every active member — the exact failure §5.6 exists to prevent.

The start is therefore derived the same way the end already was: a correlated `MIN(local_work_date)` on the profile query, alongside D3's `MAX`, costing no extra round trip. `tracking_start_date` now means submissions and nothing else, so TS-12 holds **by construction rather than by remembering**. It is also the more honest bound — when someone actually worked, rather than when someone configured a date.

**It falls back to `tracking_start_date` when a profile has no entries at all**, which preserves the previous behaviour exactly for that case. Without the fallback a profile that has never logged time would have every week in range counted against it at 0%; at the time of writing that is most of the roster.

**Cost, measured against the staged import:** weeks where someone was employed but logged nothing now enter their denominator at 0% — **130 weeks out of 2,284, or 5.7%**, worst cases Vishves Shah at 12 and Artemiy Stolyar at 10, with 18 of 40 people having no gap at all. Those weeks are arguably honestly 0%: the person was employed and logged no billable time.

**D4 — Over the row cap is an error, not a truncation.** Range-scoped views reuse the existing 371-day cap. Entry-grain reads additionally refuse above 25,000 rows with a 400 naming the actual count; §6.5 sizes the largest plausible export at ~17,500, so the cap is headroom rather than a limit anyone meets. A silently truncated CSV in a payroll-adjacent report is the worst failure available here — it looks complete and is not.

**D5 — `billable_amount`, never `revenue`.** §6.4 decision 3, restated because it is a naming rule that only holds if nobody relaxes it: `billable_rate_snapshot × hours` ships as `billable_amount` in every column name, every UI label and every CSV header. It is not recognized revenue.

## 5. Invariants that are easy to get wrong

**I1 — The column set is chosen before any row is read.** Not selected then blanked, not returned then filtered client-side. If `exportColumnsFor` returns `[]`, the handler returns 403 without touching the database. This is the same rule `entryColumnsFor(includeCost)` already follows for entries, and the reason Requirements §4.2 restricts cost even on a member's own rows.

**I2 — The export endpoint runs the identical read as the view endpoint.** Same builder, same filters, same capability resolution, same columns. The two handlers differ only in how they serialize. Any divergence is EX-04 broken.

**I3 — Column names are an interface once shipped (EX-05).** After Phase 4 merges, renaming a CSV column is a breaking change to whatever spreadsheet Payroll built on it. They are chosen once, here, from `exportColumnsFor`'s existing lists.

**I4 — `expected_weekly_hours` comes from the week's rate row, not today's.** §6.2. `resolveRateFor(rates, weekStart)`, the same rule `readWeek` and `listOutstandingWeeks` already apply. A rate history is a handful of rows per profile: read once for all profiles, resolved per profile-week in JavaScript, never a query per week.

**I5 — Utilization renders N/A, never 0%.** `calculateUtilization` returns `null` for a zero denominator — a week entirely consumed by paid leave is not an unproductive week. The client must render that as N/A. The value is uncapped: a 130% week stays visible.

**I6 — Dates stay in their substrate.** Filters arrive as `YYYY-MM-DD` and are parsed with `parseLocalDateParam`. Any DATE or DATETIME leaving SQL is formatted with `DATE_FORMAT` in the query, following `weekReads.ts`'s precedent, because mysql2 parses DATETIME in the Node process's local zone. A `YYYY-MM-DD` local date is never handed to `new Date(iso)`. This module has five date substrates already; Phase 4 adds none.

## 6. Round trips, deliberately

Latency here is round-trip count, not query cost — `SELECT 1` costs 179–281ms through the proxy, on top of ~556ms of fixed per-request middleware. Six views each making five trips would feel broken.

| View | Round trips |
|---|---|
| team-time, client-labor, paid-leave | 1 — one query, summary computed in JS from the rows already read |
| payment-prep | 2 — the batch header, then one query joining the batch's weeks to their entries with the stored `hours`/`cost_amount` riding along per row (D2a) |
| utilization | 3 — profiles (with the correlated last-entry date from D3), grouped billable-and-leave hours by derived Monday, all rate rows |
| submission-status | 5 — Phase 3's `listOutstandingWeeks`, unchanged |

No view issues a query per profile or per week. Summaries are grouped in JavaScript from rows already read, as `readWeek` does for `byClient`/`byCategory`.

## 7. Surface

Per parent spec §7, unchanged except the batch list D2 requires:

| Method | Route | Capability |
|---|---|---|
| `GET` | `/reports/:view` | per-view via `exportColumnsFor`; cost columns gated by `canViewCost` |
| `GET` | `/reports/:view/export.csv` | identical checks to the view |
| `GET` | `/payment-batches` | `canLockPayment` — the picker for payment-prep |

CSV buffers the response rather than streaming (§6.5); streaming is a deliberate non-goal. `text/csv; charset=utf-8`, `Content-Disposition: attachment`, RFC 4180 quoting, CRLF, and a UTF-8 BOM so Excel renders accented client names correctly.

No new audit actions, and no reporting endpoint writes anything. The only write Phase 4 touches at all is the folded-in fix in §11, which changes how an existing write path reads its audit snapshot.

## 8. Client

One new nav feature, `Reports`, holding a view switcher, the shared filter bar, the result table and an Export CSV button. A view whose `exportColumnsFor` returns `[]` is **absent from the switcher** — enforce-by-omission carried into the UI, so a team member is never offered a view that would 403. Both themes, tokens from `docs/DESIGN_SYSTEM.txt`.

`apiClient` gains `downloadCsv`: `unwrap` assumes a JSON envelope and cannot serve a CSV body.

## 9. Types

In `packages/types/src/time/`: `ReportFilters`, `ReportResponse { view, columns, rows, summary }`, `ReportCellValue`, `PaymentBatchSummary`.

**Correction (post-implementation):** no `UtilizationRow` type was built, deliberately. Every view, whatever its grain, returns a plain `ReportRow` keyed by its published column names — utilization and submission-status included, even though neither is entry-grain. A dedicated `UtilizationRow` would have bought nothing but a second shape for the CSV serializer to know about; the uniformity of `ReportRow` for all six views is exactly what lets one serializer handle all six rather than needing a case per view.

Rows are `Record<string, ReportCellValue>` keyed by published column name. A fixed interface per view would lie about a column set that legitimately varies by capability, and the record shape is what lets screen and CSV share one substrate. `columns` travels with the response so the client renders exactly what it was sent, in order, without a second source of truth about which columns it got.

## 10. Testing

`config/env.ts` calls `process.exit(1)` at import time, so any test file that transitively imports `config/database` kills the whole vitest run. Pure rule modules therefore stay free of DB imports. **`vi.mock` is banned in this project**; SQL layers are verified by build, typecheck and the owner walkthrough.

Unit tested directly: `csv.ts` (quoting, embedded commas/quotes/newlines, BOM, CRLF), the WHERE-fragment builder in `reportFilters.ts` (fragment plus params, parameterized throughout), `exportColumnsFor`'s new opt-in case, and the D4 caps. `utilization.ts` is already tested and unchanged.

Gates: `pnpm --filter @argos/server exec vitest run`, `pnpm --filter @argos/server exec tsc --noEmit`, `pnpm --filter @argos/client build`, and `cd apps/client && npx tsc --noEmit -p tsconfig.json` filtered to `modules/time` — `vite build` does not typecheck. Client ESLint is broken repo-wide (missing `globals`) and is not in scope.

## 11. Folded-in follow-up

`setBillabilityOverride` in `entryWrites.ts` reads its `prior` value with a plain `readEntryViewById` after `readEntryOwner` has taken `FOR UPDATE` on the row. Under REPEATABLE READ a plain read uses the transaction's existing read view, so it can record a pre-lock snapshot in the audit event. Both siblings already pass `forUpdate: true` for exactly this reason — `updateEntry` (entryWrites.ts:481) and `clearBillabilityOverride` (entryWrites.ts:911). This is the one that was missed. One argument. Affects audit fidelity only, not money and not minutes.

## 12. Risks

| Risk | Mitigation |
|---|---|
| A cost column reaches an unauthorized caller | Enforced by omission at one chokepoint (`exportColumnsFor` → `COLUMN_SQL`), exercised by walkthrough step 2 with a real non-admin account rather than asserted |
| The CSV and the screen diverge | I2: one builder, one read, two serializers. Walkthrough step 3 diffs the headers against the screen |
| Column names churn after Payroll builds on them | I3: named once here from lists that already exist in `capabilities.ts` |
| A large export times out or exhausts memory | D4's row cap, and §6.5's buffered-not-streamed decision sized against ~17,500 rows |
| Utilization silently reports 0% for a fully-on-leave week | I5, and `calculateUtilization` already returns null; walkthrough step 5 checks the rendering, which is the half no unit test covers |

---

## 13. Owner walkthrough

**Phase 4 writes nothing.** This is the first phase whose walkthrough is entirely reads and downloads — no submission, no lock, no batch. Every step below is safe to run against production, and every verification query is a `SELECT`. The one exception is step 7, which is optional and reuses Phase 2's existing override path.

The last three phases each shipped a defect that every automated gate passed and the walkthrough caught — most recently a week submission that completed in silence. Expect the same here. The steps are ordered so the claims that automated gates *cannot* check come first.

Have ready: an admin account, and a **non-admin account with time module access** (step 2 is the whole point of the phase and cannot be run as an admin).

### 1. Every view loads, and the switcher shows only what you may run

**UI:** Open Time Tracking → Reports as the **admin**. Set a date range covering weeks that have real entries (the seeded profiles have `tracking_start_date = '2026-08-01'`, so August 2026 onward).

**Check:** all six views appear in the switcher — Team time, Utilization, Client labor, Payment preparation, Paid leave, Submission status. Each loads without error and shows rows. Note roughly how long a view takes; anything over about three seconds means a round trip crept in that this design budgeted away (§6).

### 2. Cost columns are ABSENT for a non-admin, not blank

This is the phase's central claim (§2.2, EX-04) and the one thing no unit test can prove.

**UI:** Sign in as the **non-admin** account. Open Reports.

**Check, in this order:**
- The switcher offers **Team time, Utilization, Client labor and Paid leave** — and **not** Payment preparation or Submission status. Those two must not appear at all: not greyed out, not present-and-erroring. Client labor *is* offered to a non-admin on purpose: §6.1's "cost restricted" restricts that view's cost **columns**, not the view itself, and `exportColumnsFor('client-labor', member)` returns the general column set. A member seeing Client labor without money on it is correct behaviour, not a leak.
- On Team time **and on Client labor**, there is **no** Cost rate, Labor cost, Billable rate or Billable amount column — no such header, and no empty column where one would be. A blank cell means the fix is wrong even though the number is hidden.
- Download the CSV. Open it in a text editor, not Excel. The header row must not contain `cost_rate_snapshot`, `labor_cost`, `billable_rate_snapshot`, `billable_amount`, `billability_override_reason` or `payment_locked_at`.
- Navigate directly to `/time/reports` with the Payment preparation view and confirm a clear 403 message rather than a blank screen or a stack trace.

### 3. The CSV is the screen

**UI:** As the admin, on Client labor with a range that returns a manageable number of rows, note the on-screen row count and the column headers. Download the CSV.

**Check:** the CSV header names match the on-screen columns in the same order; the row count matches (plus one header line); and a row picked at random carries the same hours and amounts as the screen. `duration_hours` is decimal hours — an entry of 90 minutes reads `1.5`, and the source of truth is still minutes:

```sql
SELECT id, minutes, local_work_date, role_snapshot
  FROM time_entry
 WHERE id = :someEntryIdFromTheCsv;
```

**Check the naming rule (§6.4 decision 3, D5):** the header is `billable_amount`. The word `revenue` must appear nowhere in the CSV or on screen.

**One deliberate difference, not a defect:** on the Utilization view, `utilization` is a **ratio** in the CSV (e.g. `0.8532`) and a **percentage** on screen (e.g. `85.3%`). The CSV carries the machine-readable value for whatever Payroll builds on it; the screen carries the readable one. Without this note, this is the one cell in the whole walkthrough that looks like the CSV and the screen disagreeing — they do not.

### 4. Role is the snapshot, not the current role

**UI:** As the admin, run Team time grouped or filtered by role over a range with entries, and note the hours against one member's role.

**Verify the rows come from the snapshot:**
```sql
SELECT role_snapshot, SUM(minutes)/60 AS hours
  FROM time_entry
 WHERE profile_id = :profileId
   AND local_work_date BETWEEN ':from' AND ':to'
 GROUP BY role_snapshot;
```
The report's role breakdown for that member must equal this, exactly. If the report instead shows every hour under the member's *current* role name, AC-13 is broken.

**The stronger check, if you are willing:** add a new `time_profile_rate` row for that member with a different `role_name` effective today (this is an existing Phase 1b screen, Profiles → Rate history, and is a normal admin action, not a Phase 4 write). Re-run the report over the *earlier* range. The historical breakdown must not move.

### 5. Utilization says N/A, not 0%

**UI:** Utilization view, over a range including a week where a member logged paid leave.

**Check:**
- A week whose paid leave equals or exceeds expected hours shows **N/A** in the Utilization column — not `0%`, not `—`, not blank. A fully-on-leave week is not an unproductive week (I5).
- A week above 100% shows the real figure, above 100%, not clamped (§6.2 is explicit that it is uncapped).
- `adjusted_expected_hours` equals `expected_weekly_hours − paid_leave_hours`, floored at 0.

**Verify the expected hours came from that week's rate row, not today's (I4):**
```sql
SELECT effective_from, role_name, expected_weekly_hours
  FROM time_profile_rate
 WHERE profile_id = :profileId
 ORDER BY effective_from;
```
The report's `expected_weekly_hours` for a given week must match the row with the greatest `effective_from` at or before that week's Monday.

**Check D3:** a week before that profile's `tracking_start_date` must not appear in the utilization rows at all — excluded from the denominator entirely, not shown as 0%.

### 6. Paid leave: no cost by default, cost on the toggle

**UI:** Paid leave view as the **admin**.

**Check:** with the toggle off, no cost columns — the default is no cost even for an admin (§6.4 decision 1, D1). Turn the admin cost toggle on: the cost columns appear, and the downloaded CSV now carries them. Then confirm as the **non-admin** that the toggle is not offered at all — it must not be a control that 403s when used.

**Check the predicate:** every row's category is a leave category.
```sql
SELECT tc.code, tc.category_type, COUNT(*)
  FROM time_entry te JOIN time_category tc ON tc.id = te.category_id
 WHERE te.local_work_date BETWEEN ':from' AND ':to'
   AND tc.category_type = 'leave'
 GROUP BY tc.code, tc.category_type;
```

### 7. Payment preparation reports the locked version

**Prerequisite:** a `payment_batch` must exist. Phase 3's walkthrough **skipped batch creation** — `week.lock` has never fired against real data — so if there is no batch yet, this step needs one, and creating it *is* a write. That is a Phase 3 action, not a Phase 4 one; run it only if you want to, and know that it locks real weeks.

```sql
SELECT id, generated_by, generated_at_utc, period_start, period_end
  FROM payment_batch ORDER BY id;
```

**UI:** Payment preparation, pick a batch. Look at the "As paid, and as it stands now" table above the detail rows — this is where the per-week comparison actually lives.

**Check:** the rows are that batch's weeks and no others, and the table's Paid hours / Paid amount column per week match the **stored** figures — not a fresh sum of today's entries (D2a):
```sql
SELECT pbw.timesheet_week_id, pbw.submission_version_at_lock,
       pbw.hours, pbw.cost_amount,
       tw.profile_id, tw.week_start_date, tw.status, tw.submission_version
  FROM payment_batch_week pbw
  JOIN timesheet_week tw ON tw.id = pbw.timesheet_week_id
 WHERE pbw.batch_id = :batchId;
```
The report's paid hours and amount per week must equal `pbw.hours` and `pbw.cost_amount` exactly.

**The divergence check.** If any week's current `submission_version` exceeds `submission_version_at_lock`, that week was reopened and edited after payment. The report must still report the batch at its stored figures, flag that week, and show the current entry-derived total alongside — both numbers visible, neither silently corrected (D2a). If the report instead shows one reconciled number, that is the defect.

### 8. Submission status agrees with the dashboard

**UI:** Submission status view, same date range as Time Tracking → Submissions.

**Check:** the same profiles, the same weeks, the same statuses and exception flags. This view calls `listOutstandingWeeks` — the dashboard's own query — so a disagreement means the mapping is wrong, and it is the cheapest possible check for it. Historical weeks (before `tracking_start_date`) are visible with their hours but excluded from outstanding counts (Phase 3 D2).

### 9. The caps refuse rather than truncate

**UI:** Request a range spanning more than 371 days.

**Check:** a clear 400 naming the span and the limit, not a spinner and not a partial result. Then, on the widest range that *is* allowed, confirm the row count on screen matches the CSV's line count — if a cap were silently truncating, this is where it would show (D4).

### 10. Both themes

**UI:** Toggle dark and light on the Reports screen with a table loaded.

**Check:** table headers, zebra rows, the filter bar, the view switcher, the N/A cells and the Export button are all legible in both. Numeric columns stay right-aligned.

---

## 13a. Walkthrough outcome

*To be filled in after the owner runs it — verified versus skipped, honestly, in the style of Phase 3's §6a.*
