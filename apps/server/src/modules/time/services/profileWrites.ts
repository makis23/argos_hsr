// apps/server/src/modules/time/services/profileWrites.ts
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { ProfileCreateInput, ProfileUpdateInput, TimeProfile } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapProfileRow } from './rowMappers';
import { ConflictError, NotFoundError, isDuplicateKeyError } from './writeErrors';
import { buildProfileUpdateClause } from './profileUpdateClause';
import { rollbackAndRethrow } from './transactions';

/**
 * `forUpdate` takes an exclusive row lock (`SELECT ... FOR UPDATE`) that holds
 * until the caller's transaction commits or rolls back. Pass `true` when this
 * read's result will be audited as "the state a later statement in this same
 * transaction replaced" — the lock is what keeps a concurrent admin edit from
 * landing between this read and that statement, which under REPEATABLE READ a
 * plain `SELECT` would not prevent. Reads that only need the current
 * committed-so-far row (e.g. reading back a row this same transaction just
 * inserted) can leave it `false`.
 */
async function readProfile(
  connection: PoolConnection,
  id: number,
  forUpdate = false,
): Promise<TimeProfile> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date
       FROM time_profile WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError(`no profile with id ${id}`);
  return mapProfileRow(row);
}

export async function createProfile(
  input: ProfileCreateInput,
  actorUserId: number,
): Promise<TimeProfile> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO time_profile
         (user_id, display_name, timezone, is_paid_hourly, is_active, tracking_start_date)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [
        input.userId, input.displayName, input.timezone,
        input.isPaidHourly ? 1 : 0, input.trackingStartDate,
      ],
    );

    const created = await readProfile(connection, result.insertId);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'profile.create',
      recordType: 'time_profile',
      recordId: created.id,
      priorValue: null,
      newValue: created as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return created;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}

export async function updateProfile(
  id: number,
  patch: ProfileUpdateInput,
  actorUserId: number,
): Promise<TimeProfile> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // Read with FOR UPDATE, inside the transaction, so the audited prior value
    // is actually the state the update below replaces: the lock closes the
    // window a plain SELECT leaves open under REPEATABLE READ, where a
    // concurrent admin edit could land between this read and the UPDATE and
    // the audit event would record a prior value that was never overwritten.
    const prior = await readProfile(connection, id, true);

    // The half of the userId rule `validateProfileUpdate` cannot enforce: it
    // is pure and sees only the patch, so it can reject `null` and a bad
    // integer but not "this profile is already linked". That check needs the
    // current row, and it needs it under the same FOR UPDATE lock the audit
    // read takes — otherwise two admins linking the same history-only profile
    // could both read `user_id IS NULL` and the second would silently
    // overwrite the first's link.
    //
    // First assignment only. Re-pointing a linked profile would move its
    // whole entry history — and its cost — to a different person, and
    // unlinking is already refused a step earlier.
    if (patch.userId !== undefined && prior.userId !== null) {
      throw new ConflictError(
        `profile ${id} is already linked to user ${prior.userId}; `
        + 'a profile cannot be moved between people',
      );
    }

    const { assignments, values } = buildProfileUpdateClause(patch);

    try {
      await connection.execute(
        `UPDATE time_profile SET ${assignments} WHERE id = ?`,
        [...values, id],
      );
    } catch (error) {
      // `uq_time_profile_user` is UNIQUE on `user_id`, so the only duplicate
      // this statement can raise is "that account already owns a different
      // profile" — the classic case being a history-only Harvest profile and
      // a profile created for the same person after they joined Argos. Named
      // here rather than left to `classifyWriteError`'s generic 409, whose
      // "a record with that value already exists" gives the admin nothing to
      // act on. Same pattern as rateWrites.ts.
      if (isDuplicateKeyError(error) && patch.userId !== undefined) {
        throw new ConflictError(
          `user ${patch.userId} is already linked to another profile; `
          + 'merge or retire that profile first',
        );
      }
      throw error;
    }

    const updated = await readProfile(connection, id);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'profile.update',
      recordType: 'time_profile',
      recordId: id,
      priorValue: prior as unknown as Record<string, unknown>,
      newValue: updated as unknown as Record<string, unknown>,
      reason: null,
    });

    await connection.commit();
    return updated;
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
