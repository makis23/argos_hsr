# Argos Time Tracking — Technical Design

**Status:** Draft for review
**Date:** 2026-08-16
**Source requirements:** [Harvest Replacement (Confluence)](https://statbid.atlassian.net/wiki/spaces/sb/pages/828702761/Harvest+Replacement) v1.0
**Scope:** Whole-system architecture. Implementation is sequenced into five phases (§10), each of which gets its own implementation plan.

---

## 1. Purpose

Replace Harvest with time tracking built into Argos. A team member records time against a client, StatBid, or Poolaroo; assigns it to a system module or paid-leave type; and submits the local Monday–Sunday week. Argos derives billability, utilization, labor cost, and payment-ready totals.

This document specifies the architecture, data model, and migration approach. It is also the source for the DDL proposal in §3.3, which is handed to Ruben for table creation.

### 1.1 What this document does not do

- It does not create, alter, or drop any database object. All DDL in §3.3 is a **proposal** requiring approval.
- It does not modify any shared Argos service, context, or filter component.
- It does not change queries in other modules. Where this design creates an opportunity for other modules to improve, that work is recorded in §12 as out of scope.

---

## 2. Architecture

### 2.1 Module placement

A new top-level Argos module, `time`, following the self-registration pattern in `docs/ADDING_MODULES.md`.

```
apps/client/src/modules/time/
  module.tsx                    self-registers with moduleRegistry
  daily/DailyTimeLog.tsx        primary entry surface
  weekly/WeeklyTimesheet.tsx    review and submit
  reports/                      six report views
  admin/                        profiles, entity config, review queue, payment prep
  components/                   shared within this module only
  hooks/

apps/server/src/modules/time/
  routes.ts
  controller.ts
  service.ts                    entry write path, week transitions
  services/
    capabilities.ts             permission resolver
    snapshots.ts                rate/role resolution
    duration.ts                 minutes <-> hours conversion
    validation.ts               daily cap, exception flags
    weeks.ts                    local-week derivation
    timer.ts
    reporting.ts                shared query builder
    export.ts                   permission-aware CSV
    import/                     Harvest load, classify, promote

packages/types/src/time/
  index.ts
```

Client module registration requires one line added to `apps/client/src/config/moduleLoader.ts`. That file is a registration manifest, not shared logic; adding a module to it is the documented procedure.

### 2.2 Permission model

The existing `module` / `module_user_rel` tables carry this with no new permission infrastructure.

| Argos permission | Role | Capabilities |
|---|---|---|
| `permission_access` | Team member | Log/edit/delete own time, view all team time and notes, submit own weeks, non-cost reports and exports |
| `permission_admin` | Time/finance admin | All of the above, plus edit others' time, override billability, view cost data, run payment prep, lock/reopen weeks, manage profiles and entity config, resolve the import review queue |

Server checks resolve through a **named capability resolver** (`services/capabilities.ts`) rather than testing the admin flag inline:

```ts
// apps/server/src/modules/time/services/capabilities.ts
canViewCost, canViewSubmissions, canLockPayment,
canEditOthersTime, canOverrideBillability, canManageProfiles
```

All currently resolve from the module `admin` flag. If a third tier is ever needed — someone who sees the submission dashboard but not cost rates — it becomes a change in this one file rather than across every report and export. See §11.

**Cost restriction is enforced by omission.** An unauthorized request never has cost columns placed into the SQL `SELECT` clause. Columns are chosen from the caller's capabilities before any row is read. This applies identically to on-screen reports and CSV export (EX-04).

### 2.3 Conventions

Per `CLAUDE.md`: raw `mysql2/promise` against `argosPool` only, parameterized queries throughout, connections released in a `finally` block, all types in `packages/types/src/time/`, all API calls via `env.API_URL`, both themes supported, no migration runner.

---

## 3. Data model

### 3.1 Principles

1. **Duration is stored as integer minutes.** Decimal hours are derived at export time and never stored (ME-04).
2. **`local_work_date` is a real `DATE` column,** not derived from a timestamp at query time. The timezone conversion happens once, at write. Week derivation is then pure date math.
3. **History reads snapshots, never the profile.** No reporting query joins from `time_entry` back to `time_profile` for a role or rate. This is what makes AC-13 true by construction rather than by discipline.
4. **Snapshots resolve by `local_work_date`, not by "now."** An entry backdated to March picks up March's cost rate and role. Frozen at creation; later edits to minutes or note never re-snapshot.
5. **Derived stays derived.** Hours totals, exception flags, and utilization are computed from entries at read time so they cannot drift when an entry is edited.

### 3.2 Table inventory

Thirteen new tables, plus one new column on the existing `clients` table.

| # | Table | Purpose |
|---|---|---|
| 1 | `time_category` | 13 system modules, 5 paid-leave types, 1 migration-only category |
| 2 | `time_entity_config` | Per-client default billability (time-tracking policy) |
| 3 | `time_profile` | 1:1 with `user`; timezone, paid-hourly, active status, tracking start |
| 4 | `time_profile_rate` | Effective-dated expected weekly hours, cost rate, billable rate |
| 5 | `time_entry` | The ledger |
| 6 | `time_timer` | At most one running timer per member |
| 7 | `timesheet_week` | Submission status, version, lock metadata |
| 8 | `payment_batch` | Payment-prep run: generated by/at, period |
| 9 | `payment_batch_week` | Which submission versions a batch froze |
| 10 | `time_audit_event` | Generic audit trail across entries, overrides, submissions, locks, profiles |
| 11 | `time_import_row` | Harvest staging, migration metadata, and review-queue backing store |
| 12 | `time_import_rule` | Migration mapping rules, in a table so extending them needs no deploy |
| 13 | `time_import_client_map` | Harvest client name → `clients.record_id`. Hand-filled; entity matching cannot be automatic (§3.3) |
| — | `clients.entity_type` *(new column)* | external / internal / lab — entity identity |

#### Why `entity_type` is on `clients` but `default_billable` is not

`entity_type` is identity: whether an entity is an external client, StatBid itself, or an internal lab is true regardless of whether time tracking exists. It belongs on the entity record, and other Argos modules benefit from having the vocabulary (§12).

`default_billable` is time-tracking policy. BL-01 requires it to be **administratively managed** — an admin can flip a specific entity's billability without changing what that entity is. It is read and written by this module only, so it lives in this module's table.

`time_entity_config` is **seeded with a row for every client** at install and `default_billable` is `NOT NULL`. There is deliberately no "missing row means billable" rule to get wrong.

### 3.3 DDL proposal

> **This DDL is a proposal and must not be executed without project-owner approval.** It is written for MySQL 8 / InnoDB.
>
> **BA-1 is complete — the column types below are verified, not assumed.** They were read from the live `argos` schema (MySQL 8.0.44-google) on 2026-08-16 via `information_schema`. An earlier draft of this document assumed `user.id` and `clients.id` were `INT UNSIGNED` and used `clients.id` as the foreign-key target. Both were wrong; see §3.3.1.

#### 3.3.1 What BA-1 found

| Assumption in the first draft | Verified reality |
|---|---|
| `clients.id` is the primary key | **The primary key is `record_id INT AUTO_INCREMENT`.** `id` is `varchar(255)` with a `UNIQUE` key — a business identifier, mostly numeric strings but at least one UUID (`009592b7-e07a-45cc-…`) |
| `clients.id` is `INT UNSIGNED` | `varchar(255) COLLATE utf8mb4_unicode_ci`, nullable |
| `user.id` is `INT UNSIGNED` | Plain signed `int NOT NULL AUTO_INCREMENT` |
| All tables are `utf8mb4` | `clients` is `utf8mb4_unicode_ci`; `user`, `module`, and `module_user_rel` are `utf8mb3_general_ci` |
| `clients` has no entity-type column | It already has `business_type varchar(20)` — see the note below |

**Every foreign key therefore targets `clients(record_id)`, not `clients(id)`, and every user reference is plain `INT`.** Because all foreign keys are integer columns, the charset split between `clients` and `user` does not affect them; new tables use `utf8mb4` to match the newest existing convention.

**`business_type` is not `entity_type`.** The existing column holds market segment — `B2C` (10), `D2C` (7), `B2B` (6), `Other` (2), `NULL` (77). It answers "what kind of business is this client," not "is this a real client at all." The two are independent and both are needed; the spec keeps them separate deliberately.

**Naming.** The column on every new table is `client_record_id`, not `client_id`. The longer name is deliberate: `clients` has both an `id` and a `record_id`, and a bare `client_id` would be read as the `varchar` business identifier by anyone who knows the table.

```sql
-- ---------------------------------------------------------------
-- 1. Categories
-- ---------------------------------------------------------------
CREATE TABLE time_category (
  id             INT          NOT NULL AUTO_INCREMENT,
  code           VARCHAR(64)  NOT NULL,
  display_name   VARCHAR(128) NOT NULL,
  category_type  ENUM('module','leave','legacy') NOT NULL,
  system_area    VARCHAR(64)  NULL,
  is_selectable  TINYINT(1)   NOT NULL DEFAULT 1,
  display_order  SMALLINT     NOT NULL DEFAULT 0,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_time_category_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- 2. Entity billability config (one row per client, seeded)
-- ---------------------------------------------------------------
CREATE TABLE time_entity_config (
  client_record_id INT        NOT NULL,
  default_billable TINYINT(1) NOT NULL,
  updated_by       INT        NULL,
  updated_at       TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (client_record_id),
  CONSTRAINT fk_tec_client FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_tec_updated_by FOREIGN KEY (updated_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Seeded with one row per client. **That is 102 rows, not ~35** — 102 clients exist, of which 34 are Active. Seeding all of them means an entry against a historically inactive client still resolves a billability default.

```sql
-- ---------------------------------------------------------------
-- 3. Team-member time profile
-- ---------------------------------------------------------------
CREATE TABLE time_profile (
  id                  INT          NOT NULL AUTO_INCREMENT,
  user_id             INT          NULL,          -- NULL for departed staff with no Argos login
  display_name        VARCHAR(128) NOT NULL,
  timezone            VARCHAR(64)  NOT NULL DEFAULT 'America/Los_Angeles',  -- IANA
  is_paid_hourly      TINYINT(1)   NOT NULL DEFAULT 0,
  is_active           TINYINT(1)   NOT NULL DEFAULT 1,
  tracking_start_date DATE         NULL,          -- outstanding-week generation starts here
  created_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_time_profile_user (user_id),
  CONSTRAINT fk_tp_user FOREIGN KEY (user_id) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

`user_id` is nullable so HM-01's inactive profiles for departed staff can exist. `UNIQUE` still permits multiple NULLs in MySQL, which is the desired behaviour. There are 33 rows in `user` against 34 people in the Harvest export, so at least one departed person will need a profile with no login.

```sql
-- ---------------------------------------------------------------
-- 4. Effective-dated rates and expected hours
-- ---------------------------------------------------------------
CREATE TABLE time_profile_rate (
  id                    INT           NOT NULL AUTO_INCREMENT,
  profile_id            INT           NOT NULL,
  effective_from        DATE          NOT NULL,
  role_name             VARCHAR(64)   NOT NULL,
  expected_weekly_hours DECIMAL(5,2)  NOT NULL,
  cost_rate             DECIMAL(10,2) NOT NULL,
  billable_rate         DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_by            INT           NULL,
  created_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tpr_profile_from (profile_id, effective_from),
  CONSTRAINT fk_tpr_profile FOREIGN KEY (profile_id) REFERENCES time_profile(id),
  CONSTRAINT fk_tpr_created_by FOREIGN KEY (created_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

No `effective_to`. The applicable row for a date is the one with the greatest `effective_from` less than or equal to it. A single column cannot produce overlapping or gapped ranges.

**Only one row per person is needed at go-live.** This table exists so future rate changes don't rewrite history and so backdated entries price correctly. It does **not** need to be backfilled with anyone's compensation history — historical entries carry their own rate snapshots straight from the Harvest export.

```sql
-- ---------------------------------------------------------------
-- 5. Time entry (the ledger)
-- ---------------------------------------------------------------
CREATE TABLE time_entry (
  id                    BIGINT        NOT NULL AUTO_INCREMENT,
  profile_id            INT           NOT NULL,
  client_record_id      INT           NOT NULL,
  category_id           INT           NOT NULL,
  local_work_date       DATE          NOT NULL,
  minutes               SMALLINT UNSIGNED NOT NULL,
  note                  TEXT          NULL,
  entry_method          ENUM('manual','timer','import') NOT NULL,

  -- frozen at creation, never recomputed
  role_snapshot         VARCHAR(64)   NOT NULL,
  cost_rate_snapshot    DECIMAL(10,2) NOT NULL,
  billable_rate_snapshot DECIMAL(10,2) NOT NULL,
  derived_billable      TINYINT(1)    NOT NULL,
  effective_billable    TINYINT(1)    NOT NULL,
  billability_override_reason VARCHAR(500) NULL,
  billability_override_by     INT      NULL,
  billability_override_at     DATETIME NULL,

  -- timer provenance
  started_at_utc        DATETIME      NULL,
  ended_at_utc          DATETIME      NULL,

  -- import provenance
  source_system         VARCHAR(32)   NOT NULL DEFAULT 'argos',
  source_fingerprint    CHAR(64)      NULL,

  created_by            INT           NULL,
  created_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uq_te_source_fingerprint (source_fingerprint),
  KEY idx_te_profile_date  (profile_id, local_work_date),
  KEY idx_te_client_date   (client_record_id, local_work_date),
  KEY idx_te_category_date (category_id, local_work_date),
  CONSTRAINT fk_te_profile  FOREIGN KEY (profile_id)       REFERENCES time_profile(id),
  CONSTRAINT fk_te_client   FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_te_category FOREIGN KEY (category_id)      REFERENCES time_category(id),
  CONSTRAINT fk_te_override_by FOREIGN KEY (billability_override_by) REFERENCES user(id),
  CONSTRAINT fk_te_created_by  FOREIGN KEY (created_by)    REFERENCES user(id),
  CONSTRAINT chk_te_minutes CHECK (minutes > 0 AND minutes <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Notes:

- **The week is derived, not stored.** `local_work_date` is already the member's *local* calendar date, so the Monday of its week is plain date arithmetic — `DATE_SUB(local_work_date, INTERVAL WEEKDAY(local_work_date) DAY)` — with no timezone involved. A stored `week_start_date` column would be redundant and could go stale if a member's timezone were corrected. Implemented and tested in `weeks.ts`.
- **Deletes are hard deletes.** There is no `deleted_at`. A soft-delete column would add `AND deleted_at IS NULL` to every query in the module forever, and omitting it once would silently corrupt a report. `time_audit_event` already records the deleted row's full prior value, which is what TE-08 requires.
- `source_fingerprint` is `UNIQUE` but nullable. MySQL permits multiple NULLs in a unique index, so entries created in Argos are unaffected while imported entries stay deduplicated. **See §8.6 — the export contains 132 duplicate fingerprints, so this constraint cannot be applied naively.**
- `client_record_id` is `NOT NULL` even for paid leave, because TE-02 requires an entity on every entry. Selecting a leave category in the UI auto-assigns the StatBid entity — which requires that a StatBid row exist (BA-12).
- Midnight-split timer entries are **not linked** to each other. TM-06 only requires that they land on the correct local dates.

```sql
-- ---------------------------------------------------------------
-- 6. Running timer (max one per member — enforced by the schema)
-- ---------------------------------------------------------------
CREATE TABLE time_timer (
  profile_id       INT      NOT NULL,
  client_record_id INT      NOT NULL,
  category_id      INT      NOT NULL,
  note             TEXT     NULL,
  started_at_utc   DATETIME NOT NULL,
  PRIMARY KEY (profile_id),
  CONSTRAINT fk_tt_profile  FOREIGN KEY (profile_id)       REFERENCES time_profile(id),
  CONSTRAINT fk_tt_client   FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_tt_category FOREIGN KEY (category_id)      REFERENCES time_category(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- 7. Timesheet week
-- ---------------------------------------------------------------
CREATE TABLE timesheet_week (
  id                 INT          NOT NULL AUTO_INCREMENT,
  profile_id         INT          NOT NULL,
  week_start_date    DATE         NOT NULL,
  status             ENUM('submitted','resubmission_required','payment_locked') NOT NULL,
  submission_version SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  submitted_at_utc   DATETIME     NULL,
  payment_locked_at  DATETIME     NULL,
  payment_locked_by  INT          NULL,
  reopened_reason    VARCHAR(500) NULL,
  updated_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tw_profile_week (profile_id, week_start_date),
  CONSTRAINT fk_tw_profile FOREIGN KEY (profile_id) REFERENCES time_profile(id),
  CONSTRAINT fk_tw_locked_by FOREIGN KEY (payment_locked_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

`week_start_date` lives here because it **is** this row's identity — unlike on `time_entry`, where it would be redundant.

**The `status` enum has three values, not four.** TS-02's fourth status, **Open**, is represented by the **absence of a row**. Every submission-status query must `LEFT JOIN` and coalesce a missing row to Open. This is the easiest thing in the design to get wrong.

```sql
-- ---------------------------------------------------------------
-- 8/9. Payment preparation
-- ---------------------------------------------------------------
CREATE TABLE payment_batch (
  id               INT      NOT NULL AUTO_INCREMENT,
  generated_by     INT      NOT NULL,
  generated_at_utc DATETIME NOT NULL,
  period_start     DATE     NOT NULL,
  period_end       DATE     NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_pb_generated_by FOREIGN KEY (generated_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_batch_week (
  batch_id                   INT           NOT NULL,
  timesheet_week_id          INT           NOT NULL,
  submission_version_at_lock SMALLINT UNSIGNED NOT NULL,
  hours                      DECIMAL(8,2)  NOT NULL,
  cost_amount                DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (batch_id, timesheet_week_id),
  CONSTRAINT fk_pbw_batch FOREIGN KEY (batch_id)          REFERENCES payment_batch(id),
  CONSTRAINT fk_pbw_week  FOREIGN KEY (timesheet_week_id) REFERENCES timesheet_week(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

`submission_version_at_lock` is what makes "what did we actually pay against" answerable after a week is reopened and edited.

`payment_batch` deliberately carries **no stored totals**. Batch hours and cost are summed from `payment_batch_week`, so there is one source of truth rather than two that can disagree.

```sql
-- ---------------------------------------------------------------
-- 10. Audit
-- ---------------------------------------------------------------
CREATE TABLE time_audit_event (
  id              BIGINT       NOT NULL AUTO_INCREMENT,
  actor_user_id   INT          NOT NULL,
  action          VARCHAR(64)  NOT NULL,   -- entry.create, entry.update, entry.delete,
                                           -- billability.override, week.submit, week.resubmit,
                                           -- week.lock, week.reopen, profile.update, rate.create
  record_type     VARCHAR(32)  NOT NULL,
  record_id       BIGINT       NOT NULL,
  prior_value     JSON         NULL,
  new_value       JSON         NULL,
  reason          VARCHAR(500) NULL,
  occurred_at_utc DATETIME     NOT NULL,
  PRIMARY KEY (id),
  KEY idx_tae_record (record_type, record_id),
  KEY idx_tae_actor_time (actor_user_id, occurred_at_utc),
  CONSTRAINT fk_tae_actor FOREIGN KEY (actor_user_id) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

Because deletes are hard deletes, `prior_value` on an `entry.delete` event is the only surviving record of the row. It must capture the full entry.

```sql
-- ---------------------------------------------------------------
-- 11. Harvest import staging / review queue
-- ---------------------------------------------------------------
CREATE TABLE time_import_row (
  id                  BIGINT       NOT NULL AUTO_INCREMENT,
  import_label        VARCHAR(64)  NOT NULL,
  source_fingerprint  CHAR(64)     NOT NULL,
  source_row_number   INT          NOT NULL,   -- disambiguates the 132 duplicate fingerprints

  -- raw Harvest columns, preserved verbatim (HM-07)
  src_date            DATE         NOT NULL,
  src_client          VARCHAR(255) NOT NULL,
  src_project         VARCHAR(255) NULL,
  src_task            VARCHAR(255) NULL,
  src_notes           TEXT         NULL,
  src_hours           DECIMAL(6,2) NOT NULL,
  src_billable        TINYINT(1)   NULL,
  src_first_name      VARCHAR(128) NULL,
  src_last_name       VARCHAR(128) NULL,
  src_roles           VARCHAR(255) NULL,
  src_billable_rate   DECIMAL(10,2) NULL,
  src_cost_rate       DECIMAL(10,2) NULL,

  -- classification
  suggested_category_id INT        NULL,
  final_category_id     INT        NULL,
  classification_status ENUM('auto','review','unmapped','resolved') NOT NULL DEFAULT 'unmapped',
  matched_rule_id       INT        NULL,
  resolved_by           INT        NULL,
  resolved_at           DATETIME   NULL,

  -- resolution
  resolved_profile_id    INT       NULL,
  resolved_client_record_id INT    NULL,
  promoted_entry_id      BIGINT    NULL,
  billability_diagnostic TINYINT(1) NOT NULL DEFAULT 0,

  created_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tir_fingerprint_row (source_fingerprint, source_row_number),
  KEY idx_tir_status (classification_status),
  KEY idx_tir_combo (src_project(100), src_task(100)),
  CONSTRAINT fk_tir_suggested FOREIGN KEY (suggested_category_id) REFERENCES time_category(id),
  CONSTRAINT fk_tir_final     FOREIGN KEY (final_category_id)     REFERENCES time_category(id),
  CONSTRAINT fk_tir_resolved_by FOREIGN KEY (resolved_by)         REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

**The uniqueness key is `(source_fingerprint, source_row_number)`, not the fingerprint alone.** The full-year export contains 132 rows whose fingerprint duplicates another row — the same person, date, client, project, task, hours, and note recorded twice. A bare `UNIQUE (source_fingerprint)` would silently discard them. Pairing the fingerprint with the source row number keeps idempotency (re-running the same file re-derives the same pairs) while preserving all 17,542 rows. See §8.6.

This table is **not throwaway**. It is both the migration staging table and the backing store for the bulk review-queue UI, and it retains the raw Harvest columns permanently for HM-07 audit. It outlives the import.

```sql
-- ---------------------------------------------------------------
-- 12. Migration mapping rules
-- ---------------------------------------------------------------
CREATE TABLE time_import_rule (
  id             INT          NOT NULL AUTO_INCREMENT,
  scope          ENUM('external_client','statbid_internal','poolaroo','any') NOT NULL DEFAULT 'any',
  legacy_project VARCHAR(255) NOT NULL,
  legacy_task    VARCHAR(255) NOT NULL,
  category_id    INT          NULL,      -- NULL means "always route to review"
  confidence     ENUM('high','medium','low') NOT NULL,
  rule_summary   VARCHAR(500) NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tirule_rule (scope, legacy_project, legacy_task),
  CONSTRAINT fk_tirule_cat FOREIGN KEY (category_id) REFERENCES time_category(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------
-- 13. Harvest entity name -> client mapping (BA-5)
-- ---------------------------------------------------------------
CREATE TABLE time_import_client_map (
  harvest_client_name VARCHAR(255) NOT NULL,
  client_record_id    INT          NOT NULL,
  PRIMARY KEY (harvest_client_name),
  CONSTRAINT fk_ticm_client FOREIGN KEY (client_record_id) REFERENCES clients(record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

This thirteenth table exists because entity matching cannot be automatic. Only **23 of the 35** Harvest client names match a `clients.name` exactly, and `clients` contains duplicate names across two ID generations — "Biddy Murphy" exists as both legacy `id=1338` (Inactive) and UUID `id=009592b7-…` (Active). Fuzzy matching would silently attach hours to the wrong client row. The importer resolves entities through this table only, and refuses to promote a staged row whose `src_client` has no mapping.

```sql
-- ---------------------------------------------------------------
-- 14. New column on the existing shared clients table
-- ---------------------------------------------------------------
ALTER TABLE clients
  ADD COLUMN entity_type ENUM('external','internal','lab')
  NOT NULL DEFAULT 'external' AFTER business_type;
```

> The `external` default means every existing row keeps client semantics and **no existing query changes behaviour**. StatBid and Poolaroo are then updated by hand (BA-6). Adopting the column elsewhere in Argos is separate follow-up work — see §12.
>
> This sits next to the existing `business_type` deliberately. The two are independent: `business_type` is market segment (B2C / D2C / B2B / Other), `entity_type` is whether the row is a real external client at all.

### 3.4 Seed data

| Target | Rows | Content |
|---|---|---|
| `time_category` | 19 | The 13 system modules from requirements §3.1, the 5 paid-leave types from §3.2, and `unclassified_legacy` with `category_type = 'legacy'` and `is_selectable = 0` |
| `time_entity_config` | **102** | One per client — all of them, not just the 34 Active, so an entry against a historically inactive client still resolves a billability default |
| `time_profile` | ~34 | One per person in BA-8; `user` holds 33 rows against 34 people in the export, so at least one departed person needs `user_id = NULL` |
| `time_profile_rate` | ~34 | One current row per profile. No history — see §3.3 |
| `time_import_rule` | 38 | The August workbook's rules, plus BA-7's additions for the 35 unmapped scope+combos |
| `time_import_client_map` | 35 | Hand-filled from BA-5 |
| `clients` | **1 new row** | StatBid — see below |
| `module` / `module_user_rel` | 1 + grants | The `time` module row and its permission grants (BA-3) |

`is_selectable = 0` is enforced **server-side** in the entry write path, not only by omitting the option from the dropdown (AC-15).

#### 3.4.1 StatBid must be created as a client row

BA-1 established that **`clients` contains Poolaroo (`record_id = 179`, `id = '1440'`) but no StatBid row at all.** An earlier draft of this document assumed both existed; only one does.

This matters more than it might appear. StatBid-internal work is the largest single slice of Harvest history — 26 of the 38 legacy mapping rules are scoped `statbid_internal` — and the model requires an entity on every entry (TE-02), including paid leave, which auto-assigns StatBid.

**Decision: create a StatBid row in `clients`** rather than making the entity reference nullable or introducing a separate internal-entity table. It matches how Poolaroo is already represented, keeps `client_record_id NOT NULL`, keeps the entity selector a single query, and adds no new concept. This is a data insert into a shared table, so it needs project-owner approval as BA-12 — it is not covered by the DDL approval.

```sql
-- BA-12. Requires explicit project-owner approval; not part of the DDL set.
INSERT INTO clients (id, name, status, business_type, entity_type, include_in_alerts)
VALUES ('statbid', 'StatBid', 'Active', NULL, 'internal', 0);

-- Then classify the two internal entities (BA-6):
UPDATE clients SET entity_type = 'lab' WHERE record_id = 179;  -- Poolaroo
```

`clients.id` is `varchar(255)` and already mixes legacy numeric strings with UUIDs, so a readable slug is a legitimate value. `clients.name` is `varchar(30)`, which 'StatBid' fits comfortably.

---

## 4. Entry, timer, and billability

### 4.1 Primary surface: the daily log

The main entry screen shows one date — defaulting to today in the member's configured timezone (ME-02) — as a list of that day's entries with a running total. Time is added by:

- **Manual entry:** two dropdowns (client/entity, then module-or-leave-type), duration in hours and minutes, optional note.
- **Timer:** the same two selections, then start; stop later to create the entry.

Both dropdowns are **fully browsable, type-to-search lists**. There are only ~35 clients and 19 categories, so the complete list is always reachable. Recent selections appear as a short section pinned to the top of each list for the fast path (TE-07 — derived from the member's last 30 days, top 8 by frequency, no stored preference), with the full list immediately below. Nothing is hidden behind a truncated recents list.

Past dates are reachable and editable, subject to the week-status rules in §5 (ME-03).

### 4.2 One write path

Manual entry and timer-stop both funnel through a single `createEntry` service function, so validation and snapshot resolution cannot diverge between them. `entry_method` records which door the entry came through.

`createEntry` performs, inside one transaction:

1. Resolve the profile and its timezone.
2. Call `touchWeek` (§5.2) — this **rejects the write** if the week is Payment Locked.
3. Resolve snapshots from `time_profile_rate` **effective for `local_work_date`** — role, cost rate, billable rate.
4. Derive billability (§4.4).
5. Lock the member's rows for that date and validate the 24-hour daily cap (§4.3).
6. Insert, then write a `time_audit_event`.

### 4.3 Validation

| Rule | Implementation |
|---|---|
| TE-02 | All of date, client, category, minutes required; `minutes > 0` at both the app layer and the `CHECK` constraint |
| ME-04 | Zero and negative durations rejected |
| TE-09 (single entry ≤ 24h) | `CHECK (minutes <= 1440)` |
| TE-09 (daily total ≤ 24h) | Read-then-write, so it runs inside the transaction with the member's rows for that date locked. Two concurrent inserts cannot both pass |
| TE-10 (>16h entry, week >120% expected) | **Derived at read time**, never stored. Materializing these into `timesheet_week` would let them drift the moment an entry is edited |

**Timer stop that would breach the daily cap.** TE-09 says reject, but rejecting on stop discards genuinely elapsed tracked time with no recourse for the member. The cap is a data-quality guard, and TE-10 already establishes flagging as the pattern for suspicious-but-real time. **Decision: a timer stop that would exceed 24 hours for the date saves the entry and flags it for review rather than failing.** Manual entry still rejects, because the member can simply enter a different number.

### 4.4 Billability

Two columns, not one:

- `derived_billable` = `false` if the category is a leave type, otherwise the entity's `time_entity_config.default_billable` (BL-02, BL-03).
- `effective_billable` = the admin override when one exists, otherwise `derived_billable`.

Storing both means BL-06's migration diagnostics — where Harvest's billable value disagrees with current Argos defaults — are a plain column comparison rather than a lost distinction. Both are snapshotted, so changing an entity's default later cannot alter historical entries (BL-05).

Team members never see a billable checkbox (BL-03). An admin override requires a reason and writes an audit event (BL-04).

### 4.5 Timer

`time_timer` holds at most one row per member; the primary key on `profile_id` makes TM-02 **unbreakable at the schema level** rather than dependent on application logic. Start writes the row; stop deletes it and creates the entry in the same transaction.

Elapsed time is computed from `started_at_utc` against stop time, so TM-03's survive-navigation-and-logout requirement needs no additional work — the timer is server state, and the client only renders it.

**Midnight crossing (TM-06).** On stop, both timestamps are converted to the member's timezone. If the local dates differ, one entry is written per local date. A forgotten timer spanning three or more days splits across all of them rather than failing. The split entries are not linked to each other — TM-06 only requires that they land on the correct local dates.

### 4.6 Editing

A member may edit or delete their own entries; an admin may edit anyone's (TE-08). Every mutation writes a `time_audit_event` with prior and new values, and calls `touchWeek`. Edits never re-resolve snapshots — the frozen role and rates stay frozen.

---

## 5. Weekly submission and payment lock

### 5.1 Week identity and status

A week is `(profile_id, week_start_date)`, where `week_start_date` is the Monday of the entry's `local_work_date` (TS-01). Because `local_work_date` is already a local calendar date, that Monday is plain date arithmetic — `DATE_SUB(local_work_date, INTERVAL WEEKDAY(local_work_date) DAY)` — with no timezone conversion at query time. `timesheet_week` stores the Monday because it *is* that row's identity; `time_entry` does not, because there it would be redundant.

**Status is stored** rather than derived, because TS-06 is a transition, not a computation: editing an entry in a Submitted week moves it to Resubmission Required, and nothing about the entries themselves records that this happened.

> **The single most error-prone point in this design.** An unsubmitted week has **no `timesheet_week` row**. Every submission-status query must `LEFT JOIN` and coalesce a missing row to `Open`. The submission dashboard (TS-08) therefore **cannot be driven from `timesheet_week` alone** — it must generate the expected set of weeks for each active profile from that profile's `tracking_start_date` forward, then left-join against `timesheet_week`.

### 5.2 `touchWeek` — the enforcement linchpin

Every entry create, edit, and delete calls `touchWeek(profileId, localWorkDate)`:

- Week has no row, or status is `resubmission_required` → no action.
- Status is `submitted` → flip to `resubmission_required` (TS-06).
- Status is `payment_locked` → **reject the write** (TS-10).

This is the single enforcement point for both rules and it lives in the service layer, so hitting the API endpoint directly cannot bypass it. A submitted week is otherwise not hard-locked (TS-05).

### 5.3 Submission

Submission (TS-03) upserts the `timesheet_week` row, increments `submission_version`, stamps `submitted_at_utc`, and writes an audit event. Prior submissions survive in `time_audit_event`, satisfying TS-07 without versioning the week row itself.

Submission is **refused while the member has a running timer** (TS-04). The submission view shows weekly totals and any long-entry or high-hours flags before the member confirms.

### 5.4 Weekly view

The weekly Mon–Sun view is a **review-and-submit surface, not the entry surface.** It shows the day-by-day breakdown, totals by client and category, exception flags, and the submit action. Entries can be corrected in place, but the daily log remains where time is logged.

### 5.5 Payment preparation and lock

Generating the payment-prep export:

1. Selects submitted weeks for hourly-paid members in the period, **excluding** Open and Resubmission Required weeks (§7.2 of requirements).
2. Creates a `payment_batch` recording who generated it, when, and over what period.
3. Writes one `payment_batch_week` per included week, capturing the exact `submission_version_at_lock`, hours, and cost. Batch totals are summed from these rows rather than stored.
4. Sets those weeks to `payment_locked` (TS-09).

An admin may reopen a locked week with a required reason; this writes an audit event and returns the week to `submitted`. The batch's frozen version is untouched, so what was actually paid remains answerable after the fact.

**TS-11 is policy, not mechanism.** "Record corrections as an adjustment in the next payment period rather than rewriting the paid period" cannot be enforced by the schema. The reopen path exists and is audited; the guidance belongs in the reopen dialog's copy. This spec does not pretend a constraint enforces it.

### 5.6 Imported history (TS-12) without a fifth status

Requirements TS-02 permits exactly four statuses, but TS-12 requires imported Harvest weeks to generate no outstanding-submission tasks. Rather than add an "Imported History" status:

- The importer creates **no `timesheet_week` rows at all**.
- `time_profile.tracking_start_date` bounds the outstanding-weeks query.

History is silent by construction and the four-status rule holds.

---

## 6. Reporting and export

### 6.1 Shared query builder

All six views in requirements §8 are built on one query builder rather than six hand-written report services. Filters — date range, member, role, client, category, billable status — compose identically everywhere, which is what makes EX-04's "exports respect the same permission checks" true rather than aspirational.

| View | Cost restricted |
|---|---|
| Team time | No |
| Utilization | No |
| Client labor | Yes |
| Payment preparation | Yes |
| Paid leave | Opt-in (see §6.4) |
| Submission status | Admin only |

### 6.2 Utilization (§7.1)

```
adjusted_expected = MAX(0, expected_weekly_hours − paid_leave_hours)
utilization       = billable_hours / adjusted_expected
```

`expected_weekly_hours` comes from the `time_profile_rate` row effective for **that** week. A zero denominator renders `N/A`. The result is **not capped**, so a 130% week stays visible.

### 6.3 Role means the snapshot

"Role" as a report filter or grouping uses `time_entry.role_snapshot`, **not** the member's current role. Promoting someone must not retroactively rewrite last quarter's role breakdown (AC-13).

### 6.4 Ambiguities resolved

Three points in requirements §8 admit more than one reading. This spec picks one:

1. **Paid leave cost restriction** — requirements say "No, unless cost is included." *Decision:* the leave report carries no cost columns by default; admins get an opt-in toggle that adds them.
2. **Utilization for partial employment** — requirements are silent. *Decision:* weeks outside a profile's **employment range** are **excluded from the denominator entirely**, rather than counted as 0% utilized, which would otherwise drag every historical average down.

   *Amended 2026-08-22.* This originally read "`tracking_start_date`→deactivation range". Neither end of that is usable: there is no deactivation column (Phase 4 design D3), and `tracking_start_date` carries a different meaning — it is what marks a week historical so imported history generates no outstanding submission task (§5.6, TS-12, HM-08). Bounding utilization by it too meant the two could not both be satisfied once Harvest history was imported. **Both ends are now derived from the entries themselves** — the first and last week the profile actually logged time (Phase 4 design D3 and D3a). `tracking_start_date` means submissions and nothing else.
3. **Billable amount** — `billable_rate_snapshot × hours` is exported for analysis and is explicitly **not** recognized revenue (requirements §7.2). Column names and UI labels must say `billable_amount`, never `revenue`.

### 6.5 Export

CSV export **buffers the response** rather than streaming. The largest plausible export is the full history at roughly 17,500 rows, which is a few megabytes — well within what a normal response can carry. Streaming is a deliberate non-goal for the MVP; add it if a real export ever proves too large.

- Decimal hours are computed from stored minutes at write time (ME-04) — never stored, never round-tripped.
- Column names are stable and machine-readable (EX-05); once published they are treated as an interface.
- The column set is chosen from the caller's capabilities **before any row is read** (§2.2).
- General exports carry the EX-02 column set; authorized cost exports add the EX-03 columns.

---

## 6a. Category and entity administration (Phase 1b)

The 19 seeded categories are a starting taxonomy, not a fixed one. An admin can add a category, rename one, change its `system_area`, reorder the list, and retire one from use. The same screen edits an entity's billability default.

### 6a.1 What may change, and what may not

`time_entry.category_id`, `time_timer.category_id`, `time_import_rule.category_id`, and both `time_import_row` category columns are foreign keys to `time_category`. That constrains the edit surface:

| Field | Editable | Why |
| --- | --- | --- |
| `display_name` | Yes | Cosmetic. Reports group by `code`, not the label. |
| `system_area` | Yes | The link to an Argos module. Nothing derives from it. |
| `display_order` | Yes | Presentation only. |
| `is_selectable` | Yes — this is how a category is retired | Hides it from the entry dropdowns while every historical entry keeps resolving. |
| `category_type` | Admin-only, with a warning | `deriveBillable` treats `leave` as non-billable, so this changes what *new* entries derive. History is unaffected because billability is snapshotted per entry (BL-05). |
| `code` | **No** | The stable identifier. `time_import_rule` maps Harvest project/task pairs to categories by code, and the reconciliation figures are keyed on it. Changing a code silently invalidates the migration audit trail. |
| Deletion | **No** | A hard delete is impossible while entries reference the row, and permitting it for unreferenced rows only would give the same button two different behaviours. Retire via `is_selectable = 0` instead. |

**There are no hard deletes on this screen.** Retiring a category sets `is_selectable = 0`; the row and every entry pointing at it survive. This is why `is_selectable` exists in the schema rather than a `deleted_at`.

### 6a.2 Capability and audit

Category and entity-config writes require `canManageProfiles` — the same capability that gates profile and rate management, since all three are reference-data administration. Every write emits a `time_audit_event` recording the prior value, so a taxonomy change is answerable later.

### 6a.3 Endpoints

Added to §7:

| Method | Route | Capability |
| --- | --- | --- |
| `POST` | `/admin/categories` | `canManageProfiles` |
| `PATCH` | `/admin/categories/:id` | `canManageProfiles` |
| `PUT` | `/admin/entity-config/:clientRecordId` | `canManageProfiles` |

`GET /categories` and `GET /entity-config` stay at module-access level: reading the taxonomy is what the daily log needs, and Phase 1's goal is that a team member can see it.

---

## 7. API surface

All routes under `/api/time`, mounted from the module's own router.

| Method | Route | Capability |
|---|---|---|
| `GET` | `/entries?date=` | access (own or any — all time is visible) |
| `POST` | `/entries` | access |
| `PATCH` | `/entries/:id` | access (own) / `canEditOthersTime` |
| `DELETE` | `/entries/:id` | access (own) / `canEditOthersTime` |
| `POST` | `/entries/:id/billability-override` | `canOverrideBillability` |
| `GET` | `/timer` | access |
| `POST` | `/timer/start` · `/timer/stop` | access |
| `GET` | `/weeks/:weekStart` | access |
| `POST` | `/weeks/:weekStart/submit` | access |
| `GET` | `/weeks/outstanding` | `canViewSubmissions` |
| `POST` | `/weeks/:id/reopen` | `canLockPayment` |
| `GET` | `/reports/:view` | per-view; cost columns gated by `canViewCost` |
| `GET` | `/reports/:view/export.csv` | same checks as the view |
| `POST` | `/payment-batches` | `canLockPayment` |
| `GET`/`PUT` | `/admin/profiles`, `/admin/entity-config` | `canManageProfiles` |
| `GET`/`POST` | `/admin/import/*` | admin |

---

## 8. Harvest migration

### 8.1 Revised scope — the workbook does not cover the target file

The mapping workbook (`Argos_Harvest_Historical_Mapping.xlsx`) was built against the **August-only** export. The file to be imported is the full-year export. These are very different jobs:

| | August workbook | `harvest_time_report_from2026-01-01to2026-12-31.csv` |
|---|---|---|
| Entries | 947 | **17,542** |
| Hours | 1,509.91 | **26,155.91** |
| People | 27 | **34** |
| Clients | 24 | **35** |
| Project·Task combos | 38 | **63** |
| Actual date span | August 2026 | 2026-01-01 → 2026-08-15 |

Applying the workbook's 38 rules to the full year:

| Outcome | Entries | Share | Hours |
|---|---|---|---|
| Automatic (high confidence) | 5,571 | 31.8% | 12,194.9 |
| Review (rule says "varies by note") | 10,270 | 58.5% | 11,563.5 |
| Unmapped (combo the workbook never saw) | 1,701 | 9.7% | 2,397.5 |

**11,971 entries require human judgment, and roughly 4,900 of those have a blank note** — no evidence to judge from at all.

> **Figures corrected 2026-08-16.** This section originally cited 4,972 / 10,923 / 1,647. That came from a scope-blind approximation that collapsed each project·task pair to one status, forcing `Comms & Project Management | Calls` — Automatic for external clients but Review for StatBid internal — to Review everywhere. The numbers above preserve the workbook's `Scope` column, which is what `time_import_rule` is keyed on, and were measured by running the real rule seed against the real export. The conclusion is unchanged: roughly two thirds of history needs human judgment.

The 35 unmapped scope·project·task combinations include substantial volume:

| Scope · Combo | Entries | Hours |
|---|---|---|
| poolaroo · `Poolaroo · Strategic Planning & Execution` | 93 | 610.9 |
| external · `SEO · Growth Projects` | 296 | 415.4 |
| external · `SEM · Maintenance & Troubleshooting` | 394 | 334.9 |
| external · `SEO · Maintenance & Troubleshooting` | 126 | 231.2 |
| poolaroo · `Poolaroo · Growth Projects` | 50 | 169.6 |
| external · `SEM · Growth Projects` | 128 | 157.4 |
| external · `Comms & Project Management · Other Comms (emails, etc)` | 163 | 106.6 |
| statbid · `Human Resources · Recruiting` | 74 | 62.4 |
| *(27 further combos)* | 377 | 309.1 |

Five of the 35 have no note on any row, so they can only ever receive a default.

This is why migration is rule-driven with a bulk review UI rather than a spreadsheet exercise. Resolving 11,971 rows by hand in a workbook is not a realistic deliverable.

### 8.2 Stage 1 — Load

The CSV lands in `time_import_row` verbatim, every source column preserved (HM-07). `source_fingerprint` is a SHA-256 of date, person, client, project, task, hours, and notes; the `UNIQUE` constraint makes re-running the load a no-op rather than a duplication (HM-06). Nothing is interpreted at this stage.

### 8.3 Stage 2 — Classify

Classification matches each staged row against `time_import_rule` on scope/project/task and stamps a suggested category plus a status:

- `auto` — high-confidence rule
- `review` — rule exists but says "varies by note"
- `unmapped` — no rule matched
- `resolved` — a human decided

Reclassification is idempotent and **never overwrites a `final_category_id` a human has set.**

**The review queue UI** is what makes 11,971 rows tractable. Admins filter staged rows by project·task combo, read the note text, multi-select, and assign a category to hundreds of rows at once. Because roughly 4,900 rows have no note, the queue supports **"assign every blank-note row in this combo to X"** as a single action.

Rows never resolved fall to `unclassified_legacy` (HM-04, HM-09), which is reportable but `is_selectable = 0` so it can never be chosen for new time (AC-15).

### 8.4 Stage 3 — Promote

Resolved rows become `time_entry` records with:

- Legacy role, cost rate, and billable rate carried as entry snapshots (HM-05).
- Harvest's original billable value preserved (HM-10). Where it disagrees with the current Argos default, `billability_diagnostic` is set — recorded as a diagnostic, **never silently rewritten** (BL-06).
- `source_system = 'Harvest'` and `entry_method = 'import'`.
- **No `timesheet_week` rows** (§5.6).

`promoted_entry_id` on the staging row makes promotion re-runnable and reversible.

### 8.5 Prerequisites this stage cannot resolve itself

Two reconciliations require human judgment and must be complete before promotion runs. Both are §9 action items.

- **People (HM-01).** 34 names in the export map to Argos `user` rows. Departed staff with no Argos login get an inactive `time_profile` with `user_id = NULL`.
- **Clients (HM-02).** 35 Harvest client names map to `clients.record_id` through `time_import_client_map`. BA-1 measured the overlap: **only 23 of 35 match a `clients.name` exactly.** The 12 that do not are `All Volleyball` (stored "All Volleyball, Inc."), `BLUEMOTH Hearing`, `Brobinson`, `Cycling Frog`, `JMC`, `Link Imaging LLC`, `MyBinding`, `Poolaroo, Inc.` (stored "Poolaroo"), `Prepac Manufacturing`, `SFL Decor LLC (dba Fauxliage)`, `StatBid` (does not exist — BA-12), and `Weaver Leather`.

  **No automatic matching, not even on exact names.** `clients` holds duplicate names across two ID generations — "Biddy Murphy" exists as both legacy `id = '1338'` (Inactive) and UUID `id = '009592b7-e07a-…'` (Active) — so an exact name match can still resolve to the wrong row. The importer refuses to promote a staged row whose `src_client` has no explicit mapping.

### 8.6 The export contains 132 duplicate rows, and they are real work

Running the Phase 0 classifier over the full-year export found that **17,542 rows collapse to 17,410 distinct fingerprints**: 119 fingerprints appear more than once, accounting for 132 extra rows.

Those 132 rows total **74.47 hours** — 0.28% of the 26,155.91-hour import.

The pattern is unambiguous:

| Signal | Finding |
|---|---|
| Who | **119 of the 132 are one person**, Stephen Mahlum. The rest are scattered singles |
| What | **96 are `SEM / Feed Management Tasks`**; the remainder are maintenance and short calls |
| Duration | Overwhelmingly short and repetitive — 78 are 0.5h, 23 are 0.25h, 12 are 1.0h |
| Notes | 112 of the 119 groups have a blank note |
| Position in file | **Only 5 of 132 sit next to their twin.** The rest are scattered across the export |

**These are genuine repeated entries, not double-entry or an export artefact.** A duplicated export would produce adjacent rows; these are scattered, meaning they were entered separately at different times. Several half-hour feed-management tasks for the same client on the same day, logged without notes, is exactly what queue-based maintenance work looks like. Where notes do exist they repeat legitimately too — Theresa Gollini logged "Google//Outdoor Research Sync" twice at 0.5h on 2026-01-07.

Nothing about the data suggests error, so nothing should be discarded. HM-06 specifies a `UNIQUE` constraint on `source_fingerprint`; applied naively that would silently drop 132 rows of real work. §3.3 therefore keys uniqueness on `(source_fingerprint, source_row_number)`: re-running the same export re-derives the same pairs, so the load stays idempotent, while every row survives.

Deduplicating on load is rejected. It would silently decide that a legitimately repeated entry was an error, and the hours are already paid.

---

## 9. Blocking action items

These gate implementation. Items marked **Parallel** can be worked immediately, in parallel with both Ruben's table creation and application coding, because they are delivered as spreadsheets the importer ingests — they do not require the tables to exist.

| # | Item | Owner | Blocks | Parallel |
|---|---|---|---|---|
| ~~**BA-1**~~ | ~~Verify FK column types.~~ **DONE 2026-08-16.** Read from the live schema; §3.3 corrected. Findings in §3.3.1 — the FK target was wrong (`clients.record_id`, not `clients.id`), `user.id` is signed `int`, and there is no StatBid row | — | — | Complete |
| **BA-2** | Review and approve the §3.3 DDL, then create the **13** tables and the `clients.entity_type` column. The FK types are now verified against the live schema (§3.3.1), so this should be a review rather than a correction | Project owner → Ruben | All coding | — |
| **BA-3** | Insert a `time` row into the `module` table and grant `module_user_rel` access/admin. Existing ids are 1 admin, 2 clients, 6 sem, 8 seo, 10 dev-tools, 11 alerts, 13 reports — `id` is `AUTO_INCREMENT`, so the next is 14. `module` also requires the four `color_*` columns | Ruben | Any permission-gated route | — |
| **BA-4** | **Person reconciliation sheet.** 34 Harvest names → Argos `user` id, or "no login — create inactive profile" | Project owner | Migration promotion | **Yes** |
| **BA-5** | **Client reconciliation sheet.** 35 Harvest client names → **`clients.record_id`** (the integer PK, not the `varchar` `id`). Only 23 match a `clients.name` exactly, and the table holds duplicate names across two ID generations, so all 35 must be confirmed by hand — no fuzzy matching | Project owner | Migration promotion | **Yes** |
| **BA-6** | **Entity classification sheet.** For all **102** clients (not 35 — that was the Harvest subset): `entity_type` and `default_billable`. Poolaroo is `record_id = 179` → lab; StatBid → internal once BA-12 creates it. Both nonbillable | Project owner | Billability derivation; entity config seed | **Yes** |
| **BA-7** | **Mapping rules for the 35 unmapped scope+combos** (§8.1). Extend the workbook's rule set to cover the full-year export | Project owner / Shilo | Classification quality | **Yes** |
| **BA-8** | **Current profile data** for all active members: role, IANA timezone, expected weekly hours, paid-hourly flag, current cost rate, current billable rate, `tracking_start_date`. **One row per person — no rate history needed.** Historical rates come from the Harvest export as per-entry snapshots | Project owner / Saira | Snapshot resolution | **Yes** |
| **BA-9** | **Go-live date decision.** Sets `tracking_start_date` and the boundary between imported history and live tracking | Project owner | Outstanding-week generation | **Yes** |
| **BA-10** | Confirm who receives module `admin` (time/finance admin) | Project owner | Permission grants | **Yes** |
| **BA-12** | **Create the StatBid client row** (§3.4.1). A single `INSERT` into the shared `clients` table — data, not DDL, so the DDL approval does not cover it. Without it, no internal time and no paid leave can be recorded | Project owner | Entry workflow; leave; migration of 26 statbid_internal rules | — |
| **BA-11** | **Review-queue resolution** — classify the ~11,971 staged rows via the bulk UI. **Not parallel:** requires the Phase 5 review-queue UI to exist | Project owner + admins | Migration promotion | No |

### 9.1 Recommended sequencing

1. Approve this spec.
2. BA-1 → BA-2 → BA-3 (Ruben) **in parallel with** BA-4 through BA-10 (project owner) **in parallel with** Phase 1 coding.
3. Phases 2–4.
4. Phase 5 builds the importer and review queue, then BA-11 runs, then promotion.

---

## 10. Implementation sequence

Each phase gets its own implementation plan. Phase boundaries are chosen so each ends with something demonstrable.

| Phase | Delivers | Acceptance criteria covered |
|---|---|---|
| **1 — Foundation** | Category seed, entity config, capability resolver wired to real requests, read services and a read-only setup screen, module registration | Prerequisite for all |
| **1b — Admin configuration** | Write endpoints and screens for entity billability, category management, profiles and effective-dated rates | Prerequisite for all |
| **2 — Entry workflow** | Daily log, manual entry, timer, validations, billability derivation, admin override, audit | AC-1 – AC-6 |
| **3 — Weekly workflow** | Week derivation, `touchWeek`, submission and resubmission, exception flags, payment lock, submission dashboard | AC-7 – AC-10 |
| **4 — Reporting** | Six views, utilization, payment batches, permission-aware CSV export | AC-11 – AC-13 |
| **5 — Migration** | Rule table, loader, classifier, bulk review queue, promotion, reconciliation | AC-14, AC-15 |

---

## 11. Deferred enhancements

Improvements to time tracking itself, and non-mandatory Harvest parity. **Not in scope for this project.**

| Item | Note |
|---|---|
| Copy-last-week / week templates | Seeds a week's rows from the previous week. Considered and cut — the two-dropdown daily flow is sufficient for now |
| Pinned favourite client+category combos | Cut for the same reason. Revisit if members with many recurring items find recents insufficient in practice |
| Weekly grid entry (Harvest-style Mon–Sun cell entry) | Considered and rejected as the primary surface. Could return as an optional alternate view |
| Third permission tier | Someone who sees the submission dashboard but not cost rates. The capability resolver (§2.2) is shaped so this is a one-file change |
| Automated submission reminders and escalations | Requirements §2 defers this. Argos already has cron infrastructure if it is picked up |
| Coach / VP approval workflow | Explicitly deferred by requirements §2 |
| Accrual balance engine and leave-request workflow | Deferred by requirements §2. `time_category` already distinguishes the five leave types, so the data will be there |
| Invoiced-revenue ingestion and in-product client profitability | Phase 2 per requirements §7.3. Formula: invoiced client amount − total labor cost |
| Upwork / Gusto / calendar integration | Deferred by requirements §2 |
| Native mobile application | Deferred by requirements §2 |
| Per-client service-specific module lists | TE-05 explicitly declines this for the MVP |
| Streaming CSV export | Cut from the MVP (decision 18). Add only if a real export outgrows a buffered response |
| Linking midnight-split timer entries | Cut (decision 17). A `timer_group_id` would allow editing a split timer as one unit |

## 12. Downstream follow-up work

Changes **other Argos modules** should make in response to this one. These are **outside this project's scope** and must not be made as part of it. Recorded here so the opportunity is not lost.

### 12.1 Adopt `clients.entity_type`

Adding the column (§3.3) changes **no existing behaviour** — it defaults to `external`, so every current query returns exactly what it returns today. But once StatBid and Poolaroo are marked `internal` and `lab` (BA-6), several existing queries are revealed to be pulling non-clients into client-facing reporting:

| Location | Current query |
|---|---|
| [reality-check/service.ts:57](../../../apps/server/src/modules/sem/reality-check/service.ts#L57) | `SELECT id AS id, name FROM clients WHERE status = 'Active'` |
| [reality-check/service.ts:360](../../../apps/server/src/modules/sem/reality-check/service.ts#L360) | `FROM clients` — active client list |
| [GoogleAdsPortfolioService.ts:287](../../../apps/server/src/modules/clients/portfolio-performance/services/GoogleAdsPortfolioService.ts#L287) | `SELECT id, name FROM clients WHERE status = 'Active' ORDER BY name` |
| [GoogleAnalyticsPortfolioService.ts:368](../../../apps/server/src/modules/clients/portfolio-performance/services/GoogleAnalyticsPortfolioService.ts#L368) | `SELECT id, name FROM clients WHERE status = 'Active' ORDER BY name` |
| [shared/filters/service.ts:51](../../../apps/server/src/modules/shared/filters/service.ts#L51) | `FROM clients` — shared client filter |

Each of these plausibly wants `AND entity_type = 'external'`. **This has not been verified**, and each is owned by a different module. The follow-up is: confirm intended behaviour per call site with that module's owner, then add the filter where appropriate. The shared filter service in particular must not be changed without project-owner approval.

### 12.2 Entity type in the client management UI

`entity_type` should become an editable field in the argos-v3 client-management screens so new entities are classified at creation rather than needing a manual `UPDATE`.

### 12.3 Reconcile the requirements document

Requirements §10 cites 947 entries, 639 automatic, 96 Unclassified Legacy, and 212 review. The workbook's own Overview sheet says 947 / 529 / 418, and the actual import target is 17,542 entries (§8.1). The Confluence page should be updated so it does not continue to describe a job an order of magnitude smaller than the real one.

---

## 13. Decisions made in this spec

Points where requirements were silent or ambiguous and this spec chose. Each is reversible; each should be confirmed at review.

| # | Question | Decision |
|---|---|---|
| 1 | Where does per-entity default billability live? | `time_entity_config` side table (policy), with `entity_type` on `clients` (identity) |
| 2 | Does a missing `time_entity_config` row default to billable? | No — a row is seeded for every client and the column is `NOT NULL`. No default rule exists |
| 3 | Timer stop that breaches the 24h daily cap | Save and flag rather than reject; manual entry still rejects |
| 4 | TS-12 imported weeks without a fifth status | Importer creates no `timesheet_week` rows; `tracking_start_date` bounds outstanding-week generation |
| 5 | Which rate applies to a backdated entry? | The rate effective for `local_work_date`, not for today |
| 6 | Paid-leave report cost restriction | No cost columns by default; opt-in toggle for admins |
| 7 | Utilization for partial employment | Weeks outside `tracking_start_date`→deactivation excluded from the denominator |
| 8 | "Role" in reports | The entry snapshot, never the current profile role |
| 9 | Recent combinations (TE-07) | Derived query over the last 30 days; no stored preference |
| 10 | Third permission tier | Not built; capability resolver shaped so it is a one-file change later |
| 11 | Migration strategy | Rule-driven importer plus in-app bulk review queue, against the full-year export |
| 12 | Which entity does paid leave belong to? | `client_id` stays `NOT NULL` per TE-02; selecting a leave category auto-assigns StatBid rather than prompting |
| 13 | Primary entry surface | Daily log with two dropdowns, Harvest-style. A weekly grid was considered and rejected (§11) |
| 14 | Store `week_start_date` on `time_entry`? | **No.** `local_work_date` is already local, so the Monday is plain date arithmetic. A stored column would be redundant and could go stale |
| 15 | Soft-delete entries? | **No.** Hard delete; `time_audit_event` retains the prior value. A `deleted_at` column would burden every query in the module forever |
| 16 | Store batch totals on `payment_batch`? | **No.** Summed from `payment_batch_week` so there is one source of truth |
| 17 | Link midnight-split timer entries? | **No.** TM-06 only requires correct local dates; a `timer_group_id` was unrequested |
| 18 | Stream CSV exports? | **No.** ~17,500 rows is a few MB. Buffer it; revisit only if a real export proves too large |
| 19 | Backfill `time_profile_rate` with history? | **No.** One row per person at go-live. Historical rates ride on entry snapshots from Harvest |
| 20 | Which `clients` column do foreign keys target? | **`record_id`** (the `INT AUTO_INCREMENT` primary key), never `id` (a nullable `varchar(255)` business identifier). Columns are named `client_record_id` so the distinction is visible at every call site |
| 21 | How is StatBid represented, given no row exists? | **Create one** in `clients` with `entity_type = 'internal'`, mirroring Poolaroo. Rejected: a nullable entity reference (contradicts TE-02 and burdens every join) and a separate internal-entity table (adds a polymorphic reference to every query) |
| 22 | How does the importer match Harvest client names? | **A hand-filled `time_import_client_map` only.** No fuzzy or exact-name fallback: only 23 of 35 match exactly and `clients` holds duplicate names across two ID generations, so automatic matching could attach hours to the wrong row |
| 23 | Is `clients.business_type` the same as `entity_type`? | **No.** `business_type` is market segment (B2C/D2C/B2B/Other); `entity_type` is whether the row is an external client at all. Both are kept |
| 24 | How is `source_fingerprint` uniqueness enforced, given 132 duplicates? | `UNIQUE (source_fingerprint, source_row_number)`. A bare unique fingerprint would silently discard 132 real rows; pairing with the source row number keeps idempotency and preserves all 17,542 |
