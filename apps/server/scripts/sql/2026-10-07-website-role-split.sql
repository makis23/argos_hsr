-- apps/server/scripts/sql/2026-10-07-website-role-split.sql
--
-- Several holders per website role, each with a whole percentage (multi-holder plan M1-M5).
--
-- Approved by Andrew 2026-10-07; applied the same day under the ruben-pc login through the Cloud SQL
-- proxy.
--
-- A stint now carries its holder's share of the role. A split change is a role change: the affected
-- stints close and new ones open on the effective date, so hours on any date use the split that
-- applied that day.
--
-- Whole percentages, 1-100. NOT NULL DEFAULT 100: every existing row is a sole holder, which is
-- what 100 means, so nothing has to be backfilled and no reader changes meaning.
--
-- What no CHECK can express, because it spans rows: the open stints of one website and role sum to
-- exactly 100, and exactly one of them has the highest percentage (the primary, whose Slack ID
-- website_account_team holds for alerts). setWebsiteRoleHolders, the only writer, enforces both
-- under SELECT ... FOR UPDATE on that website and role's open stints.
-- ---------------------------------------------------------------------------

ALTER TABLE website_role_assignment
  ADD COLUMN split_pct TINYINT UNSIGNED NOT NULL DEFAULT 100 AFTER user_id,
  ADD CONSTRAINT chk_wra_split CHECK (split_pct BETWEEN 1 AND 100);
