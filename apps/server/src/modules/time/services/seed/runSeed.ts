// apps/server/src/modules/time/services/seed/runSeed.ts
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { EntityType } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { TIME_CATEGORY_SEED } from '../categories';
import { buildCategoryUpsert } from './categorySeed';
import { buildEntityConfigUpsert } from './entityConfigSeed';

/**
 * Seed time_category and time_entity_config. Idempotent.
 *
 * Both statements run in one transaction: a half-seeded reference table would
 * let entries be created against some categories and not others.
 */
export async function seedTimeFoundation(): Promise<{ categories: number; entities: number }> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const categories = buildCategoryUpsert(TIME_CATEGORY_SEED);
    const [categoryResult] = await connection.execute<ResultSetHeader>(
      categories.sql, categories.params,
    );

    const [clientRows] = await connection.execute<RowDataPacket[]>(
      'SELECT record_id, entity_type FROM clients',
    );
    const clients = clientRows.map((row) => ({
      recordId: Number(row.record_id),
      entityType: String(row.entity_type) as EntityType,
    }));

    const entities = buildEntityConfigUpsert(clients);
    const [entityResult] = await connection.execute<ResultSetHeader>(
      entities.sql, entities.params,
    );

    await connection.commit();

    return {
      categories: categoryResult.affectedRows,
      entities: entityResult.affectedRows,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
