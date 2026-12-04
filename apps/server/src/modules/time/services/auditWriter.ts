// apps/server/src/modules/time/services/auditWriter.ts
import type { PoolConnection } from 'mysql2/promise';
import type { TimeAuditEventInput } from '@argos/types';
import { buildAuditInsert } from './audit';

export { buildAuditInsert, MAX_AUDIT_REASON_LENGTH } from './audit';

/**
 * Write one audit event on a connection the caller already owns.
 *
 * Takes the connection rather than acquiring its own on purpose: the event must
 * join the caller's transaction, so a change and the record of that change
 * commit together or not at all. A writer that opened its own connection could
 * leave an event behind after the change it describes was rolled back.
 */
export async function writeAuditEvent(
  connection: PoolConnection,
  event: TimeAuditEventInput,
): Promise<void> {
  const { sql, params } = buildAuditInsert(event);
  await connection.execute(sql, params);
}
