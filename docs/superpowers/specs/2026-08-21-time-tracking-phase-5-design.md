# Argos Time Tracking — Phase 5 (Harvest Migration) Design

**Status:** Design agreed 2026-08-21. Awaiting review before the implementation plan.
**Parent spec:** `docs/superpowers/specs/2026-08-16-argos-time-tracking-design.md` §8 — the binding authority. §8.6's duplicate analysis is **confirmed exactly** by §2 below.
**Covers:** AC-14, AC-15. **Branch:** `feature/time-tracking-phase-5`, off `main`.
**Deliberately short**, matching Phase 3. Everything here is either a measurement that changes the plan or an invariant that is easy to get wrong.

**No DDL.** All 13 tables exist. This phase adds no table, no column and no index — see D1, which exists specifically to avoid needing one.

**Phase 5 is the first bulk write to production, and there is only one database.** Loading is reversible; promotion is not. §6 separates them for that reason.

---

## 1. What Phase 0 already built for this

Working, tested code with no caller. Do not rebuild any of it.

| Already there | Phase 5's use |
|---|---|
| `parseHarvestCsv` (`import/parseHarvest.ts`) | Reads the export. Validated against the real files: the header matches its `REQUIRED_COLUMNS` exactly |
| `fingerprintRow` (`import/fingerprint.ts`) | The row identity. Used unchanged for the staging table; D1 wraps it for `time_entry` |
| `classifyRow`, `scopeForClient` (`import/classify.ts`) | Rule matching. Only `high` confidence classifies automatically |
| `scripts/reconcile-harvest.ts` | Takes a CSV path already; the reconciliation stage extends it rather than starting over |
| `scripts/harvest-rules-seed.json` — 38 rules | The starting rule set. §3 measures how far it gets |
| Phase 4's utilization D3 (inactive profile's range ends at its last entry-bearing week) | Already correct for the departed-staff profiles §3 requires. No change needed |

**Line counts are not row counts for these files.** The `Notes` column contains embedded newlines, so `wc -l` overstates by roughly 25%. Every figure below comes from `parseHarvestCsv`.

## 2. The measured reality

Computed against the actual export files, not estimated.

| File | Rows | Hours |
|---|---|---|
| 2025 export | 20,804 | 29,001.48 |
| 2026 export (Aug 16) | 17,542 | 26,155.91 |
| **2026 export (Aug 20) — the one to import** | **18,030** | **26,915.32** |

The Aug 16 file reproduces §8.6 exactly — 17,410 distinct fingerprints, 119 repeated groups, 132 extra rows, 74.47 hours, 119 of them Stephen Mahlum, 96 of them `SEM / Feed Management Tasks`. §8.6 needs no revision. The Aug 20 file has drifted slightly: 121 repeated groups, 134 extra rows, 75.47 hours.

**Total to import: 38,834 rows and 55,916.80 hours** across both years.

### The re-import question, measured

Simulating the real scenario — Aug 16 already imported, then Aug 20 loaded — with D1's fingerprint:

| Outcome | Rows |
|---|---|
| Skipped as already present | 17,539 |
| Inserted as genuinely new | 491 |
| Deleted in Harvest | 0 |

Classified by person/day/client/task slot rather than by fingerprint, the 491 resolve to **406 brand-new slots (760.41 h)** of real new work and **3 edited slots (net −1.00 h)**. Nothing was deleted. D4 addresses the edits.

D1's fingerprint is **collision-free on all three files** — distinct keys exactly equal row count in every case — and produces **zero cross-year collisions**.

### Classification coverage — the finding that shaped this phase

The 38 seeded rules classify much less than §8 assumes:

| Export | Auto | Review | Unmapped | Needing judgment |
|---|---|---|---|---|
| 2026 | 31.7% (5,714) | 58.9% (10,615) | 9.4% (1,701) | **12,316 rows** |
| 2025 | 14.5% (3,020) | 37.4% (7,786) | 48.1% (9,998) | **17,784 rows** |

