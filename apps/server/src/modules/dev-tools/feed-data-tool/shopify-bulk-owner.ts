// apps/server/src/modules/dev-tools/feed-data-tool/shopify-bulk-owner.ts
//
// Who a Shopify bulk operation belongs to, answered from our own run records.
//
// Shopify runs one bulk query per app+shop, so an import that finds the slot
// taken has to decide whether to wait or to clear it. Guessing from the
// operation's age cannot make that call once a large catalog legitimately runs
// for longer than the guess: it either cancels a healthy import or waits on a
// dead one forever. Every import run records the operation it submitted
// (feed_import_run.source_operation_id), so the owner can be looked up instead.

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import type { BulkOperationOwner } from '@argos/types';

interface OwnerRow extends RowDataPacket {
  run_id: string;
  import_id: number;
  import_name: string | null;
  status: string;
  current_run_id: string | null;
  lock_live: number | null;
}

/**
 * 'live_run' — an import run that is still in progress (running now, or
 *   suspended between checks while it holds the import's lock). Never cancel.
 * 'dead_run' — submitted by a run that has finished or lost its lock. Nothing
 *   will ever read the result, so the slot can be reclaimed.
 * 'unknown'  — not submitted by an import run (the legacy streaming import, a
 *   dev tool, or a run from before operations were recorded).
 */
export async function resolveBulkOperationOwner(operationId: string): Promise<BulkOperationOwner> {
  const [rows] = await argosPool.query<OwnerRow[]>(
    `SELECT r.run_id, r.import_id, i.name AS import_name, r.status,
            i.current_run_id, (i.lock_expires_at > NOW()) AS lock_live
       FROM feed_import_run r
       LEFT JOIN feed_import i ON i.id = r.import_id
      WHERE r.source_operation_id = ?
      ORDER BY r.created_at DESC
      LIMIT 1`,
    [operationId]
  );
  const row = rows[0];
  if (!row) return { kind: 'unknown' };

  const owner = { runId: row.run_id, importId: row.import_id, importName: row.import_name };
  const inProgress = row.status === 'queued' || row.status === 'running';
  const holdsLock = row.current_run_id === row.run_id && Number(row.lock_live) === 1;

  return inProgress && holdsLock ? { kind: 'live_run', ...owner } : { kind: 'dead_run', ...owner };
}
