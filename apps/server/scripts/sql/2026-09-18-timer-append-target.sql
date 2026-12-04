-- apps/server/scripts/sql/2026-09-18-timer-append-target.sql
--
-- Argos Time Tracking — a timer that adds to an already-logged entry.
--
-- Approved by Andrew 2026-09-18; applied the same day against the argos
-- database by Claude, under the ruben-pc login through the Cloud SQL proxy.
-- Schema changes still go in by hand — see the 2026-08-25 pause migration for
-- why there is no scoped DDL account to run them.
--
-- One nullable column, holding the entry an appending timer tops up. NULL is
-- an ordinary timer, which is what every existing row already is, so this is
-- backward compatible: nothing has to backfill and no read changes meaning.
-- The two timers running when it was applied were unaffected.
--
-- BIGINT, not INT, and this is not cosmetic: time_entry.id is bigint, and
-- MySQL refuses a foreign key across mismatched integer types. The original
-- design for this feature said INT and would have failed outright.
--
-- ON DELETE SET NULL is load-bearing rather than defensive. Deleting the
-- target entry while its timer runs nulls this column, and the stop then falls
-- back to writing a new entry the ordinary way — so the member's tracked time
-- survives an entry that does not. services/entryRules.ts `decideTimerAppend`
-- is the other half of that rule; neither is complete without the other.
--
-- No index is declared here. InnoDB creates one for the foreign key
-- automatically, and nothing queries this column on its own — it is read only
-- via the timer row that holds it, whose primary key is profile_id.
-- ---------------------------------------------------------------------------

ALTER TABLE time_timer
  ADD COLUMN target_entry_id BIGINT NULL,
  ADD CONSTRAINT fk_tt_target_entry FOREIGN KEY (target_entry_id)
      REFERENCES time_entry(id) ON DELETE SET NULL;
