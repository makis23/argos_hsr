// apps/server/src/modules/time/services/rateWrites.ts
import type { RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { RateCreateInput, TimeProfileRate } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapRateRow } from './rowMappers';
import { canDeleteRate } from './rateRules';
import { NotFoundError, ConflictError, isDuplicateKeyError } from './writeErrors';
import { rollbackAndRethrow } from './transactions';

/** The columns the API surfaces for a rate row. Deliberately excludes
 *  `created_by`/`created_at` — this is what `listRates` and `addRate` return
 *  to a caller, so it must not grow columns the response shape doesn't have.
 *  `deleteRate`'s audit payload needs those extra columns too, but selects
 *  them itself rather than through this constant, so widening the audit
 *  payload can never accidentally widen what a caller sees back. */
const RATE_COLUMNS =
  'id, profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate';

/**
 * `created_at` (TIMESTAMP) as a local 'YYYY-MM-DD HH:mm:ss' string.
 *
 * mysql2 returns it as a JS Date at local time, same substrate family as the
 * DATE columns `rowMappers.ts`'s `toLocalDate` formats — see that file for
 * why `toISOString()` is wrong here too: it renders the UTC instant, so the
 * audit payload's `createdAt` would silently disagree with every other date
 * in that payload (a local string) whenever the MySQL session's timezone and
 * this Node process's timezone don't happen to agree. Built from local
 * components instead, so the payload never depends on that agreement.
 */
function toLocalDateTime(value: Date): string {
  const y = value.getFullYear();
  const mo = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  const h = String(value.getHours()).padStart(2, '0');
  const mi = String(value.getMinutes()).padStart(2, '0');
  const s = String(value.getSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}

export async function listRates(profileId: number): Promise<TimeProfileRate[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${RATE_COLUMNS} FROM time_profile_rate WHERE profile_id = ? ORDER BY effective_from DESC`,
      [profileId],
    );
    return rows.map(mapRateRow);
  } finally {
    connection.release();
  }
}

export async function addRate(
  profileId: number,
  input: RateCreateInput,
  actorUserId: number,
): Promise<TimeProfileRate> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    let insertResult: ResultSetHeader;
    try {
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO time_profile_rate
           (profile_id, effective_from, role_name, expected_weekly_hours, cost_rate, billable_rate, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          profileId, input.effectiveFrom, input.roleName,
          input.expectedWeeklyHours, input.costRate, input.billableRate, actorUserId,
        ],
      );
      insertResult = result;
    } catch (insertError) {
      // uq_tpr_profile_from is the only unique key this statement can
      // violate, so a duplicate here always means this profile already has a
      // rate on this date. The catch is scoped to just this INSERT — not the
      // whole transaction — so an unrelated ER_DUP_ENTRY from elsewhere (the
      // audit insert below, or a future statement) is never mislabelled with
      // a message about the effective date.
      if (isDuplicateKeyError(insertError)) {
        throw new ConflictError('a rate already starts on that date — pick a different effective date');
      }
      throw insertError;
    }

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${RATE_COLUMNS} FROM time_profile_rate WHERE id = ?`,
      [insertResult.insertId],
    );
    const row = rows[0];
    // Not a caller-facing condition: the row we just inserted, inside our own
    // open transaction, is missing. That is an impossible-state assertion,
    // not a 404, so it collapses to the generic 500 rather than being shown.
    if (!row) throw new Error('rate vanished immediately after insert');
    const created = mapRateRow(row);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'rate.create',
      recordType: 'time_profile_rate',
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

/**
 * Delete a rate row, but only while nothing has been costed against it.
 *
 * Rates are supersede-only once they have costed something: correcting a rate
 * that entries were already written against would silently disagree with the
 * cost those entries snapshotted. Before any entry falls on or after the
 * effective date, there is nothing to disagree with, so a launch-week typo
 * stays fixable in that window — which is also the only reason deletion can
 * be needed at all, since `uq_tpr_profile_from` blocks a same-date correction
 * from being inserted alongside the row it is meant to replace.
 *
 * Locking, stated as an obligation rather than a guarantee already held:
 * the `FOR UPDATE` below takes an exclusive lock on this one
 * `time_profile_rate` row for the rest of this transaction, so the count and
 * the delete are atomic with respect to any OTHER transaction that also
 * takes a lock on this same row — e.g. one that re-reads it with `FOR UPDATE`
 * or `FOR SHARE` before using it. It does **not**, by itself, block a plain
 * unlocked `SELECT`, and it does not touch `time_entry` at all: MySQL row
 * locks only block conflicting lockers of the locked row, not independent
 * readers and not an unrelated `INSERT` into a different table. Concretely:
 * if a future entry-write path resolves this profile's current rate with a
 * bare `SELECT` and then inserts into `time_entry` without ever locking the
 * rate row, this lock will not stop it, and the count run below can miss an
 * entry that lands concurrently — proven under REPEATABLE READ, since the
 * `COUNT` query here takes no gap lock either and so cannot block that
 * insert. This is why the requirement below is not optional:
 *
 * ANY future code path that inserts a `time_entry` row MUST, inside its own
 * transaction and before that insert, re-read the `time_profile_rate` row it
 * is about to snapshot `cost_rate`/`billable_rate` from using `SELECT ... FOR
 * UPDATE` (or `FOR SHARE` if concurrent entry-writers must not block each
 * other). It must treat a row that has vanished by the time it re-reads as a
 * signal to re-resolve the applicable rate — or, if none applies, a hard
 * error — never as license to insert with a stale snapshot. Only that
 * matching lock makes this delete's lock exclude it; today no such
 * entry-write path exists in this codebase to enforce.
 */
export async function deleteRate(
  profileId: number,
  rateId: number,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${RATE_COLUMNS}, created_by, created_at
         FROM time_profile_rate WHERE id = ? AND profile_id = ? FOR UPDATE`,
      [rateId, profileId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError(`no rate ${rateId} on profile ${profileId}`);
    const prior = mapRateRow(row);
    // The row is about to be destroyed irreversibly, so this audit event is
    // the only remaining trace of it. It carries created_by/created_at too
    // — columns `mapRateRow`/`RATE_COLUMNS` omit because the API response
    // never needs them — read directly off the raw row rather than by
    // widening RATE_COLUMNS, so what listRates/addRate return to a caller is
    // untouched by what this audit payload needs.
    const priorForAudit: Record<string, unknown> = {
      ...prior,
      createdBy: row.created_by === null ? null : Number(row.created_by),
      createdAt: toLocalDateTime(row.created_at as Date),
    };

    const [countRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM time_entry WHERE profile_id = ? AND local_work_date >= ?`,
      [profileId, prior.effectiveFrom],
    );
    const countRow = countRows[0];
    // COUNT(*) always returns exactly one row; a missing one is an
    // impossible-state assertion, not a caller-facing condition, so it
    // collapses to the generic 500 rather than being shown as a 404.
    if (!countRow) throw new Error('entry count query returned no rows');

    const verdict = canDeleteRate(Number(countRow.n));
    // A refusal is a 409, not a 400 or 404: the request was well-formed and
    // the row exists, but the current state forbids the change. verdict.reason
    // is forwarded verbatim by classifyWriteError because it is the
    // actionable half of the response — it tells the admin to add a later
    // rate instead.
    if (!verdict.ok) throw new ConflictError(verdict.reason);

    await connection.execute(
      `DELETE FROM time_profile_rate WHERE id = ? AND profile_id = ?`,
      [rateId, profileId],
    );

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'rate.delete',
      recordType: 'time_profile_rate',
      recordId: rateId,
      priorValue: priorForAudit,
      newValue: null,
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
