// apps/server/src/modules/time/services/categoriesRepo.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { TimeCategory } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapCategoryRow } from './rowMappers';

/** Every category, in display order. Includes non-selectable ones for reporting. */
export async function listCategories(): Promise<TimeCategory[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, code, display_name, category_type, system_area,
              is_selectable, display_order
         FROM time_category
        ORDER BY display_order, display_name`,
    );
    return rows.map(mapCategoryRow);
  } finally {
    connection.release();
  }
}
