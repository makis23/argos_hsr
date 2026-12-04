-- apps/server/scripts/sql/2026-10-07-role-forecasts.sql
--
-- Hours forecasts by role, for Profitability by Client (Phase 2).
--
-- Approved by Andrew 2026-10-07; applied the same day under the ruben-pc login through the Cloud SQL
-- proxy. August and September 2026 were then snapshotted (133 rows each, spec §10).
--
-- Three tables and one seed row. Nothing existing changes.
--
-- 1. forecast_rate_version: the rates and CSM limits as admin-editable data, not code (R2.4).
--    One row per version, all five rates and both limits together, because a version is one
--    coherent model; splitting it per role would let half a change take effect. Append-only: a
--    change is a new version effective from the first of a month. The hourly split ratios
--    (R2.5) are derived from the rates, so they are not stored and cannot disagree with them.
--
-- 2. website_hourly_contract: contracted monthly hours for an Hourly client's website and line.
--    The Invoice Forecasts sheet has no hours, so these are entered in Argos. Effective-dated
--    (exclusive effective_to) like role history; a contract replaces that line's invoice
--    calculation for the months it covers.
--
-- 3. website_role_forecast: the monthly snapshot (R2.1, R2.6, R2.7). One row per month, website and
--    role. A month's forecast does not move when the sheet changes later: only a deliberate re-run
--    rewrites calculated_hours, and a re-run never touches the override columns. A role whose
--    source disappears on re-run is set to 0 rather than deleted. Every change also writes a
--    time_audit_event.
--    - calculated_hours is always kept beside override_hours, so the report can show both and flag
--      overridden values (R2.6). override_reason is required with an override, enforced by CHECK.
--    - rate_version_id records which rates produced the row (R2.4); source_recorded_at_utc the
--      Invoice Forecasts load it was calculated from.
--    - client_record_id is denormalized from the website so the report filters by client without
--      the CAST join websites.client_id needs (it is an INT holding clients.id, a varchar).
--
-- 4. Seed: rate version 1 with the spec §5 values, effective 2026-08-01 so August and September
--    can be backfilled (spec §10).
-- ---------------------------------------------------------------------------

CREATE TABLE forecast_rate_version (
  id                   INT           NOT NULL AUTO_INCREMENT,
  effective_from       DATE          NOT NULL,
  csm_rate             DECIMAL(8,6)  NOT NULL,
  sem_analyst_rate     DECIMAL(8,6)  NOT NULL,
  sem_specialist_rate  DECIMAL(8,6)  NOT NULL,
  seo_analyst_rate     DECIMAL(8,6)  NOT NULL,
  seo_specialist_rate  DECIMAL(8,6)  NOT NULL,
  csm_min_hours        DECIMAL(6,2)  NOT NULL,
  csm_max_hours        DECIMAL(6,2)  NOT NULL,
  note                 VARCHAR(255)  NULL,
  created_by           INT           NOT NULL,
  created_at           TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_frv_effective (effective_from),
  CONSTRAINT chk_frv_first_of_month CHECK (DAYOFMONTH(effective_from) = 1),
  CONSTRAINT chk_frv_csm_limits CHECK (csm_min_hours <= csm_max_hours)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE website_hourly_contract (
  id                INT           NOT NULL AUTO_INCREMENT,
  website_id        INT           NOT NULL,
  service_line      ENUM('SEM','SEO') NOT NULL,
  contracted_hours  DECIMAL(7,2)  NOT NULL,
  effective_from    DATE          NOT NULL,
  effective_to      DATE          NULL,
  created_by        INT           NOT NULL,
  created_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_whc_site (website_id, service_line, effective_from),
  CONSTRAINT fk_whc_website FOREIGN KEY (website_id) REFERENCES websites(id),
  CONSTRAINT chk_whc_hours CHECK (contracted_hours > 0),
  CONSTRAINT chk_whc_range CHECK (effective_to IS NULL OR effective_to >= effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE website_role_forecast (
  forecast_month          DATE          NOT NULL,
  website_id              INT           NOT NULL,
  role                    ENUM('CSM','SEM_ANALYST','SEM_SPECIALIST','SEO_ANALYST','SEO_SPECIALIST') NOT NULL,
  client_record_id        INT           NOT NULL,
  basis                   ENUM('invoice','hourly_contract') NOT NULL,
  invoice_basis           DECIMAL(12,2) NULL,
  calculated_hours        DECIMAL(7,2)  NOT NULL,
  override_hours          DECIMAL(7,2)  NULL,
  override_reason         VARCHAR(500)  NULL,
  override_by             INT           NULL,
  override_at_utc         DATETIME      NULL,
  rate_version_id         INT           NOT NULL,
  source_recorded_at_utc  DATETIME      NULL,
  snapshot_by             INT           NOT NULL,
  snapshot_at_utc         DATETIME      NOT NULL,
  PRIMARY KEY (forecast_month, website_id, role),
  KEY idx_wrf_client (client_record_id, forecast_month),
  CONSTRAINT fk_wrf_website FOREIGN KEY (website_id) REFERENCES websites(id),
  CONSTRAINT fk_wrf_client FOREIGN KEY (client_record_id) REFERENCES clients(record_id),
  CONSTRAINT fk_wrf_rate FOREIGN KEY (rate_version_id) REFERENCES forecast_rate_version(id),
  CONSTRAINT chk_wrf_month CHECK (DAYOFMONTH(forecast_month) = 1),
  CONSTRAINT chk_wrf_override_reason CHECK (override_hours IS NULL OR (override_reason IS NOT NULL AND override_reason <> ''))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO forecast_rate_version
  (effective_from, csm_rate, sem_analyst_rate, sem_specialist_rate, seo_analyst_rate, seo_specialist_rate,
   csm_min_hours, csm_max_hours, note, created_by)
VALUES
  ('2026-08-01', 0.000670, 0.003900, 0.002100, 0.002500, 0.010000, 2.00, 16.00,
   'Spec §5 model (Jeff McRitchie)', 5);
