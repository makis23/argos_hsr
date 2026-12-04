// apps/server/src/modules/jobs/alerts/permission-change-digest/services/query.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { PermissionChangeRow, PermissionChangeSource } from '@argos/types';
import { argosPool } from '../../../../../config/database';

interface ChangeRow extends RowDataPacket {
  id: number;
  user_id: number;
  user_name: string | null;
  user_email: string | null;
  module_id: number;
  module_name: string | null;
  prior_access: number | null;
  prior_admin: number | null;
  new_access: number;
  new_admin: number;
  changed_by: number | null;
  changed_by_name: string | null;
  source: string;
  occurred_at_utc: string;
}

const toBool = (v: number | null): boolean | null => (v === null ? null : Boolean(v));

/**
 * Parse a MySQL DATETIME string (e.g. "2026-09-14 19:30:39") as UTC.
 *
 * The `argosPool` connection (apps/server/src/config/database.ts, do not
 * modify) sets no `timezone` option, so mysql2 would otherwise parse
 * DATETIME columns using the Node process's LOCAL zone. occurred_at_utc is
 * written with UTC_TIMESTAMP() and IS already a true UTC instant with no
 * zone info attached to the column type — letting mysql2 build a Date from
 * it silently shifts it by the host's offset. We select the column as a
 * CHAR instead and convert it here explicitly as UTC. Do not "simplify"
 * this back to selecting the raw DATETIME.
 */
export function parseUtcDateTime(mysqlDateTime: string): Date {
  return new Date(`${mysqlDateTime.replace(' ', 'T')}Z`);
}

/**
 * Permission changes in the last `hours` hours.
 *
 * LEFT JOINs throughout: a module_deleted row outlives the module it names,
 * and a user may have been removed since. A missing name is rendered from the
 * stored id rather than dropping the row — losing an audit entry because its
 * subject was deleted would hide exactly the events most worth seeing.
 */
export async function fetchRecentPermissionChanges(hours: number): Promise<PermissionChangeRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<ChangeRow[]>(
      `SELECT l.id, l.user_id, u.name AS user_name, u.email AS user_email,
              l.module_id, m.name AS module_name,
              l.prior_access, l.prior_admin, l.new_access, l.new_admin,
              l.changed_by, a.name AS changed_by_name,
              l.source, CAST(l.occurred_at_utc AS CHAR) AS occurred_at_utc
         FROM module_permission_change_log l
         LEFT JOIN user   u ON u.id = l.user_id
         LEFT JOIN module m ON m.id = l.module_id
         LEFT JOIN user   a ON a.id = l.changed_by
        WHERE l.occurred_at_utc >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? HOUR)
        ORDER BY l.occurred_at_utc ASC, l.id ASC`,
      [hours],
    );

    return rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      userName: r.user_name,
      userEmail: r.user_email,
      moduleId: Number(r.module_id),
      moduleName: r.module_name,
      priorAccess: toBool(r.prior_access),
      priorAdmin: toBool(r.prior_admin),
      newAccess: Boolean(r.new_access),
      newAdmin: Boolean(r.new_admin),
      changedById: r.changed_by === null ? null : Number(r.changed_by),
      changedByName: r.changed_by_name,
      source: r.source as PermissionChangeSource,
      occurredAtUtc: parseUtcDateTime(r.occurred_at_utc),
    }));
  } finally {
    connection.release();
  }
}
