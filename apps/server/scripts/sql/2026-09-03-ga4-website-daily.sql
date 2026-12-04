-- apps/server/scripts/sql/2026-09-03-ga4-website-daily.sql
-- For Ruben (argos-db). DDL only — do not run from app code.
-- Revenue Driver Synthesis / prod hardening: cached daily GA4 spine by website.
--
-- Verified 2026-09-04: table EXISTS on argos-db (empty). App pull + cache-first period reads follow.

-- Idempotent check (optional):
-- SELECT TABLE_NAME FROM information_schema.TABLES
--  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ga4_website_daily';

CREATE TABLE ga4_website_daily (
  website_id              INT UNSIGNED    NOT NULL,
  report_date             DATE            NOT NULL,
  channel                 VARCHAR(64)     NOT NULL DEFAULT 'sitewide',
  revenue                 DECIMAL(18,2)   NOT NULL DEFAULT 0,
  transactions            DECIMAL(18,4)   NOT NULL DEFAULT 0,
  sessions                DECIMAL(18,4)   NOT NULL DEFAULT 0,
  ga4_property_id         VARCHAR(32)     NULL,
  pulled_at               DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (website_id, report_date, channel),
  KEY idx_report_date (report_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notes for sync/backfill (application, after DDL):
-- - channel = 'sitewide' or GA4 default channel grouping name
--   (e.g. 'Organic Search', 'Paid Search', 'Direct', …).
-- - Empty on create is fine; backfill via script; daily job fills going forward.
-- - No FK to websites (flagged / inactive sites still valid).
-- - App: period attribution reads cache first; live GA4 only for missing days.
