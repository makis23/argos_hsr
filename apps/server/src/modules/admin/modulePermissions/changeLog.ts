// apps/server/src/modules/admin/modulePermissions/changeLog.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  PermissionChangeDelta,
  PermissionChangeSource,
  PermissionState,
} from '@argos/types';
import { permissionKey } from './permissionDiff';
import { log } from '../../../utils/log';

interface PriorRow extends RowDataPacket {
  user_id: number;
  module_id: number;
  permission_access: number;
  permission_admin: number;
}

/**
 * Current permissions for the given users, keyed for diffPermissions.
 *
 * Takes the caller's connection so the read happens inside the same
 * transaction as the write that follows it. Reading on a separate connection
 * would let a concurrent save land in between, and the diff would be computed
 * against state that no longer exists.
 */
export async function readPriorPermissions(
  connection: PoolConnection,
  userIds: number[],
): Promise<Map<string, PermissionState>> {
  const prior = new Map<string, PermissionState>();
  if (userIds.length === 0) {
    return prior;
  }

  const placeholders = userIds.map(() => '?').join(', ');
  const [rows] = await connection.execute<PriorRow[]>(
    `SELECT user_id, module_id, permission_access, permission_admin
       FROM module_user_rel
      WHERE user_id IN (${placeholders})`,
    userIds,
  );

  for (const row of rows) {
    prior.set(permissionKey(row.user_id, row.module_id), {
      access: Boolean(row.permission_access),
      admin: Boolean(row.permission_admin),
    });
  }

  return prior;
}

/**
 * Append change rows to the log.
 *
 * Uses the CALLER's connection deliberately. The log write belongs to the
 * caller's transaction, so a permission save that rolls back takes its audit
 * rows with it. There is no path that records a change which did not happen,
 * and none that applies a change without recording it.
 *
 * The caller is responsible for committing.
 */
export async function recordPermissionChanges(
  connection: PoolConnection,
  deltas: PermissionChangeDelta[],
  changedBy: number | null,
  source: PermissionChangeSource,
): Promise<void> {
  if (deltas.length === 0) {
    return;
  }

  const placeholders = deltas.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())').join(', ');
  const values = deltas.flatMap((d) => [
    d.userId,
    d.moduleId,
    d.priorAccess === null ? null : d.priorAccess ? 1 : 0,
    d.priorAdmin === null ? null : d.priorAdmin ? 1 : 0,
    d.newAccess ? 1 : 0,
    d.newAdmin ? 1 : 0,
    changedBy,
    source,
  ]);

  await connection.query(
    `INSERT INTO module_permission_change_log
       (user_id, module_id, prior_access, prior_admin,
        new_access, new_admin, changed_by, source, occurred_at_utc)
     VALUES ${placeholders}`,
    values,
  );

  log.info('PermissionChangeLog', `recorded ${deltas.length} change(s), source=${source}`);
}
