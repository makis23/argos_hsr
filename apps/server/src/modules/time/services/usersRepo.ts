// apps/server/src/modules/time/services/usersRepo.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { AssignableUser } from '@argos/types';
import { argosPool } from '../../../config/database';

/**
 * Every Argos user, for the new-profile dropdown on the profiles screen.
 *
 * Every user is returned, including those already linked to a profile — the
 * dropdown marks those unavailable rather than omitting them, because a
 * hidden user reads as missing data. Ordered by `name` then `email` to match
 * the admin module's own user query, so the dropdown is stable.
 */
export async function listAssignableUsers(): Promise<AssignableUser[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, email, name
         FROM user
        ORDER BY name ASC, email ASC`,
    );
    return rows.map((row) => ({
      id: Number(row.id),
      email: String(row.email),
      name: row.name === null ? null : String(row.name),
    }));
  } finally {
    connection.release();
  }
}
