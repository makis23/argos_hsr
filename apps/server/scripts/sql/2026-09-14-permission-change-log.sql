-- apps/server/scripts/sql/2026-09-14-permission-change-log.sql
--
-- Change history for module_user_rel, which overwrites in place and keeps no
-- history of its own. Apply manually; Argos has no migration runner.
--
-- No foreign keys: module_deleted rows must outlive the module row they
-- describe, and user rows they describe may also be removed. The digest
-- resolves names by join where the target still exists and falls back to the
-- stored id where it does not.
--
-- prior_access / prior_admin are nullable because a first-time grant has no
-- prior row. changed_by is nullable because signup defaults are applied by the
-- domain rule, with no human actor.

CREATE TABLE module_permission_change_log (
  id              BIGINT       NOT NULL AUTO_INCREMENT,
  user_id         INT          NOT NULL,
  module_id       INT          NOT NULL,
  prior_access    TINYINT(1)   NULL,
  prior_admin     TINYINT(1)   NULL,
  new_access      TINYINT(1)   NOT NULL,
  new_admin       TINYINT(1)   NOT NULL,
  changed_by      INT          NULL,
  source          VARCHAR(32)  NOT NULL,
  occurred_at_utc DATETIME     NOT NULL,
  PRIMARY KEY (id),
  KEY idx_occurred_at (occurred_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