~30,100 rows need a human decision — which is not a queue anyone finishes row by row. But they concentrate into **41 distinct project/task combos in 2026 and 101 in 2025**. `SEM / Feed Management Tasks` alone is 3,724 rows and 3,385.7 hours. Deciding ~142 combos resolves all 30,100 rows, which is why D2 makes the combo the unit of work and why no review-queue UI is built.

2025's coverage is far worse than 2026's because its project and task names predate the current taxonomy. That is why D3 does 2026 first.

## 3. Prerequisites, all three sized

None of these is code. Each is a set of decisions that becomes seed data, and **promotion cannot start until all three are complete** (I3).

| Prerequisite | Size | Becomes |
|---|---|---|
| Project/task combos needing a category | ~142 distinct (41 in 2026, 101 in 2025) | `time_import_rule` rows |
| Harvest client names not matching `clients.name` | 11 in 2026 (6,129.2 h), 9 in 2025 (4,653.7 h); ~14 distinct across both | `time_import_client_map` rows |
| Harvest people with no `time_profile` | 5 in 2026, 13 in 2025; ~14 distinct across both | inactive `time_profile` rows |

**The client gap is dominated by one name.** `Poolaroo, Inc.` is 3,146.5 h in 2026 and 2,428.7 h in 2025 — by itself more than half the unmatched hours. `ImportScope` already has a `'poolaroo'` member, so the taxonomy anticipated it. Note that this is a *name mapping* decision only: the banned `poolarooPool` database is not involved and must not be queried.

**The people gap is departed staff.** The 29 profiles were seeded from the *current* people list; the exports contain people who have since left (Tom Barr at 918.6 h in 2025, Mariel Caguimbal at 787.1 h, and others). They need `time_profile` rows with `user_id` NULL and `is_active = 0`, or their hours are silently dropped — roughly 2,000 hours of real history. Creating them needs no rate history, because of D5.

## 4. Decisions

**D1 — `time_entry.source_fingerprint` carries an occurrence index, and no DDL is needed.**

§8.6 concluded that uniqueness must be keyed on `(source_fingerprint, source_row_number)` so that re-loading stays idempotent while all 132 legitimately repeated rows survive. **That fix reached only the staging table.** Verified against the live schema:

| Table | Unique key |
|---|---|
| `time_import_row` | `uq_tir_fingerprint_row (source_fingerprint, source_row_number)` — correct |
| `time_entry` | `uq_te_source_fingerprint (source_fingerprint)` — **fingerprint alone** |

`time_entry` has no `source_row_number` column at all. So staging would hold every row correctly and promotion would collide on the 119 repeated fingerprints, silently dropping 132 rows of real, already-paid work — precisely the failure §8.6 exists to prevent.

The fix stores a *different* value in `time_entry.source_fingerprint`: `sha256(identity + '#' + occurrenceIndex)`, where `identity` is `fingerprintRow`'s existing input and `occurrenceIndex` counts how many times that identity has been seen (1st, 2nd, 3rd). Every row gets a distinct key, so all 132 survive; re-importing re-derives the same values, so it stays idempotent; and no schema change is required.

**The occurrence index, not the file's row number.** Row numbers shift the moment Harvest exports more data — the Aug 20 file's row 500 is not the Aug 16 file's row 500 — which would change every fingerprint downstream of the first insertion and double-count the entire year. The occurrence index depends only on how many identical rows exist, which is stable under re-export. This is the whole reason the staging table's key cannot simply be copied.

**Cost:** for a duplicated row, the value in `time_entry` differs from the value in `time_import_row`, so tracing an entry back to its staging row needs the identity and the index, not the stored hash. Accepted; the alternative is two DDL operations on production.

