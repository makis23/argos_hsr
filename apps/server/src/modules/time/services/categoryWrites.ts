// apps/server/src/modules/time/services/categoryWrites.ts
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import type { CategoryCreateInput, CategoryUpdateInput, TimeCategory } from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { mapCategoryRow } from './rowMappers';
import { NotFoundError } from './writeErrors';
import { buildCategoryUpdateClause } from './categoryUpdateClause';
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
async function readCategory(
  connection: PoolConnection,
  id: number,
  forUpdate = false,
): Promise<TimeCategory> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, code, display_name, category_type, system_area, is_selectable, display_order
       FROM time_category WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError(`no category with id ${id}`);
  return mapCategoryRow(row);
}

export async function createCategory(
  input: CategoryCreateInput,
  actorUserId: number,
): Promise<TimeCategory> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO time_category
         (code, display_name, category_type, system_area, is_selectable, display_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.code, input.displayName, input.categoryType,
        input.systemArea, input.isSelectable ? 1 : 0, input.displayOrder,
      ],
    );

    const created = await readCategory(connection, result.insertId);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'category.create',
      recordType: 'time_category',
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

export async function updateCategory(
  id: number,
  patch: CategoryUpdateInput,
  actorUserId: number,
): Promise<TimeCategory> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // Read with FOR UPDATE, inside the transaction, so the audited prior value
    // is actually the state the update below replaces: the lock closes the
    // window a plain SELECT leaves open under REPEATABLE READ, where a
    // concurrent admin edit could land between this read and the UPDATE and
    // the audit event would record a prior value that was never overwritten.
    // It also means a row that vanishes between here and the re-read below
    // can no longer happen: this connection holds the lock the whole time.
    const prior = await readCategory(connection, id, true);

    const { assignments, values } = buildCategoryUpdateClause(patch);

    await connection.execute(
      `UPDATE time_category SET ${assignments} WHERE id = ?`,
      [...values, id],
    );

    const updated = await readCategory(connection, id);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'category.update',
      recordType: 'time_category',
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
