-- apps/server/scripts/sql/2026-10-06-feed-change-detection.sql
--
-- Feed Data Tool — skip work when nothing changed.
--
-- Approved by Ruben 2026-10-06. The three ALTERs below were applied the same
-- day (22:02 UTC) against the argos database by Claude, under the ruben_test
-- login through the Cloud SQL proxy, each with ALGORITHM=INSTANT so MySQL would
-- refuse rather than rebuild. They had to go in before the worker/server build
-- that reads them: that code writes 'skipped_unchanged' and the two
-- feed_export columns, and both would fail against the old schema. The old code
-- ignores everything added here.
--
-- Every statement is an instant metadata change on MySQL 8 (ADD COLUMN at the
-- end of the table, ENUM value appended at the end of the list): no table
-- rebuild, no lock held for longer than the statement itself.
-- ---------------------------------------------------------------------------

-- Goes up by one each time the collection's materialized view actually changes
-- (rows upserted or deleted by materialize, or rewritten by a field rename or
-- removal). Skipped materializes leave it alone, which is what lets an export
-- tell "the view changed" from "a run happened".
ALTER TABLE feed_collection_lock
  ADD COLUMN content_version BIGINT UNSIGNED NOT NULL DEFAULT 0;

-- What the export's last fully clean run was computed from: the collection's
-- content_version at the time, and a hash of everything else that shapes the
-- output (destination config, attribute mapping, transformers, filter, the UTC
-- day, the worker revision). A scheduled run that finds both unchanged has
-- nothing new to send and ends as 'skipped_unchanged'. NULL = never recorded,
-- so the next run always does the full work.
ALTER TABLE feed_export
  ADD COLUMN last_processed_content_version BIGINT UNSIGNED NULL DEFAULT NULL,
  ADD COLUMN last_processed_config_hash CHAR(64) NULL DEFAULT NULL;

ALTER TABLE feed_export_run
  MODIFY COLUMN status
    ENUM('queued','running','success','failed','skipped_no_data','abandoned','skipped_unchanged')
    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'queued';

-- ---------------------------------------------------------------------------
-- Optional, and not instant: widen the staging tables' key index to
-- (external_row_key, raw_hash).
--
-- Each import run now reads every live staging row's key and hash to compare
-- the source against. With this index MySQL answers that from the index alone;
-- without it, the same query reads the table. Correctness does not depend on
-- it, and tables created from now on get it (ensureStagingTable /
-- createStagingTable). Same index name, so nothing else changes.
--
-- Online (ALGORITHM=INPLACE, LOCK=NONE) but it rebuilds the index, which costs
-- I/O in proportion to the table: run it off-peak, biggest tables last. Step 1
-- prints one statement per table; run them one at a time.
-- ---------------------------------------------------------------------------

-- Step 1: generate the statements.
SELECT CONCAT(
         'ALTER TABLE `', table_name, '` ',
         'DROP INDEX idx_staging_external_key, ',
         'ADD INDEX idx_staging_external_key (external_row_key, raw_hash), ',
         'ALGORITHM=INPLACE, LOCK=NONE;'
       ) AS stmt
  FROM information_schema.tables
 WHERE table_schema = DATABASE()
   AND table_name REGEXP '^feed_import_staging_[0-9]+(_next)?$'
 ORDER BY data_length + index_length;