**D2 — The ~142 combos are resolved as a one-off data exercise, not a review-queue screen.** §8.3's "bulk review queue" is right that the work is bulk, and §2 shows why: the unit is the combo, and there are ~142 of them against ~30,100 rows. A screen to review 142 rows once, then never again, is not worth building — the decisions become `time_import_rule` rows, and every future import and every subsequent year classifies automatically against them. The `classification_status` and `resolved_by` columns stay in the schema and are still populated; nothing is removed.

**D3 — 2026 first, verified end to end, then 2025.** The same code path runs twice, so the second run is also the real re-import test. 2026 is the year with better rule coverage and the year reporting needs first.

**D4 — An edited Harvest row is detected and reported, never auto-corrected.** Hours are part of the identity, so editing a row in Harvest produces a *new* fingerprint: a naive re-import inserts the new version alongside the original rather than replacing it. Measured at 3 slots and −1.00 h over a four-day gap — rare and small, but silent if unhandled.

`DELETE` is forbidden, so it cannot be corrected in place. The reconciliation stage therefore reports, per person and month, where the database and the export disagree, and the correction is an adjusting entry in the current period — the pattern TS-11 already establishes for corrections. **The report is the deliverable; the fix is a human decision.**

**D5 — Imported entries take their rate and role snapshots from the export, not from `time_profile_rate`.** Measured: `Cost Rate` is populated on **100%** of rows in both years, and `Billable Rate` is populated on the billable rows and zero on the rest. The export also carries `Roles` — six distinct values, longest 29 characters, so `role_snapshot`'s `VARCHAR(64)` is ample.

This is both more faithful and simpler. More faithful because Harvest's own recorded rates are what was actually paid and billed for that work, where `resolveRateFor` would apply whatever Argos rate history happens to say. Simpler because it removes any need to invent 2025 rate history for the ~14 departed staff in §3 — their entries carry the rates Harvest recorded.

It does not weaken AC-13. Snapshots stay snapshots, frozen at insert and never recomputed; only their *source* differs for imported rows, and `entry_method = 'import'` records which rows those are.

**`Roles` is blank on some rows, and `role_snapshot` is `NOT NULL`.** Measured: **349 blank rows in 2026 and 1,377 in 2025**. So D5 needs a fallback, applied in this order and stopping at the first that yields a value:

1. the export's `Roles` value;
2. `resolveRateFor(rates, local_work_date)`'s `role_name` — the Argos rate row effective for **that date**, which is the module's own source of truth for role and is exactly what a logged entry would have used;
3. the literal `'Unknown'`.

Step 3 exists because the departed staff in §3 have no rate rows at all, so step 2 cannot resolve for them, and refusing the row would drop real history over a missing label. **`'Unknown'` must be a literal and not an empty string** — a blank role_snapshot would group silently alongside real roles in the Phase 4 role breakdown, where `'Unknown'` is visible and countable. Stage 5 reports how many rows landed on each step, so the size of step 3 is known rather than assumed.

**Reconciliation note:** ~582 rows in 2026 are marked `Billable? = yes` but carry a zero `Billable Rate`. Their `billable_amount` will be 0, which is what Harvest itself recorded. Reported, not corrected.

**D6 — The import creates no `timesheet_week` rows.** Restated from §5.6 because it is the single easiest thing to get wrong here. TS-12 and HM-08 require imported history to generate no outstanding-submission tasks, and §5.6 delivers that by having the importer create no week rows at all, letting `tracking_start_date` bound the outstanding query. All 29 seeded profiles have `tracking_start_date = '2026-08-01'`; every imported row predates it, so Phase 3's dashboard already treats them as historical. Creating week rows for 38,834 imported entries would put roughly two years × 40 people of un-submittable weeks in front of Payroll on day one.

## 5. Invariants that are easy to get wrong

**I1 — Loading and promotion are idempotent by different keys.** Loading relies on `uq_tir_fingerprint_row`; promotion relies on D1's occurrence-index fingerprint. Both must treat a duplicate-key error as "already present, skip" rather than as an error to surface, or a re-run aborts partway through instead of being a no-op.

