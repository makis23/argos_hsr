# Time Tracking — Reconciliation Sheets

Starter spreadsheets for the parallel action items in the
[time tracking design spec](../2026-08-16-argos-time-tracking-design.md) §9.

Every row is pre-populated from `harvest_time_report_from2026-01-01to2026-12-31.csv`
(17,542 entries, 2026-01-01 → 2026-08-15). Columns prefixed `FILL_` are the
decision columns — everything else is context to decide with.

These can be filled in immediately. They do not depend on the database tables
existing, and the importer reads them later.

| File | Action item | Rows | What to fill in |
| --- | --- | --- | --- |
| `BA-4-person-reconciliation.csv` | BA-4 | 34 | Argos `user` id for each Harvest person, or mark as having no login (an inactive profile is created instead) |
| `BA-5-client-reconciliation.csv` | BA-5 | 35 | Confirm `clients.record_id` for each Harvest client name. Pre-matched against the live DB: 22 exact, 1 ambiguous, 12 needing a decision (candidates supplied) |
| `BA-6-entity-classification.csv` | BA-6 | **102** | `entity_type` and `default_billable` for every client. Pulled live, with `record_id`, `id`, `status` and existing `business_type` for context |
| `BA-7-unmapped-combos.csv` | BA-7 | 35 | Category, confidence, and rule summary for each legacy combo the August workbook never saw |
| `BA-8-profile-data.csv` | BA-8 | 34 | Role, timezone, expected weekly hours, paid-hourly, cost rate, billable rate, tracking start |

## Notes per sheet

**BA-5** is now matched against the live database, so most rows carry a suggestion
you only need to confirm. Read `match_confidence` first:

- `exact` (22 rows) — one `clients` row has this exact name. Copy
  `suggested_client_record_id` into the FILL column if you agree.
- `AMBIGUOUS` (1 row) — "Biddy Murphy" exists twice, as legacy `record_id=191`
  (Inactive) and UUID `record_id=293` (Active). Pick one.
- `NO MATCH` (12 rows) — the `evidence` column lists candidates found by fuzzy
  search, e.g. `All Volleyball` → "All Volleyball, Inc." (`record_id=186`) and
  `BLUEMOTH Hearing` → "Blue Moth Hearing" (`record_id=315`). Confirm or correct.

`StatBid` is deliberately unmatched: no such row exists yet. It is created by BA-12.

**Note the column is `record_id`, not `id`.** `clients.record_id` is the integer
primary key; `clients.id` is a nullable `varchar(255)` business identifier that
mixes legacy numeric strings with UUIDs. Foreign keys use `record_id`.

**BA-6** now lists **all 102 clients**, not just the 35 that appear in Harvest —
`time_entity_config` needs one row per client, not one per client with historical
time. Existing `business_type` (B2C/D2C/B2B/Other) is shown for context but is a
different concept: it is market segment, not whether the row is a real client.

**BA-7** has 35 rows because a legacy project·task combination can appear under
more than one scope, and `time_import_rule` is keyed on
`(scope, legacy_project, legacy_task)`. Together these cover 1,701 entries and
2,397.5 hours. The `scope` column is pre-filled — a rule you write for
`external_client` does not apply to the same combo under `poolaroo`.

`blank_note_entries` is the column to look at first. Where it is high — 90 of 93
rows for `Poolaroo · Strategic Planning & Execution`, 243 of 394 for
`SEM · Maintenance & Troubleshooting` — most of that combo will resolve to a
single default or to Unclassified Legacy regardless of what the notes say.
`distinct_notes` tells you whether the notes are worth reading at all.

Five of the 35 rows have no notes anywhere and can only be assigned a default.

**BA-8** only needs **current** values — one row per person. It is not a
compensation history exercise. Historical rates already ride on each Harvest entry
as a snapshot.

> ⚠️ **Do not commit BA-8 once it contains cost rates.** The template is safe;
> a filled-in copy is compensation data. Keep the completed version out of git.
