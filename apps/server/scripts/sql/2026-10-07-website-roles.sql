-- apps/server/scripts/sql/2026-10-07-website-roles.sql
--
-- Website role assignments with history, for Profitability by Client (Phase 1, plan D1).
--
-- Approved by Andrew 2026-10-07; applied the same day under the ruben-pc login through the Cloud SQL
-- proxy, then backfilled: 150 rows from 2026-07-01 (plan D12).
--
-- Roles stay on website_account_team, which ~30 alerts and the checks platform read for Slack
-- tagging. That table holds only the CURRENT holder's Slack ID, so it cannot say who held a role
-- when an hour was logged. website_role_assignment is that history, and is what hours attribution
-- reads. Both are written by one function, setWebsiteRole (website-roles/service.ts), in one
-- transaction; nothing else writes either.
--
-- 1. Two new role columns on website_account_team, same shape as the existing role columns
--    (VARCHAR(255) Slack member ID, nullable). Nullable with no default, so every existing row and
--    every existing INSERT stays valid and no alert's SELECT changes meaning.
--
-- 2. website_role_assignment, one row per holder per stint:
--    - user_id, not a Slack ID: hours are logged by time profiles, which link to user.id. The
--      Slack ID is looked up from user.slack_id when the current-holder column is written.
--    - effective_to is EXCLUSIVE and NULL while current. A replacement on day D closes the old row
--      at D and opens the new one at D, so no day belongs to two holders and none to nobody.
--      A same-day correction closes the row at its own start date, a zero-length stint that
--      covers no day, rather than deleting it.
--    - At most one open row per (website, role) is enforced by setWebsiteRole under
--      SELECT ... FOR UPDATE, not by a constraint: MySQL has no partial unique index.
--    - Rows are never deleted. Correcting history is a new row.
--    - Product Data Analyst is deliberately absent: it is not a delivery role in the spec and stays
--      Slack-only on website_account_team.
--    - DATE, not DATETIME: attribution is by local work date, matching time_entry.local_work_date.
--
-- Types follow the live schema: websites.id INT, user.id INT (signed).
-- ---------------------------------------------------------------------------

ALTER TABLE website_account_team
  ADD COLUMN sem_specialist_slack_id VARCHAR(255) NULL AFTER sem_analyst_slack_id,
  ADD COLUMN seo_specialist_slack_id VARCHAR(255) NULL AFTER seo_analyst_slack_id;

CREATE TABLE website_role_assignment (
  id              INT          NOT NULL AUTO_INCREMENT,
  website_id      INT          NOT NULL,
  role            ENUM('CSM','SEM_ANALYST','SEM_SPECIALIST','SEO_ANALYST','SEO_SPECIALIST') NOT NULL,
  user_id         INT          NOT NULL,
  effective_from  DATE         NOT NULL,
  effective_to    DATE         NULL,        -- exclusive; NULL = current holder
  created_by      INT          NOT NULL,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_wra_site_role (website_id, role, effective_from),
  KEY idx_wra_user (user_id),
  CONSTRAINT fk_wra_website FOREIGN KEY (website_id) REFERENCES websites(id),
  CONSTRAINT fk_wra_user FOREIGN KEY (user_id) REFERENCES `user`(id),
  CONSTRAINT chk_wra_range CHECK (effective_to IS NULL OR effective_to >= effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
