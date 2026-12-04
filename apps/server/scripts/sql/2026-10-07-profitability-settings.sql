-- apps/server/scripts/sql/2026-10-07-profitability-settings.sql
--
-- Report thresholds for Profitability by Client (Phase 3, R3.7).
--
-- Approved by Andrew 2026-10-07 (with the 2-hour minimum); applied the same day under the ruben-pc
-- login through the Cloud SQL proxy.
--
-- One row, enforced by CHECK (id = 1): these are two report-wide settings, not a history. Admins
-- edit them on the report; changing one re-flags every month the next time it is viewed, which is
-- the point of a threshold.
--
-- - margin_target_pct: gross margin % below which a client or website is flagged. NULL until
--   leadership agrees a number (spec section 6 open question); while NULL the margin flag is off.
-- - role_over_budget_pct and role_over_budget_min_hours: a role is flagged when its actual hours
--   exceed its forecast by more than this percentage AND by at least this many hours. Seeded at 20%
--   and 2 hours: the hours floor keeps small budgets (a 2-hour CSM) from flagging on half an hour.
-- ---------------------------------------------------------------------------

CREATE TABLE profitability_settings (
  id                    TINYINT       NOT NULL,
  margin_target_pct     DECIMAL(5,2)  NULL,
  role_over_budget_pct  DECIMAL(5,2)  NOT NULL,
  role_over_budget_min_hours DECIMAL(6,2) NOT NULL,
  updated_by            INT           NOT NULL,
  updated_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT chk_ps_single_row CHECK (id = 1),
  CONSTRAINT chk_ps_over_budget CHECK (role_over_budget_pct >= 0 AND role_over_budget_min_hours >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO profitability_settings (id, margin_target_pct, role_over_budget_pct, role_over_budget_min_hours, updated_by)
VALUES (1, NULL, 20.00, 2.00, 5);
