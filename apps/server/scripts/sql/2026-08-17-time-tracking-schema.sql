-- apps/server/scripts/sql/2026-08-17-time-tracking-schema.sql
--
-- Argos Time Tracking — schema creation.
--
-- Approved by Ruben 2026-08-16; run by andrew_ddl, an account scoped to
-- SELECT, CREATE, ALTER, INDEX, REFERENCES on argos.* with no DROP or DELETE.
--
-- Statements are ordered by foreign-key dependency: every parent table exists
-- before a child references it. MySQL DDL is not transactional, so a failure
-- part-way leaves earlier statements applied.
--
-- Column types were read from the live schema before this was written:
--   clients primary key is record_id INT AUTO_INCREMENT  (id is a nullable varchar)
--   user.id is signed int
-- Every client reference therefore targets clients(record_id) and is named
-- client_record_id, and every user reference is plain INT.
--
-- Verify afterwards with:
--   pnpm --filter @argos/server exec ts-node scripts/verify-time-schema.ts

-- ---------------------------------------------------------------------------
-- 1. Categories — 13 system modules, 5 paid-leave types, 1 migration-only
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 2. Per-client default billability — seeded with one row per client
-- ---------------------------------------------------------------------------
CREATE TABLE time_entity_config (
  client_record_id INT        NOT NULL,
  default_billable TINYINT(1) NOT NULL,
  updated_by       INT        NULL,
  updated_at       TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (client_record_id),
  CONSTRAINT fk_tec_client     FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_tec_updated_by FOREIGN KEY (updated_by)       REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 3. Team-member time profile — user_id is nullable for history-only profiles
-- ---------------------------------------------------------------------------
CREATE TABLE time_profile (
  id                  INT          NOT NULL AUTO_INCREMENT,
  user_id             INT          NULL,
  display_name        VARCHAR(128) NOT NULL,
  timezone            VARCHAR(64)  NOT NULL DEFAULT 'America/Los_Angeles',
  is_paid_hourly      TINYINT(1)   NOT NULL DEFAULT 0,
  is_active           TINYINT(1)   NOT NULL DEFAULT 1,
  tracking_start_date DATE         NULL,
  created_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_time_profile_user (user_id),
  CONSTRAINT fk_tp_user FOREIGN KEY (user_id) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 4. Effective-dated rates and expected hours — no effective_to by design
-- ---------------------------------------------------------------------------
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
  CONSTRAINT fk_tpr_profile    FOREIGN KEY (profile_id) REFERENCES time_profile(id),
  CONSTRAINT fk_tpr_created_by FOREIGN KEY (created_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 5. Time entry — the ledger. No week_start_date and no deleted_at by design.
-- ---------------------------------------------------------------------------
CREATE TABLE time_entry (
  id                    BIGINT        NOT NULL AUTO_INCREMENT,
  profile_id            INT           NOT NULL,
  client_record_id      INT           NOT NULL,
  category_id           INT           NOT NULL,
  local_work_date       DATE          NOT NULL,
  minutes               SMALLINT UNSIGNED NOT NULL,
  note                  TEXT          NULL,
  entry_method          ENUM('manual','timer','import') NOT NULL,
  role_snapshot          VARCHAR(64)   NOT NULL,
  cost_rate_snapshot     DECIMAL(10,2) NOT NULL,
  billable_rate_snapshot DECIMAL(10,2) NOT NULL,
  derived_billable       TINYINT(1)    NOT NULL,
  effective_billable     TINYINT(1)    NOT NULL,
  billability_override_reason VARCHAR(500) NULL,
  billability_override_by     INT      NULL,
  billability_override_at     DATETIME NULL,
  started_at_utc        DATETIME      NULL,
  ended_at_utc          DATETIME      NULL,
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
  CONSTRAINT fk_te_profile     FOREIGN KEY (profile_id)       REFERENCES time_profile(id),
  CONSTRAINT fk_te_client      FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_te_category    FOREIGN KEY (category_id)      REFERENCES time_category(id),
  CONSTRAINT fk_te_override_by FOREIGN KEY (billability_override_by) REFERENCES user(id),
  CONSTRAINT fk_te_created_by  FOREIGN KEY (created_by)       REFERENCES user(id),
  CONSTRAINT chk_te_minutes CHECK (minutes > 0 AND minutes <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 6. Running timer — the primary key enforces one per member
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 7. Timesheet week — three statuses; Open is the absence of a row
-- ---------------------------------------------------------------------------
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
  CONSTRAINT fk_tw_profile   FOREIGN KEY (profile_id)        REFERENCES time_profile(id),
  CONSTRAINT fk_tw_locked_by FOREIGN KEY (payment_locked_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 8. Payment batch — no stored totals; summed from payment_batch_week
-- ---------------------------------------------------------------------------
CREATE TABLE payment_batch (
  id               INT      NOT NULL AUTO_INCREMENT,
  generated_by     INT      NOT NULL,
  generated_at_utc DATETIME NOT NULL,
  period_start     DATE     NOT NULL,
  period_end       DATE     NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_pb_generated_by FOREIGN KEY (generated_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 9. Which submission versions a batch froze
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 10. Audit trail. Because deletes are hard deletes, prior_value on an
--     entry.delete event is the only surviving record of the row.
-- ---------------------------------------------------------------------------
CREATE TABLE time_audit_event (
  id              BIGINT       NOT NULL AUTO_INCREMENT,
  actor_user_id   INT          NOT NULL,
  action          VARCHAR(64)  NOT NULL,
  record_type     VARCHAR(32)  NOT NULL,
  record_id       BIGINT       NOT NULL,
  prior_value     JSON         NULL,
  new_value       JSON         NULL,
  reason          VARCHAR(500) NULL,
  occurred_at_utc DATETIME     NOT NULL,
  PRIMARY KEY (id),
  KEY idx_tae_record     (record_type, record_id),
  KEY idx_tae_actor_time (actor_user_id, occurred_at_utc),
  CONSTRAINT fk_tae_actor FOREIGN KEY (actor_user_id) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 11. Harvest staging and review queue. Uniqueness includes the source row
--     number: 132 rows in the export legitimately share a fingerprint.
-- ---------------------------------------------------------------------------
CREATE TABLE time_import_row (
  id                  BIGINT       NOT NULL AUTO_INCREMENT,
  import_label        VARCHAR(64)  NOT NULL,
  source_fingerprint  CHAR(64)     NOT NULL,
  source_row_number   INT          NOT NULL,
  src_date            DATE          NOT NULL,
  src_client          VARCHAR(255)  NOT NULL,
  src_project         VARCHAR(255)  NULL,
  src_task            VARCHAR(255)  NULL,
  src_notes           TEXT          NULL,
  src_hours           DECIMAL(6,2)  NOT NULL,
  src_billable        TINYINT(1)    NULL,
  src_first_name      VARCHAR(128)  NULL,
  src_last_name       VARCHAR(128)  NULL,
  src_roles           VARCHAR(255)  NULL,
  src_billable_rate   DECIMAL(10,2) NULL,
  src_cost_rate       DECIMAL(10,2) NULL,
  suggested_category_id INT      NULL,
  final_category_id     INT      NULL,
  classification_status ENUM('auto','review','unmapped','resolved') NOT NULL DEFAULT 'unmapped',
  matched_rule_id       INT      NULL,
  resolved_by           INT      NULL,
  resolved_at           DATETIME NULL,
  resolved_profile_id       INT        NULL,
  resolved_client_record_id INT        NULL,
  promoted_entry_id         BIGINT     NULL,
  billability_diagnostic    TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tir_fingerprint_row (source_fingerprint, source_row_number),
  KEY idx_tir_status (classification_status),
  KEY idx_tir_combo  (src_project(100), src_task(100)),
  CONSTRAINT fk_tir_suggested   FOREIGN KEY (suggested_category_id) REFERENCES time_category(id),
  CONSTRAINT fk_tir_final       FOREIGN KEY (final_category_id)     REFERENCES time_category(id),
  CONSTRAINT fk_tir_resolved_by FOREIGN KEY (resolved_by)           REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 12. Migration mapping rules — in a table so extending them needs no deploy
-- ---------------------------------------------------------------------------
CREATE TABLE time_import_rule (
  id             INT          NOT NULL AUTO_INCREMENT,
  scope          ENUM('external_client','statbid_internal','poolaroo','any') NOT NULL DEFAULT 'any',
  legacy_project VARCHAR(255) NOT NULL,
  legacy_task    VARCHAR(255) NOT NULL,
  category_id    INT          NULL,
  confidence     ENUM('high','medium','low') NOT NULL,
  rule_summary   VARCHAR(500) NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tirule_rule (scope, legacy_project, legacy_task),
  CONSTRAINT fk_tirule_cat FOREIGN KEY (category_id) REFERENCES time_category(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 13. Harvest client name -> client. Hand-filled; matching cannot be automatic
--     because clients holds duplicate names across two ID generations.
-- ---------------------------------------------------------------------------
CREATE TABLE time_import_client_map (
  harvest_client_name VARCHAR(255) NOT NULL,
  client_record_id    INT          NOT NULL,
  PRIMARY KEY (harvest_client_name),
  CONSTRAINT fk_ticm_client FOREIGN KEY (client_record_id) REFERENCES clients(record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 14. Entity type on the existing clients table.
--     Defaults to 'external', so no existing query changes behaviour.
-- ---------------------------------------------------------------------------
ALTER TABLE clients
  ADD COLUMN entity_type ENUM('external','internal','lab')
  NOT NULL DEFAULT 'external' AFTER business_type;