**I2 — `entry_method = 'import'` and `source_system = 'harvest'` on every promoted row.** This is how an imported entry is told apart from a logged one forever after, and D5 depends on it being reliable.

**I3 — Promotion refuses while any staged row is unclassified, unmapped to a client, or unmapped to a profile.** All-or-nothing per load, not best-effort. A partial promotion is the worst outcome available: it produces a plausible-looking history that is quietly missing hours, and no `DELETE` to undo it. The refusal must name the counts so §3's prerequisites can be finished and the promotion re-run.

**I4 — No `timesheet_week` rows.** D6.

**I5 — Promote in batches inside a transaction per batch, and mind the pool.** The production pool is `connectionLimit: 5`, `waitForConnections: true`, no `queueLimit`. `weekReads.ts` documents the wedge this caused in Phase 3: a second pool acquisition inside an open transaction waits unbounded, and because it is a pool wait rather than a lock wait, `innodb_lock_wait_timeout` never breaks it. One connection per batch, acquired once, released in a `finally`, and never a nested acquisition.

**I6 — Latency is round-trip count.** ~200 ms per round trip through the proxy. 38,834 single-row inserts is over two hours of pure round trips. Multi-row `INSERT` batches are mandatory, not an optimisation.

**I7 — 38,834 entries exceeds Phase 4's 25,000-row report cap.** A full-history report will refuse with a 400 rather than truncate, which is D4 of the Phase 4 design working as designed. Expect it, and narrow the range or filter. Raising the cap is a separate decision and is deliberately not taken here.

## 6. Stages

Reversibility is the boundary between them. Stages 1–3 can be redone freely; stage 4 cannot.

| Stage | What it does | Reversible |
|---|---|---|
| 1 — Seed | `time_import_rule` from the JSON seed plus §3's combo decisions; `time_import_client_map` from §3's client decisions; inactive `time_profile` rows for §3's departed staff | Yes |
| 2 — Load | `parseHarvestCsv` → `time_import_row`, keyed by `(fingerprint, row_number)` | Yes — staging exists for this |
| 3 — Classify | `classifyRow` over the staged rows, writing `classification_status` and the suggested category | Yes |
| 4 — Promote | Staged rows → `time_entry`, snapshots from the export (D5), fingerprint per D1, no week rows (D6) | **No** |
| 5 — Reconcile | Hours per person per month, database against export; plus the D4 edited-slot report and the D5 zero-billable-rate report | Yes — read-only |

Stage 4 runs only on the project owner's explicit go-ahead, per load, after stage 5 has been run against the staged data and read.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Promotion drops the 132 repeated rows | D1, and stage 5 compares row counts and hours, not just totals |
| A re-export's edits double-count | D4 detects and reports; the correction is an adjusting entry, since `DELETE` is forbidden |
| Partial promotion leaves a plausible but incomplete history | I3 refuses rather than proceeding; there is no `DELETE` to undo one |
| Departed staff silently dropped | §3 requires their profiles up front; I3 refuses until they exist |
| 38,834 inserts wedge the 5-connection pool | I5 and I6: batched inserts, one connection per batch, no nesting |
| Imported history generates 40 people × 2 years of submission tasks | D6 |

---

## 8. Owner walkthrough

**Stages 1–3 and 5 are safe to re-run. Stage 4 is not.** Every step below is a `SELECT` or a reversible write except where marked **IRREVERSIBLE**. Nothing in this section has been executed as part of writing this design.

Run the whole walkthrough for 2026 before starting 2025 (D3).

### 1. Confirm the starting state

```sql
SELECT (SELECT COUNT(*) FROM time_entry)              AS entries,
       (SELECT COUNT(*) FROM time_import_row)         AS staged,
       (SELECT COUNT(*) FROM time_import_rule)        AS rules,
       (SELECT COUNT(*) FROM time_import_client_map)  AS client_map,
       (SELECT COUNT(*) FROM time_profile)            AS profiles,
       (SELECT COUNT(*) FROM timesheet_week)          AS weeks;
```

