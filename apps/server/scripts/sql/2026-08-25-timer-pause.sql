-- apps/server/scripts/sql/2026-08-25-timer-pause.sql
--
-- Argos Time Tracking — pause/resume for the running timer.
--
-- Approved by Andrew 2026-08-25; run by Andrew under his own login.
--
-- NOT run by andrew_ddl, despite what the Phase 2 schema script's header says
-- about that account. No such user exists on the argos-db instance (checked
-- 2026-08-25 against the Cloud SQL user list: aali, argos_app, root, ruben,
-- ruben-pc, ruben_test). The scoped DDL account that header describes is either
-- gone or was never created; until one exists, schema changes go in by hand.
--
-- One nullable column, no accumulator. A paused timer records the instant it
-- was paused; a resumed timer pushes started_at_utc forward by the paused
-- duration and clears this column again. Elapsed time therefore stays
-- "effective now minus started_at_utc" everywhere it is already computed —
-- readTimer, the client's local tick, and splitTimerSpan are all untouched.
--
-- NULL means running, which is what every existing row already is, so this is
-- backward compatible: nothing has to backfill and no read changes meaning.
--
-- DATETIME, not TIMESTAMP, and holding UTC — matching started_at_utc on the
-- same table. See the substrate note in services/timerWrites.ts: this column is
-- always read back through DATE_FORMAT as an explicit-Z ISO string, never as a
-- driver-parsed Date, because config/database.ts sets neither `timezone` nor
-- `dateStrings`.
-- ---------------------------------------------------------------------------

ALTER TABLE time_timer
  ADD COLUMN paused_at_utc DATETIME NULL AFTER started_at_utc;
