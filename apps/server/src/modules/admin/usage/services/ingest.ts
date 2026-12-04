// apps/server/src/modules/admin/usage/services/ingest.ts
//
// Writes the validated interval batches. The bounding rules live next door in
// ingestValidation.ts, which stays free of the database import.

import type { PoolConnection } from 'mysql2/promise';
import argosPool from '../../../../config/database';
import type { UsageIngestResult } from '@argos/types';
import { toUtcDateTimeLiteral } from './dates';
import { validateBatch, type ValidatedInterval } from './ingestValidation';

export * from './ingestValidation';

/**
 * Write a validated batch.
 *
 * One multi-row INSERT rather than a loop: a flush is a handful of rows, and a
 * single statement keeps the connection held for the shortest time.
 */
export async function storeIntervals(
  userId: number,
  intervals: ValidatedInterval[],
): Promise<number> {
  if (intervals.length === 0) return 0;

  const placeholders = intervals.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
  const params: (string | number)[] = [];
  for (const row of intervals) {
    params.push(
      userId,
      row.featureSlug,
      row.path,
      toUtcDateTimeLiteral(row.startedAt),
      toUtcDateTimeLiteral(row.endedAt),
      row.activeSecs,
      row.idleSecs,
    );
  }

  const connection: PoolConnection = await argosPool.getConnection();
  try {
    const [result] = await connection.execute(
      `INSERT INTO usage_interval
         (user_id, feature_slug, path, started_at, ended_at, active_secs, idle_secs)
       VALUES ${placeholders}`,
      params,
    );
    return (result as { affectedRows?: number }).affectedRows ?? 0;
  } finally {
    connection.release();
  }
}

export async function ingestBatch(
  userId: number,
  payload: unknown,
  now: Date = new Date(),
): Promise<UsageIngestResult> {
  const { accepted, rejected } = validateBatch(payload, now);
  const written = await storeIntervals(userId, accepted);
  return { accepted: written, rejected };
}