At the time of writing: 1 entry, 0 staged, 0 rules, 0 client mappings, 29 profiles, and whatever Phase 3's walkthrough left in `timesheet_week`. If `entries` or `staged` is far from that, an import has already been attempted — stop and find out what happened before running anything.

### 2. After stage 1 — the prerequisites are actually complete

```sql
SELECT COUNT(*) AS rules, SUM(confidence = 'high') AS high_confidence FROM time_import_rule;
SELECT COUNT(*) AS client_mappings FROM time_import_client_map;
SELECT id, display_name, is_active, user_id FROM time_profile WHERE is_active = 0;
```

Expect roughly 180 rules (38 seeded + ~142 combo decisions), ~14 client mappings, and ~14 inactive profiles. **Check the inactive profiles by name against the departed staff in §3** — a missing one means their hours are about to be refused by I3, which is the correct outcome but is easier to fix now.

### 3. After stage 2 — the load is complete and idempotent

```sql
SELECT COUNT(*) AS staged_rows, COUNT(DISTINCT source_fingerprint) AS distinct_fingerprints
  FROM time_import_row;
```
For the Aug 20 2026 file expect **18,030** rows and **17,896** distinct fingerprints — the gap is §2's 134 legitimately repeated rows, and seeing it here is the check that they survived the load.

**Then run stage 2 again on the same file.** The row count must not change. That is the idempotency guarantee, tested rather than asserted.

### 4. After stage 3 — classification is complete

```sql
SELECT classification_status, COUNT(*) AS rows, ROUND(SUM(src_hours), 2) AS hours
  FROM time_import_row GROUP BY classification_status;
```
Every row must be `auto` or `resolved`. **Any row still `review` or `unmapped` means a combo decision is missing**, and promotion will refuse (I3). This query is how you find what is left:
```sql
SELECT src_project, src_task, COUNT(*) AS rows, ROUND(SUM(src_hours), 2) AS hours
  FROM time_import_row
 WHERE classification_status IN ('review', 'unmapped')
 GROUP BY src_project, src_task
 ORDER BY rows DESC;
```

### 5. Before stage 4 — read the reconciliation

Run stage 5 against the staged data and read it. Hours per person per month must match the Harvest export. For 2026 the total is **26,915.32 hours** across **18,030 rows**; a discrepancy here is far cheaper to investigate now than after promotion.

### 6. Stage 4 — **IRREVERSIBLE**

**This inserts ~18,030 rows into `time_entry` in the only database, and there is no `DELETE` to undo it.** Give the go-ahead only after step 5 reads clean.

```sql
SELECT COUNT(*) AS imported,
       ROUND(SUM(minutes) / 60, 2) AS hours,
       COUNT(DISTINCT profile_id) AS people,
       MIN(local_work_date) AS earliest, MAX(local_work_date) AS latest
  FROM time_entry WHERE source_system = 'harvest';
```
Expect 18,030 rows and 26,915.32 hours, matching step 5 exactly. `entry_method` must be `'import'` on all of them (I2):
```sql
SELECT entry_method, COUNT(*) FROM time_entry WHERE source_system = 'harvest' GROUP BY entry_method;
```

**Confirm the repeated rows survived** — this is D1's whole purpose:
```sql
SELECT COUNT(*) AS rows, COUNT(DISTINCT source_fingerprint) AS distinct_fp
  FROM time_entry WHERE source_system = 'harvest';
```
Both numbers must be **18,030**. If `distinct_fp` is 17,896 and `rows` is 17,896, D1 is not in effect and 134 rows of real work were dropped.

**Confirm no week rows were created** (D6, I4):
```sql
SELECT COUNT(*) AS weeks_now FROM timesheet_week;
```
Unchanged from step 1. If it grew, the importer is creating submission obligations for two years of history.

### 7. After stage 4 — re-import really is a no-op

