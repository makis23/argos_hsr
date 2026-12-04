// apps/server/src/modules/time/services/weekStatus.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { LocalDate, TimesheetWeekStatus, WeekStatusRow } from '@argos/types';
import { weekStartFor } from './weeks';
import { decideWeekTouch } from './weekTouchRules';
import { writeAuditEvent } from './auditWriter';
import { ConflictError } from './writeErrors';

/**
 * A week's status, locked for the rest of the caller's transaction.
 *
 * THE MISSING ROW IS THE POINT. An unsubmitted week has no `timesheet_week`
 * row at all — `'open'` is the absence of one, and the stored ENUM has only the
 * other three values (parent spec §5.1, the design's most error-prone point).
 * So no row here is a legitimate `'open'`, never a `NotFoundError`.
 *
 * `FOR UPDATE` rather than a plain `SELECT`: the caller is about to act on this
 * status, and under REPEATABLE READ a plain read would let a concurrent
 * submission or payment lock land between the read and the act. On a missing
 * row the lock is a gap lock on `uq_tw_profile_week`, which is what stops a
 * concurrent INSERT of the very row we just concluded does not exist.
 *
 * Takes the caller's connection rather than acquiring its own, for the same
 * reason `writeAuditEvent` does: the lock is worth nothing outside the
 * transaction whose write it is protecting.
 */
export async function readWeekStatus(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
): Promise<WeekStatusRow> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, status FROM timesheet_week
      WHERE profile_id = ? AND week_start_date = ?
        FOR UPDATE`,
    [profileId, weekStart],
  );

  const row = rows[0];
  if (!row) return { id: null, status: 'open' };

  return { id: Number(row.id), status: String(row.status) as TimesheetWeekStatus };
}

/**
 * The single enforcement point for TS-06 and TS-10.
 *
 * Every entry create, edit and delete calls this. It lives in the service layer
 * rather than in a controller so that hitting the API directly cannot bypass it
 * (parent spec §5.2).
 *
 * The three branches are all built now, even though in Phase 2 nothing can
 * submit or lock a week yet, so two of them are correct but unreachable until
 * Phase 3. Writing them now costs a few lines; retrofitting an enforcement
 * point under live writes later does not.
 *
 * `stopTimer` does NOT call this — it needs to report an unwritable week rather
 * than throw on one, so it calls `readWeekStatus` itself, filters, then calls
 * this for each segment it does write. The second read is free: the transaction
 * already holds that row's lock.
 */
export async function touchWeek(
  connection: PoolConnection,
  profileId: number,
  localWorkDate: LocalDate,
  actorUserId: number,
): Promise<void> {
  const weekStart = weekStartFor(localWorkDate);
  const week = await readWeekStatus(connection, profileId, weekStart);

  switch (decideWeekTouch(week.status)) {
    case 'none':
      return;

    case 'reject':
      // A 409, not a 403: the request is well-formed and the caller is
      // permitted, but the week's current state forbids the change. The
      // message is forwarded to the caller verbatim by classifyWriteError
      // because naming the week is the actionable part.
      throw new ConflictError(
        `the week of ${weekStart} is locked for payment and cannot be changed. `
          + 'An admin can reopen it with a reason.',
      );

    case 'flip': {
      if (week.id === null) {
        // Unreachable: 'flip' comes only from a stored status, which requires a
        // row. Asserted rather than assumed because the audit event below needs
        // a real record id and a null would be written as 0.
        throw new Error('a submitted week must have a timesheet_week row');
      }
      await connection.execute(
        `UPDATE timesheet_week SET status = 'resubmission_required' WHERE id = ?`,
        [week.id],
      );
      await writeAuditEvent(connection, {
        actorUserId,
        action: 'week.resubmit',
        recordType: 'timesheet_week',
        recordId: week.id,
        priorValue: { status: week.status, weekStartDate: weekStart },
        newValue: { status: 'resubmission_required', weekStartDate: weekStart },
        // No reason: this is a system consequence of editing the week, not a
        // human decision. The reason column carries why a PERSON chose
        // something — see billability.override, which does populate it.
        reason: null,
      });
      return;
    }
  }
}
