-- apps/server/scripts/sql/2026-09-08-floating-usage-entry-cascade.sql
--
-- `benefit_floating_usage.time_entry_id` gains ON DELETE CASCADE.
--
-- THE BUG THIS FIXES. `fk_bfu_entry` was created with no ON DELETE clause, so
-- MySQL applied the default, RESTRICT. Once a paid-holiday entry has been
-- recorded as floating usage, the database refuses to delete that time entry —
-- a team member who takes a floating holiday and then changes their mind
-- cannot remove it, and the daily log shows only a generic save failure.
-- Reproduced on dev against time_entry 40712.
--
-- WHY CASCADE RATHER THAN SET NULL. A floating usage row exists only to record
-- that a particular paid-holiday entry spent a day of the HD-04 entitlement.
-- If that entry is gone the holiday was not taken, so the entitlement must come
-- back. SET NULL would keep the day spent while erasing what spent it, which
-- is the worst of both: the member is charged for a holiday with nothing left
-- in the system to explain the charge.
--
-- WHY THIS IS SAFE HERE AND WOULD NOT BE ON THE LEDGER. `benefit_ledger_
-- transaction` also has a foreign key to `time_entry` (fk_blt_entry), and
-- cascading THAT would delete ledger rows when a timesheet entry is removed,
-- destroying an append-only record. It is left exactly as it is. The column is
-- in any case dormant: `ledgerMappers.ts` writes source_time_entry_id as NULL
-- on every row, so fk_blt_entry has never had a value to restrict.
--
-- Floating usage is derived state and carries no balance (HD-01), which is
-- what makes deleting it the correct response rather than a loss.
--
-- Account: the scoped DDL account. Note that `DROP FOREIGN KEY` is a form of
-- ALTER rather than a DROP TABLE; if the account's grant refuses it, this needs
-- running under credentials that permit it.

-- Drop and recreate: MySQL has no syntax for altering an existing constraint's
-- referential action in place. The backing index survives the drop and is
-- reused by the re-add, so no index is rebuilt.
ALTER TABLE benefit_floating_usage
  DROP FOREIGN KEY fk_bfu_entry;

ALTER TABLE benefit_floating_usage
  ADD CONSTRAINT fk_bfu_entry
  FOREIGN KEY (time_entry_id) REFERENCES time_entry(id)
  ON DELETE CASCADE;