**Run stage 2, 3 and 4 again on the same file.** `time_entry` must not grow by a single row. This is the guarantee this whole design was built around, and it is the one thing worth proving against production rather than trusting.

Then load the **Aug 16** file — the older export — on top. Expect **0 new rows**, because every one of its rows is already present. That is the harder direction of the same test.

### 8. Check the reports Phase 4 shipped

Open Time Tracking → Reports. Team time over a month in 2026 should now show real volume. Confirm:
- A full-history range refuses with a 400 naming the row cap rather than truncating (I7).
- Utilization shows the departed staff's weeks bounded by their last entry, not running to today (Phase 4 D3).
- Submission status shows no new outstanding weeks for imported history (D6).

### 9. Then, and only then, 2025

Repeat steps 1–8 for the 2025 export: 20,804 rows and 29,001.48 hours. Expect more combo decisions at stage 1 — §2 measured 101 distinct combos needing review against 41 for 2026, because 2025's project and task names predate the current taxonomy.

---

## 8b. Cutover — open, deliberately

**Decided 2026-08-22: no action until a formal cutover date is set.** Recorded here because the state below is easy to misread later.

`tracking_start_date` is `2026-08-01` on all 29 active profiles, but the export runs to `2026-08-21` and **the team has not formally cut over** — Harvest is still where time is logged while this replacement is built. So three imported weeks sit after the go-live boundary and appear as outstanding submissions:

| Week | People | Hours | of which hourly-paid |
|---|---|---|---|
| 2026-08-03 | 29 | 923.80 | 579.65 |
| 2026-08-10 | 29 | 918.68 | 582.20 |
| 2026-08-17 | 20 | 380.08 | 225.35 |

**78 profile-weeks**, 1,387 hourly-paid hours. The week of 2026-07-27 is NOT among them: its Monday precedes `tracking_start_date`, so it is already historical.

**This is not the double-payment risk it first looks like.** Harvest has paid **through July only**, so those hours are unpaid everywhere — there is no path to paying them twice, and whether they are eventually settled through Harvest or through Argos is a cutover decision, not a defect.

**HM-08 is technically violated and substantively satisfied.** The requirement says imported history must not appear in outstanding-timesheet lists, and these weeks do. But they are *current unpaid work* that happens to have been captured in Harvest, not history: the ~950 un-submittable weeks of 2025 and early 2026 that HM-08 exists to keep off that screen are correctly excluded.

### What has to happen at cutover

1. **Set `tracking_start_date` to the real cutover date** on all active profiles. It is editable on the Profiles screen (`EDITABLE_PROFILE_FIELD_SET`), so this needs no code — 29 profiles, one field. Everything before it becomes historical and drops off the outstanding list.
2. **Decide how the gap weeks get paid** — the period between Harvest's last paid month and the cutover date, through Harvest or through Argos. Whichever, it should be a decision rather than a discovery.
3. **Run the final catch-up import** for anything logged in Harvest after 2026-08-21: `ph5-load` → `ph5-reconcile` → `ph5-promote`, one new `import_label` for that file (see the finding in §8a — a label is one export file, never a period).
4. **Then delete the four `ph5-*` scripts.** They have no use after this.

Note that after PR #827 utilization no longer reads `tracking_start_date` at all, so step 1 has no effect on historical reporting. Before that change, moving the date forward would have made the utilization gap worse.

---

## 8a. Walkthrough outcome — run 2026-08-22

The import ran to completion. **38,799 entries, 55,917.62 hours, 2025-01-01 to 2026-08-21**, across 43 people and 47 clients. Most of §8 was executed as part of the run rather than afterwards, so this records which checks genuinely happened and which did not.

### Verified

