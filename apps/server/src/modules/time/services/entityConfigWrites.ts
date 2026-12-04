// apps/server/src/modules/time/services/entityConfigWrites.ts
import type { RowDataPacket } from 'mysql2/promise';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from './auditWriter';
import { rollbackAndRethrow } from './transactions';

/**
 * Set one entity's billability default.
 *
 * An upsert rather than an update: Phase 1's seed gave every current client a
 * row, but a client added since would have none, and an admin editing that
 * client must not silently write nothing. Unlike the Phase 1 seed builder,
 * which deliberately never overwrites `default_billable` on conflict, this
 * write is itself the admin's decision, so ON DUPLICATE KEY UPDATE does set it.
 */
export async function setEntityBillability(
  clientRecordId: number,
  defaultBillable: boolean,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    // Read with FOR UPDATE, inside the transaction, so the audited prior
    // value is actually the state the upsert below replaces: the lock closes
    // the window a plain SELECT leaves open under REPEATABLE READ, where a
    // concurrent admin edit could land between this read and the upsert and
    // the audit event would record a prior value that was never overwritten.
    // A client with no existing row has no prior value; null is correct
    // there, and the audit column is JSON NULL. FOR UPDATE on a row that does
    // not yet exist takes a gap lock rather than locking nothing, which is
    // fine here: the only statement that could conflict with that gap is
    // this same upsert running concurrently for the same client, and MySQL's
    // handling of that (one waits, then proceeds) is the serialization this
    // function needs anyway.
    const [priorRows] = await connection.execute<RowDataPacket[]>(
      `SELECT default_billable FROM time_entity_config WHERE client_record_id = ? FOR UPDATE`,
      [clientRecordId],
    );
    const priorRow = priorRows[0];
    const priorValue = priorRow
      ? { defaultBillable: Boolean(priorRow.default_billable) }
      : null;

    await connection.execute(
      `INSERT INTO time_entity_config (client_record_id, default_billable, updated_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE default_billable = VALUES(default_billable),
                               updated_by       = VALUES(updated_by)`,
      [clientRecordId, defaultBillable ? 1 : 0, actorUserId],
    );

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'entity_config.update',
      recordType: 'time_entity_config',
      recordId: clientRecordId,
      priorValue,
      newValue: { defaultBillable },
      reason: null,
    });

    await connection.commit();
  } catch (error) {
    return rollbackAndRethrow(connection, error);
  } finally {
    connection.release();
  }
}
