-- apps/server/scripts/sql/2026-09-03-benefits-accrual-schema.sql
--
-- Argos Benefits Accrual Module — schema creation.
--
-- APPLIED to argos on 2026-09-03 by Ruben. Requirements are on the Benefits
-- Accrual Module Confluence page; the design behind these choices is on its
-- Technical Design child page. Requirement IDs appear against each table.
--
-- Run with the scoped DDL account (SELECT, CREATE, ALTER, INDEX, REFERENCES on
-- argos.* with no DROP or DELETE), same as the 2026-08-17 time-tracking
-- schema. Seed data is a separate file because it needs INSERT, which that
-- account deliberately does not have.
--
-- Statements are ordered by foreign-key dependency: every parent exists before
-- a child references it. MySQL DDL is not transactional, so a failure part-way
-- leaves earlier statements applied.
--
-- Column types were read from the applied time-tracking schema, not guessed:
--   time_profile.id      INT AUTO_INCREMENT
--   time_category.id     INT AUTO_INCREMENT   (code has UNIQUE uq_time_category_code)
--   timesheet_week.id    INT AUTO_INCREMENT
--   time_entry.id        BIGINT AUTO_INCREMENT
--   user.id              signed INT
-- Every reference below matches those exactly.
--
-- TWO THINGS WERE DECIDED BEFORE RUNNING, both called out again inline:
--   1. Statement 1 adds member context to the shared time_profile table rather
--      than creating a benefit_member_context table. That was the project
--      owner's instruction. It touches a table the whole time module reads,
--      which is why every column is NULLable with no default: no existing
--      query changes behaviour, and no existing row is rewritten.
--   2. Statement 17 (benefit_cascade_queue) was only needed if the correction
--      cascade runs as a queued job. It was kept, so the cascade has its queue.
--
-- Requires MySQL 8.0.16 or later, because CHECK constraints are enforced
-- rather than parsed and ignored. Several rules below depend on that. The
-- instance is 8.0.45, so all 21 of them are live.
--
-- One change was made during review and is included below: the accrual_key
-- generated column on benefit_ledger_transaction, with UNIQUE uq_blt_accrual.
-- It closes a hole this script originally left — see statement 8.
--
-- This file and the live schema agree. scripts/verify-benefits-schema.ts
-- checks that they still do, and the queries at the foot of this file are the
-- read-only version of the same thing.

-- ===========================================================================
-- 1. Member context on the shared profile table.
--    MD-02, MD-04, MD-05, MD-08.
-- ===========================================================================
-- original_start_date is NOT tracking_start_date. The existing column records
-- when time tracking began in Argos; this one records employment start, which
-- is what tenure is measured from (MD-02) and what Finding 5 got wrong.
--
-- Every column is NULL-able on purpose. MD-03 makes a missing start date a
-- blocking exception surfaced in the queue, not a database error — a NOT NULL
-- column would need a default, and defaulting a start date is exactly how the
-- legacy workbook produced 1,519 months of tenure and top-tier rates.
--
-- coach_profile_id is a self-reference: a coach is another team member, so the
-- relationship needs no separate table (MD-08). PM-05's per-row coach
-- visibility reads this column, though the permission work itself is a fast
-- follow after the initial release.
ALTER TABLE time_profile
  ADD COLUMN original_start_date DATE                             NULL AFTER tracking_start_date,
  ADD COLUMN work_country        CHAR(2)                           NULL AFTER original_start_date,
  ADD COLUMN work_region         VARCHAR(64)                       NULL AFTER work_country,
  ADD COLUMN payment_rail        ENUM('gusto','upwork','qbo')      NULL AFTER work_region,
  ADD COLUMN coach_profile_id    INT                               NULL AFTER payment_rail,
  ADD KEY idx_tp_coach (coach_profile_id),
  ADD CONSTRAINT fk_tp_coach FOREIGN KEY (coach_profile_id) REFERENCES time_profile(id),
  ADD CONSTRAINT chk_tp_coach_not_self CHECK (coach_profile_id IS NULL OR coach_profile_id <> id);

-- work_country holds an ISO 3166-1 alpha-2 code; work_region holds the state
-- or province, required for the United States per MD-04 and enforced in the
-- application because the rule is conditional on the country.
--
-- Employment status (MD-07) needs no column: time_profile.is_active already
-- carries it. Employment *type* is deliberately not added — MD-05 exists so
-- payment rail is never inferred from it, and no requirement reads it.

-- ===========================================================================
-- 2. Per-rail payment batches. SR-04.
-- ===========================================================================
-- NULL means a batch generated before rails existed: one batch covering
-- everyone, which is what the parent page's TS-09 described. Existing rows
-- keep that meaning rather than being backfilled into a rail they were never
-- scoped to.
--
-- payment_batch_week needs no change. Its primary key is already
-- (batch_id, timesheet_week_id), so one week can sit in several batches, which
-- is what per-rail locking requires.
ALTER TABLE payment_batch
  ADD COLUMN rail ENUM('gusto','upwork','qbo') NULL AFTER id,
  ADD KEY idx_pb_rail_period (rail, period_start);