| Step | What was observed |
|---|---|
| 1 · Starting state | 1 entry, 0 staged, 0 rules, 0 client mappings, 29 profiles. As expected — nothing half-done |
| 2 · Prerequisites | 143 rules (38 workbook + 105 decisions, 15 workbook rules seeded INACTIVE where a decision superseded them), 11 client mappings, 14 inactive profiles. Then verified where it counts: classifying both exports against the rules **as stored** put all 38,834 rows on `auto` — proving the scope-precedence trap was actually avoided rather than merely reasoned about |
| 3 · Load and its idempotency | 18,030 and 20,804 rows staged, matching the files exactly. Distinct fingerprints 17,896 and 20,741 — the gap is §8.6's legitimately repeated rows surviving. **Re-running the same file inserted nothing** |
| 4 · Classification | Every row `auto`. Zero `review`, zero `unmapped` |
| 5 · Reconciliation | Staged totals matched both files exactly — 26,915.32 h and 29,001.48 h. Zero promotion blockers: no unclassified row, no missing category, profile or client |
| 6 · Promotion | 38,799 entries and 55,917.62 h, matching the dry run to the row. `entry_method = 'import'` on all of them; **distinct fingerprints equal to row count**, so D1 held and the repeated rows stayed separate; `timesheet_week` **unchanged at 1**, so D6 held and no submission task was created; zero staged rows left unlinked |
| 7 · Re-promotion | Re-running promotion proposed **0 inserts, 38,799 already present** |
| 9 · Both years | Done in one pass rather than serialised, since loading is reversible. Reported separately throughout |

### Not verified, and why

| Step | Reason |
|---|---|
| 7 · The harder direction — a **different** export re-imported after promotion | Dry-run at the STAGING level only, before promotion, and it is what exposed the finding below. The cross-export case at the PROMOTION level — D1's actual claim, that a re-exported file inserts only genuinely new entries — has never run against production. It is the single most important untested property here |
| 8 · Reports | Confirmed by the project owner as "report data looks good in testing". No specific per-view check is recorded, so treat the cost-column, CSV-header and N/A checks in the Phase 4 walkthrough (§13 steps 2, 3 and 5 of that document) as still outstanding |
| Phase 4 §13 step 9 · The caps refusing | Untested. 38,799 entries now exceed the 25,000-row cap, so a full-history report should return a 400 rather than truncate — worth confirming, since it is now reachable for the first time |
| Historical utilization | Blocked on a separate PR. On `main` the view is still bounded by `tracking_start_date = 2026-08-01`, so imported weeks stay invisible for active staff until that merges |

### Findings from running it

**Staging is idempotent per FILE, not per PERIOD.** Loading the older Aug 16 export under the label already holding the Aug 20 one proposed **1,167 inserts, not the 3** predicted. `time_import_row`'s key is `(source_fingerprint, source_row_number)` and the row number is the file position, so adding rows to an export shifts every later position and the same logical row looks new. This is exactly the hazard D1 identifies — and D1's occurrence-index fix was applied to `time_entry`, never to the staging table, whose key predates this phase. **One `import_label` per export file** is therefore a usage rule, not a preference. Nothing was written; it was caught as a dry run.

**18 Harvest rows carry negative hours** — internal StatBid corrections, −83.42 h, 14 of them one bulk correction of Saira Tehmin's Financial Planning in Oct–Dec 2025. `time_entry.minutes` is `SMALLINT UNSIGNED` and cannot hold them. Every affected group's net was positive and every field except hours was uniform within those groups, so on the owner's decision each collapsed to one entry holding its net: 53 source rows became 18 entries, each noting the correction it absorbed. Skipping them instead would have overstated by 83.42 h **and** left the uncorrected positives standing, showing Saira working hours she had already reversed.

**Minute rounding drifts the total by +0.82 h** over 55,916.80 h — 10,974 rows round by under a minute each. Inherent to ME-04 storing integer minutes where Harvest stores decimal hours. Accepted, and recorded here so a future reconciliation that matches to within a fraction of an hour is not read as a defect.

**All 1,726 blank-role rows fall through to the literal `'Unknown'`.** D5's middle fallback step — the rate row effective for that date — never fires, because every blank-role row belongs to departed staff who have no rate rows at all.
