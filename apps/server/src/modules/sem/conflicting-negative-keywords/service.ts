// apps/server/src/modules/sem/conflicting-negative-keywords/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';
import { KeywordConflict } from '@argos/types';
import { googleAdsConflictingNegativesService } from '../../shared/negative-keywords/google-ads';

export async function getConflictingNegativeKeywords(websiteId: string): Promise<KeywordConflict[]> {
  const connection = await argosPool.getConnection();
  let customerId: string;
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ga.id AS google_account_id
       FROM google_accounts ga
       WHERE ga.site_id = ?
         AND ga.start_date IS NOT NULL
         AND ga.end_date IS NULL
       LIMIT 1`,
      [websiteId]
    );

    if (rows.length === 0) {
      return [];
    }

    customerId = rows[0]!.google_account_id.toString();
  } finally {
    connection.release();
  }

  const result = await googleAdsConflictingNegativesService.checkConflictingNegativeKeywords(customerId);

  if (result.skipped) {
    return [];
  }

  return result.conflicts;
}