-- ===========================================================================
-- 3. Policy version — the effective-dated header. PC-01, PC-02, PC-03.
-- ===========================================================================
-- One row per version. Rates, per-benefit settings and jurisdiction floors
-- hang off it in statements 4 to 6, so a new version is a new header plus its
-- children and never an edit to an applied row (PC-07).
--
-- The DAYOFWEEK CHECK enforces PC-03 in the database as well as the admin
-- screen. MySQL DAYOFWEEK returns 2 for Monday and is not affected by session
-- locale or default_week_format.
CREATE TABLE benefit_policy_version (
  id                                 INT           NOT NULL AUTO_INCREMENT,
  effective_from                     DATE          NOT NULL,
  effective_to                       DATE          NULL,
  eligibility_worked_hours           DECIMAL(8,2)  NOT NULL,
  eligibility_tenure_months          SMALLINT UNSIGNED NOT NULL,
  trailing_window_weeks              SMALLINT UNSIGNED NOT NULL,
  hours_band_boundary                DECIMAL(5,2)  NOT NULL,
  approaching_max_proportion         DECIMAL(4,3)  NOT NULL,
  holiday_eligibility_min_avg        DECIMAL(5,2)  NOT NULL,
  floating_entitlement_count         SMALLINT UNSIGNED NOT NULL,
  floating_hours_at_or_above_boundary DECIMAL(5,2) NOT NULL,
  floating_hours_below_boundary      DECIMAL(5,2)  NOT NULL,
  note                               VARCHAR(500)  NULL,
  created_by                         INT           NULL,
  created_at                         TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bpv_effective_from (effective_from),
  CONSTRAINT fk_bpv_created_by FOREIGN KEY (created_by) REFERENCES user(id),
  CONSTRAINT chk_bpv_monday     CHECK (DAYOFWEEK(effective_from) = 2),
  CONSTRAINT chk_bpv_range      CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT chk_bpv_window     CHECK (trailing_window_weeks > 0),
  CONSTRAINT chk_bpv_proportion CHECK (approaching_max_proportion > 0 AND approaching_max_proportion <= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The two floating-holiday columns and holiday_eligibility_min_avg live here
-- rather than in code because PC-01 applies to every configured threshold in
-- the module, not only accrual rates (HD-03, HD-04, HD-05). The high tier
-- reuses hours_band_boundary, so there is one 30.00 in the system and not two.

-- ===========================================================================
-- 4. Per-benefit settings for a version. PC-02, CP-06, LI-01, CO-12.
-- ===========================================================================
-- Maximum balance, payout treatment and rehire reinstatement, one row per
-- benefit type per version.
--
-- category_id targets time_category, so benefit type is the stable identifier
-- US-01 and §3.1 require and can never be inferred from row position. Only
-- rows with category_type = 'leave' are valid, and of those, paid_holiday must
-- not appear here: holidays have no ledger and no balance (HD-01). Neither
-- rule is expressible as a constraint across a foreign key, so both are
-- enforced in the application and checked by the verification queries below.
--
-- is_no_cap plus a NULL maximum is how No Cap is represented. The CHECK makes
-- the pair impossible to get wrong, which is Finding 27 — S&S stored as
-- 99,999,999 — made structurally unrepresentable rather than merely
-- discouraged (CP-06).
CREATE TABLE benefit_policy_benefit (
  policy_version_id        INT           NOT NULL,
  category_id              INT           NOT NULL,
  is_no_cap                TINYINT(1)    NOT NULL DEFAULT 0,
  max_balance_hours        DECIMAL(10,2) NULL,
  is_exempt_from_eligibility TINYINT(1)  NOT NULL DEFAULT 0,
  is_paid_at_termination   TINYINT(1)    NOT NULL DEFAULT 0,
  rehire_reinstate_months  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (policy_version_id, category_id),
  CONSTRAINT fk_bpb_version  FOREIGN KEY (policy_version_id) REFERENCES benefit_policy_version(id),
  CONSTRAINT fk_bpb_category FOREIGN KEY (category_id)       REFERENCES time_category(id),
  CONSTRAINT chk_bpb_cap CHECK (
    (is_no_cap = 1 AND max_balance_hours IS NULL)
    OR (is_no_cap = 0 AND max_balance_hours IS NOT NULL AND max_balance_hours > 0)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 5. Accrual rates. PC-02, §4.2, EL-12, EL-14.
-- ===========================================================================
-- One row per benefit type × hours band × tenure band. The tenure bands are
-- defined by the rows themselves as half-open [from, to) ranges with a NULL
-- upper bound for the open-ended band, so EL-14's inclusivity lives in data
-- and a future band split is a seed change rather than a schema change.
--
-- hours_band is an ordinal rather than a boundary value: the boundary is on
-- the version header, and this says which side of it the row is for (EL-12).
CREATE TABLE benefit_policy_rate (
  id                 INT          NOT NULL AUTO_INCREMENT,
  policy_version_id  INT          NOT NULL,
  category_id        INT          NOT NULL,
  hours_band         ENUM('below_boundary','at_or_above_boundary') NOT NULL,
  tenure_from_months SMALLINT UNSIGNED NOT NULL,
  tenure_to_months   SMALLINT UNSIGNED NULL,
  accrual_rate       DECIMAL(6,4) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bpr_band (policy_version_id, category_id, hours_band, tenure_from_months),
  KEY idx_bpr_lookup (policy_version_id, category_id, hours_band),
  CONSTRAINT fk_bpr_version  FOREIGN KEY (policy_version_id) REFERENCES benefit_policy_version(id),
  CONSTRAINT fk_bpr_category FOREIGN KEY (category_id)       REFERENCES time_category(id),
  CONSTRAINT chk_bpr_tenure  CHECK (tenure_to_months IS NULL OR tenure_to_months > tenure_from_months),
  CONSTRAINT chk_bpr_rate    CHECK (accrual_rate >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 6. Jurisdiction floors. PC-09.
-- ===========================================================================
-- Empty at launch. A row here sets a minimum accrual rate for a jurisdiction,
-- and where it exceeds the standard rate the floor applies and the ledger
-- records both rates with the reason.
--
-- work_region is part of the key and NULL means the whole country, so a US
-- state floor and a country-wide floor can coexist. NULL in a UNIQUE key does
-- not collide in MySQL, so uniqueness is enforced by the generated column
-- below rather than by the nullable one.
CREATE TABLE benefit_jurisdiction_floor (
  id                INT          NOT NULL AUTO_INCREMENT,
  policy_version_id INT          NOT NULL,
  category_id       INT          NOT NULL,
  work_country      CHAR(2)      NOT NULL,
  work_region       VARCHAR(64)  NULL,
  work_region_key   VARCHAR(64)  NOT NULL
                    GENERATED ALWAYS AS (IFNULL(work_region, '*')) STORED,
  min_accrual_rate  DECIMAL(6,4) NOT NULL,
  floor_reason      VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bjf_jurisdiction (policy_version_id, category_id, work_country, work_region_key),
  CONSTRAINT fk_bjf_version  FOREIGN KEY (policy_version_id) REFERENCES benefit_policy_version(id),
  CONSTRAINT fk_bjf_category FOREIGN KEY (category_id)       REFERENCES time_category(id),
  CONSTRAINT chk_bjf_rate    CHECK (min_accrual_rate >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 7. Shared weekly derived tier. EL-17, EL-18, §20.
-- ===========================================================================
-- Computed once per member per week and read by every consumer: the accrual
-- engine, holiday entitlement, and the individual view's explanation fields.
-- Nothing recomputes it, which is what makes the figure a member sees and the
-- figure the system decided on the same figure.
--
-- Both the unrounded and the rounded average are stored per EL-11. The
-- rounded one is what the band comparison uses and what holiday tiers read.
-- denominator_weeks is stored rather than derived because EL-08's unpaid-leave
-- reduction and EL-10's ramp-up both change it, and a historical replay must
-- not have to reconstruct which applied.
CREATE TABLE benefit_weekly_tier (
  id                     INT          NOT NULL AUTO_INCREMENT,
  profile_id             INT          NOT NULL,
  week_start_date        DATE         NOT NULL,
  policy_version_id      INT          NOT NULL,
  trailing_avg_unrounded DECIMAL(9,4) NOT NULL,
  trailing_avg_rounded   DECIMAL(5,2) NOT NULL,
  hours_band             ENUM('below_boundary','at_or_above_boundary') NOT NULL,
  numerator_hours        DECIMAL(10,2) NOT NULL,
  denominator_weeks      SMALLINT UNSIGNED NOT NULL,
  tenure_months          SMALLINT UNSIGNED NULL,
  tenure_from_months     SMALLINT UNSIGNED NULL,
  tenure_to_months       SMALLINT UNSIGNED NULL,
  computed_at            TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bwt_profile_week (profile_id, week_start_date),
  CONSTRAINT fk_bwt_profile FOREIGN KEY (profile_id)        REFERENCES time_profile(id),
  CONSTRAINT fk_bwt_version FOREIGN KEY (policy_version_id) REFERENCES benefit_policy_version(id),
  CONSTRAINT chk_bwt_monday      CHECK (DAYOFWEEK(week_start_date) = 2),
  CONSTRAINT chk_bwt_denominator CHECK (denominator_weeks > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- tenure_months is NULL where the original start date is missing: the row
-- still records the trailing average, so holiday entitlement works, while
-- accrual is blocked by the exception rather than by a defaulted tenure
-- (MD-03, EQ-06).

-- ===========================================================================
-- 8. The benefit ledger. LG-01 through LG-07. The centre of the module.
-- ===========================================================================
-- BIGINT because this is the highest-volume table in the module: four benefit
-- types per member per week, plus adjustments and cascade corrections.
--
-- Every balance in the system is a SUM over this table. Nothing else is
-- authoritative, and no row is ever updated in a way that changes an amount —
-- corrections arrive as new system_adjustment rows, and reversals as a
-- reversal row pointing at what it reverses (LG-04).
--
-- The unique key on (profile_id, category_id, week_start_date,
-- intra_week_sequence) is what makes AS-35 provable: a historical balance
-- replays in exactly one order, and a double-post is rejected by the database
-- rather than discovered in a reconciliation (AC-03, LG-06).
--
-- uq_blt_accrual closes what that key alone did not. Two accrual rows for the
-- same week with DIFFERENT sequence numbers would both have been accepted, so
-- re-running the engine over a week could double-credit it. AC-08 wants one
-- accrual transaction per benefit type per week, and CO-05 wants a correction
-- to arrive as a System Adjustment rather than a second accrual. The generated
-- key makes both structural instead of conventional.
--
-- hours is signed. Usage is negative, accrual positive, and reports present
-- absolute values under named columns (LG-02).
CREATE TABLE benefit_ledger_transaction (
  id                       BIGINT       NOT NULL AUTO_INCREMENT,
  profile_id               INT          NOT NULL,
  category_id              INT          NOT NULL,
  txn_type                 ENUM('opening_balance','usage','substituted_usage','system_adjustment',
                                'manual_adjustment','accrual','rehire','termination_settlement',
                                'reversal') NOT NULL,
  effective_date           DATE         NOT NULL,
  week_start_date          DATE         NOT NULL,
  intra_week_sequence      SMALLINT UNSIGNED NOT NULL,
  -- Added during review. NULL on every non-accrual row, and NULLs do not
  -- collide in a MySQL unique index, so uq_blt_accrual below permits exactly
  -- one accrual per team member, benefit type and week while leaving usage and
  -- adjustments unconstrained.
  accrual_key              VARCHAR(48)  GENERATED ALWAYS AS (
                             IF(txn_type = 'accrual',
                                CONCAT(profile_id, ':', category_id, ':', week_start_date),
                                NULL)
                           ) STORED,
  hours                    DECIMAL(12,4) NOT NULL,

  -- Accrual detail. NULL on every non-accrual row. AC-05 through AC-07.
  gross_accrual_hours      DECIMAL(12,4) NULL,
  net_credited_hours       DECIMAL(12,4) NULL,
  cap_forfeited_hours      DECIMAL(12,4) NULL,
  separation_forfeited_hours DECIMAL(12,4) NULL,
  hit_max_balance          TINYINT(1)   NOT NULL DEFAULT 0,

  -- Calculation provenance. Enough to explain the row years later, per LG-03
  -- and EL-18, without re-reading the policy tables as they stand today.
  policy_version_id        INT          NULL,
  standard_accrual_rate    DECIMAL(6,4) NULL,
  applied_accrual_rate     DECIMAL(6,4) NULL,
  rate_floor_reason        VARCHAR(500) NULL,
  trailing_avg_unrounded   DECIMAL(9,4) NULL,
  trailing_avg_rounded     DECIMAL(5,2) NULL,
  hours_band               ENUM('below_boundary','at_or_above_boundary') NULL,
  tenure_months            SMALLINT UNSIGNED NULL,
  tenure_from_months       SMALLINT UNSIGNED NULL,
  tenure_to_months         SMALLINT UNSIGNED NULL,

  -- Source and linkage.
  source_timesheet_week_id INT          NULL,
  source_submission_version SMALLINT UNSIGNED NULL,
  source_time_entry_id     BIGINT       NULL,
  substituted_for_category_id INT       NULL,
  corrects_week_start_date DATE         NULL,
  reverses_txn_id          BIGINT       NULL,

  -- Adjustment and approval.
  adjustment_reason        VARCHAR(500) NULL,
  approval_state           ENUM('not_required','pending','approved','declined')
                           NOT NULL DEFAULT 'not_required',

  -- Who and when.
  actor_user_id            INT          NULL,
  system_actor             VARCHAR(32)  NULL,
  created_at               TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  posted_at                DATETIME     NOT NULL,

  PRIMARY KEY (id),
  UNIQUE KEY uq_blt_sequence (profile_id, category_id, week_start_date, intra_week_sequence),
  UNIQUE KEY uq_blt_accrual  (accrual_key),
  KEY idx_blt_balance  (profile_id, category_id, effective_date),
  KEY idx_blt_week     (week_start_date),
  KEY idx_blt_source   (source_timesheet_week_id),
  KEY idx_blt_approval (approval_state),
  KEY idx_blt_type     (txn_type, week_start_date),
  CONSTRAINT fk_blt_profile     FOREIGN KEY (profile_id)               REFERENCES time_profile(id),
  CONSTRAINT fk_blt_category    FOREIGN KEY (category_id)              REFERENCES time_category(id),
  CONSTRAINT fk_blt_version     FOREIGN KEY (policy_version_id)        REFERENCES benefit_policy_version(id),
  CONSTRAINT fk_blt_week        FOREIGN KEY (source_timesheet_week_id) REFERENCES timesheet_week(id),
  CONSTRAINT fk_blt_entry       FOREIGN KEY (source_time_entry_id)     REFERENCES time_entry(id),
  CONSTRAINT fk_blt_subst_cat   FOREIGN KEY (substituted_for_category_id) REFERENCES time_category(id),
  CONSTRAINT fk_blt_reverses    FOREIGN KEY (reverses_txn_id)          REFERENCES benefit_ledger_transaction(id),
  CONSTRAINT fk_blt_actor       FOREIGN KEY (actor_user_id)            REFERENCES user(id),
  CONSTRAINT chk_blt_monday   CHECK (DAYOFWEEK(week_start_date) = 2),
  CONSTRAINT chk_blt_actor    CHECK (actor_user_id IS NOT NULL OR system_actor IS NOT NULL),
  CONSTRAINT chk_blt_accrual  CHECK (
    txn_type <> 'accrual'
    OR (gross_accrual_hours IS NOT NULL AND net_credited_hours IS NOT NULL
        AND cap_forfeited_hours IS NOT NULL AND policy_version_id IS NOT NULL)
  ),
  CONSTRAINT chk_blt_reason CHECK (
    txn_type NOT IN ('manual_adjustment','system_adjustment','reversal')
    OR adjustment_reason IS NOT NULL
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- chk_blt_accrual is the structural version of AC-07: an accrual row cannot
-- exist without its gross, net and forfeited figures, so cap forfeiture can
-- never be a derived afterthought that someone forgot to store (CP-07).
--
-- chk_blt_reason does the same for CO-06 and CO-07: an adjustment with no
-- reason is rejected by the database.
--
-- substituted_usage rows carry substituted_for_category_id pointing at S&S
-- while sitting in the PTO ledger, which is how US-05 keeps leave reporting
-- showing S&S while the balance moves in the right ledger.
--
-- One deliberate departure from a literal reading of LG-01: Pending Usage is
-- not a transaction type. A pending row is a usage row with approval_state =
-- 'pending', so approving it changes one column rather than rewriting the row
-- as a different type. That keeps the intra-week sequence and the amount
-- stable across the decision, which is what LG-06's identical replay needs.

-- ===========================================================================
-- 9. Negative-balance approvals. NB-01 through NB-12.
-- ===========================================================================
-- One row per request. The pending usage transaction is in the ledger with
-- approval_state = 'pending'; this table holds the decision and its trail.
--
-- A decline is a first-class outcome, not an absence of approval: it records
-- the reason and points at the reversal row it produced, so a declined request
-- is as auditable as an approved one (NB-12).
CREATE TABLE benefit_negative_approval (
  id                     INT           NOT NULL AUTO_INCREMENT,
  ledger_txn_id          BIGINT        NOT NULL,
  profile_id             INT           NOT NULL,
  category_id            INT           NOT NULL,
  week_start_date        DATE          NOT NULL,
  requested_hours        DECIMAL(12,4) NOT NULL,
  projected_balance_hours DECIMAL(12,4) NOT NULL,
  decision               ENUM('pending','approved','declined') NOT NULL DEFAULT 'pending',
  decision_reason        VARCHAR(500)  NULL,
  decided_by             INT           NULL,
  decided_at             DATETIME      NULL,
  reversal_txn_id        BIGINT        NULL,
  created_at             TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bna_txn (ledger_txn_id),
  KEY idx_bna_open (decision, week_start_date),
  KEY idx_bna_profile (profile_id, category_id),
  CONSTRAINT fk_bna_txn      FOREIGN KEY (ledger_txn_id)   REFERENCES benefit_ledger_transaction(id),
  CONSTRAINT fk_bna_reversal FOREIGN KEY (reversal_txn_id) REFERENCES benefit_ledger_transaction(id),
  CONSTRAINT fk_bna_profile  FOREIGN KEY (profile_id)      REFERENCES time_profile(id),
  CONSTRAINT fk_bna_category FOREIGN KEY (category_id)     REFERENCES time_category(id),
  CONSTRAINT fk_bna_decided  FOREIGN KEY (decided_by)      REFERENCES user(id),
  CONSTRAINT chk_bna_decided CHECK (
    decision = 'pending'
    OR (decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- chk_bna_decided enforces NB-07: no decision without an actor, a timestamp
-- and a reason.

-- ===========================================================================
-- 10. Eligibility exclusions. MD-10, MD-11.
-- ===========================================================================
-- The absence of data is never an exclusion, so an exclusion is a row and
-- carries a reason and an approver. There is no role-based exclusion: the
-- policy extends benefits to everyone including founders, so nothing here
-- keys on role or employment type.
CREATE TABLE benefit_exclusion (
  id             INT          NOT NULL AUTO_INCREMENT,
  profile_id     INT          NOT NULL,
  effective_from DATE         NOT NULL,
  effective_to   DATE         NULL,
  reason         VARCHAR(500) NOT NULL,
  approver_user_id INT        NOT NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bex_profile_from (profile_id, effective_from),
  KEY idx_bex_active (profile_id, effective_from, effective_to),
  CONSTRAINT fk_bex_profile  FOREIGN KEY (profile_id)       REFERENCES time_profile(id),
  CONSTRAINT fk_bex_approver FOREIGN KEY (approver_user_id) REFERENCES user(id),
  CONSTRAINT chk_bex_range   CHECK (effective_to IS NULL OR effective_to > effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 11. Approved unpaid leave of absence. EL-08, CO-17.
-- ===========================================================================
-- Each confirmed week is removed from the trailing-window denominator, so a
-- member on unpaid leave does not have their accrual tier dragged down by
-- weeks they were never expected to work.
--
-- state exists because a week awaiting confirmation is an exception queue item
-- (EQ-02) and must not silently change a denominator. Confirming or removing a
-- week after later weeks are final triggers the CO-17 recalculation.
CREATE TABLE benefit_unpaid_loa_week (
  profile_id       INT          NOT NULL,
  week_start_date  DATE         NOT NULL,
  state            ENUM('pending','confirmed') NOT NULL DEFAULT 'pending',
  reason           VARCHAR(500) NULL,
  approver_user_id INT          NULL,
  created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (profile_id, week_start_date),
  KEY idx_blw_state (state),
  CONSTRAINT fk_blw_profile  FOREIGN KEY (profile_id)       REFERENCES time_profile(id),
  CONSTRAINT fk_blw_approver FOREIGN KEY (approver_user_id) REFERENCES user(id),
  CONSTRAINT chk_blw_monday  CHECK (DAYOFWEEK(week_start_date) = 2),
  CONSTRAINT chk_blw_confirmed CHECK (
    state = 'pending' OR (approver_user_id IS NOT NULL AND reason IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 12. Separation and rehire. MD-12, LI-06, LI-09, LI-11, CO-10 to CO-14.
-- ===========================================================================
-- The row survives the separation for the whole reinstatement window, because
-- CO-12 needs the preserved S&S balance to reinstate on a rehire within twelve
-- months, and MD-02 needs the original start date to keep tenure continuous.
--
-- The payout figures are a snapshot, not a live calculation: LI-09 requires
-- the rate used and the arithmetic to survive a later rate change.
CREATE TABLE benefit_separation (
  id                    INT           NOT NULL AUTO_INCREMENT,
  profile_id            INT           NOT NULL,
  separation_date       DATE          NOT NULL,
  preserved_ss_hours    DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
  final_pto_hours       DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
  payout_rate           DECIMAL(10,2) NULL,
  payout_amount         DECIMAL(12,2) NULL,
  payout_calculation    VARCHAR(500)  NULL,
  settlement_posted_at  DATETIME      NULL,
  rehire_date           DATE          NULL,
  ss_reinstated_hours   DECIMAL(12,4) NULL,
  created_by            INT           NULL,
  created_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bsep_profile_date (profile_id, separation_date),
  KEY idx_bsep_open (settlement_posted_at),
  CONSTRAINT fk_bsep_profile FOREIGN KEY (profile_id) REFERENCES time_profile(id),
  CONSTRAINT fk_bsep_created FOREIGN KEY (created_by) REFERENCES user(id),
  CONSTRAINT chk_bsep_rehire CHECK (rehire_date IS NULL OR rehire_date > separation_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A separated member with a positive balance and no settlement_posted_at is
-- the EQ-02 exception that blocks month-end close, which is why that column is
-- indexed and nullable rather than defaulted.

-- ===========================================================================
-- 13. Cap message acknowledgement. CP-08, CP-09, §20.
-- ===========================================================================
-- Just enough state to stop a message repeating while the balance sits at the
-- maximum, and to let it appear again after the balance drops and returns.
CREATE TABLE benefit_cap_ack (
  profile_id             INT       NOT NULL,
  category_id            INT       NOT NULL,
  approaching_shown_at   DATETIME  NULL,
  approaching_dismissed_at DATETIME NULL,
  at_max_shown_at        DATETIME  NULL,
  at_max_dismissed_at    DATETIME  NULL,
  cleared_at             DATETIME  NULL,
  updated_at             TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (profile_id, category_id),
  CONSTRAINT fk_bca_profile  FOREIGN KEY (profile_id)  REFERENCES time_profile(id),
  CONSTRAINT fk_bca_category FOREIGN KEY (category_id) REFERENCES time_category(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- cleared_at is set when the balance falls below the maximum, which is what
-- resets the pair of dismissals so CP-08's message may appear again.

-- ===========================================================================
-- 14. Company holiday calendar. HD-02.
-- ===========================================================================
-- observed_date carries the weekend shift: a Saturday holiday is observed on
-- the preceding Friday and a Sunday holiday on the following Monday. It is
-- stored rather than computed so a one-off company decision to observe a
-- holiday on a different day needs no code change.
CREATE TABLE benefit_holiday_calendar (
  id            INT          NOT NULL AUTO_INCREMENT,
  holiday_date  DATE         NOT NULL,
  observed_date DATE         NOT NULL,
  display_name  VARCHAR(128) NOT NULL,
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_by    INT          NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bhc_holiday_date (holiday_date),
  KEY idx_bhc_observed (observed_date),
  CONSTRAINT fk_bhc_created_by FOREIGN KEY (created_by) REFERENCES user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 15. Floating holiday usage. HD-04, HD-06.
-- ===========================================================================
-- Tracked per member per benefit year against the entitlement on the policy
-- version. Floating holidays have no ledger and no balance (HD-01) — this is a
-- count against an entitlement, not an accrual.
CREATE TABLE benefit_floating_usage (
  id             INT          NOT NULL AUTO_INCREMENT,
  profile_id     INT          NOT NULL,
  benefit_year   SMALLINT UNSIGNED NOT NULL,
  used_date      DATE         NOT NULL,
  hours          DECIMAL(5,2) NOT NULL,
  time_entry_id  BIGINT       NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bfu_profile_date (profile_id, used_date),
  KEY idx_bfu_year (profile_id, benefit_year),
  CONSTRAINT fk_bfu_profile FOREIGN KEY (profile_id)    REFERENCES time_profile(id),
  -- ON DELETE CASCADE, added 2026-09-08. Without it the default is RESTRICT,
  -- and a team member who takes a floating holiday can never delete the
  -- paid-holiday entry again. A floating usage row exists only to record that
  -- THAT entry spent a day of entitlement, so if the entry goes the day was
  -- not taken and the entitlement must come back. Deliberately not applied to
  -- benefit_ledger_transaction's fk_blt_entry, where cascading would delete
  -- ledger rows from an append-only record.
  CONSTRAINT fk_bfu_entry   FOREIGN KEY (time_entry_id) REFERENCES time_entry(id)
                            ON DELETE CASCADE,
  CONSTRAINT chk_bfu_hours  CHECK (hours > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- 16. Migration-sourced historical leave. MG-05.
-- ===========================================================================
-- THIS TABLE DELIBERATELY DOES NOT AFFECT ANY BALANCE. It is the home for
-- historical leave imported from the legacy Tracking tab and Gusto, which
-- MSCO could not corroborate (Findings 16 and 17).
--
-- Keeping it out of benefit_ledger_transaction is the whole point: opening
-- balances under MG-07 are the authoritative figures, so if this history also
-- posted to the ledger the same time off would be deducted twice. Nothing in
-- the balance path reads this table (AS-54).
CREATE TABLE benefit_migration_leave (
  id                 BIGINT       NOT NULL AUTO_INCREMENT,
  profile_id         INT          NOT NULL,
  category_id        INT          NULL,
  src_leave_date     DATE         NOT NULL,
  src_hours          DECIMAL(8,2) NOT NULL,
  src_system         VARCHAR(32)  NOT NULL,
  src_reference      VARCHAR(255) NULL,
  source_fingerprint CHAR(64)     NOT NULL,
  source_row_number  INT          NOT NULL,
  is_verified        TINYINT(1)   NOT NULL DEFAULT 0,
  import_label       VARCHAR(64)  NOT NULL,
  created_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bml_fingerprint_row (source_fingerprint, source_row_number),
  KEY idx_bml_profile_date (profile_id, src_leave_date),
  CONSTRAINT fk_bml_profile  FOREIGN KEY (profile_id)  REFERENCES time_profile(id),
  CONSTRAINT fk_bml_category FOREIGN KEY (category_id) REFERENCES time_category(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Uniqueness includes the source row number for the same reason
-- time_import_row does: rows in a legacy export legitimately share a
-- fingerprint, and MG-15 requires the import to be idempotent regardless.
--
-- is_verified defaults to 0 because MG-05 imports this history flagged
-- unverified. Nothing sets it to 1 automatically.

-- ===========================================================================
-- 17. Correction cascade queue. CO-16, CO-17.
--     ONLY NEEDED IF THE CASCADE IS QUEUED RATHER THAN INLINE. Strike this
--     statement if the decision goes the other way.
-- ===========================================================================
-- A correction to one week changes the trailing window of the twelve weeks
-- after it, so a resubmission enqueues those weeks rather than recalculating
-- thirteen weeks inside the member's request.
--
-- active_key exists to make enqueueing idempotent without blocking a later
-- correction to the same week. It is NULL once a row reaches done or failed,
-- and NULLs do not collide in a MySQL unique index, so there can be only one
-- queued-or-running row per member and week while any number of completed
-- rows accumulate as history. A plain unique key on
-- (profile_id, week_start_date, state) would have allowed exactly one 'done'
-- row ever and made the second correction of a week fail on completion.
CREATE TABLE benefit_cascade_queue (
  id                  BIGINT       NOT NULL AUTO_INCREMENT,
  profile_id          INT          NOT NULL,
  week_start_date     DATE         NOT NULL,
  trigger_week_start  DATE         NOT NULL,
  trigger_reason      ENUM('resubmission','eligibility_moved','loa_changed','manual') NOT NULL,
  state               ENUM('queued','running','done','failed') NOT NULL DEFAULT 'queued',
  active_key          VARCHAR(32)  GENERATED ALWAYS AS (
                        IF(state IN ('queued','running'),
                           CONCAT(profile_id, ':', week_start_date),
                           NULL)
                      ) STORED,
  attempts            SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_error          VARCHAR(500) NULL,
  enqueued_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at        DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bcq_active (active_key),
  KEY idx_bcq_state (state, enqueued_at),
  KEY idx_bcq_profile_week (profile_id, week_start_date),
  CONSTRAINT fk_bcq_profile FOREIGN KEY (profile_id) REFERENCES time_profile(id),
  CONSTRAINT chk_bcq_monday CHECK (DAYOFWEEK(week_start_date) = 2)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- Verification. Read-only. Run after the statements above.
-- ===========================================================================
-- 1. All fifteen tables exist and are InnoDB / utf8mb4.
--
-- SELECT table_name, engine, table_collation
--   FROM information_schema.tables
--  WHERE table_schema = DATABASE() AND table_name LIKE 'benefit\_%'
--  ORDER BY table_name;
--
-- 2. The five new time_profile columns and the payment_batch rail exist.
--
-- SELECT table_name, column_name, column_type, is_nullable
--   FROM information_schema.columns
--  WHERE table_schema = DATABASE()
--    AND ((table_name = 'time_profile'
--          AND column_name IN ('original_start_date','work_country','work_region',
--                              'payment_rail','coach_profile_id'))
--      OR (table_name = 'payment_batch' AND column_name = 'rail'))
--  ORDER BY table_name, ordinal_position;
--
-- 3. Every foreign key resolved.
--
-- SELECT constraint_name, table_name, referenced_table_name
--   FROM information_schema.referential_constraints
--  WHERE constraint_schema = DATABASE()
--    AND (table_name LIKE 'benefit\_%' OR constraint_name IN ('fk_tp_coach'))
--  ORDER BY table_name, constraint_name;
--
-- 4. CHECK constraints are enforced, not merely parsed. Expect a non-empty
--    list on MySQL 8.0.16+; an empty list means every chk_ rule above is
--    decorative and the application is the only guard.
--
-- SELECT constraint_name, check_clause
--   FROM information_schema.check_constraints
--  WHERE constraint_schema = DATABASE() AND constraint_name LIKE 'chk_b%'
--  ORDER BY constraint_name;
--
-- 5. No policy row references a category that is not paid leave, and none
--    references paid_holiday, which has no ledger and no balance.
--
-- SELECT 'policy_benefit' AS src, bpb.category_id, tc.code, tc.category_type
--   FROM benefit_policy_benefit bpb
--   JOIN time_category tc ON tc.id = bpb.category_id
--  WHERE tc.category_type <> 'leave' OR tc.code = 'paid_holiday'
--  UNION ALL
-- SELECT 'policy_rate', bpr.category_id, tc.code, tc.category_type
--   FROM benefit_policy_rate bpr
--   JOIN time_category tc ON tc.id = bpr.category_id
--  WHERE tc.category_type <> 'leave' OR tc.code = 'paid_holiday';
--
-- Expect zero rows from query 5 after the seed file has run.
