// apps/server/src/services/feed-data-tool-worker/lib/idempotency.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';

// §5.6 — run_id is the idempotency key for serial dupes; the row lock handles
// concurrent dupes.
//
// Extension over the base spec (the Cloud-Tasks-deadline fix): a re-delivered
// task for a run that is STILL RUNNING with a live row lock must no-op with
// 200 instead of proceeding — otherwise the retry would fail the lock claim
// and mark the run 'abandoned' while the original request is mid-flight.
// If the run says 'running' but the lock has expired, the original worker
// died: we allow the retry to proceed and re-claim.

export type IdempotencyDecision =
  | { action: 'proceed'; run: RunRow }
  | { action: 'noop'; reason: 'terminal' | 'in_flight' }
  | { action: 'missing' };


  export interface RunRow extends RowDataPacket {
    run_id: string;
    status: string;
    error_category: 'retryable' | 'permanent' | null;
    triggered_by: string;
    triggered_by_user_id: number | null;
    data_collection_id: number;
  }

const TERMINAL_STATUSES = new Set(['success', 'failed', 'abandoned', 'skipped_no_data', 'skipped_unchanged']);

async function check(
  runTable: 'feed_import_run' | 'feed_export_run',
  rowTable: 'feed_import' | 'feed_export',
  rowIdColumn: 'import_id' | 'export_id',
  runId: string
): Promise<IdempotencyDecision> {
  const [runs] = await argosPool.query<RunRow[]>(
    `SELECT run_id, status, error_category, triggered_by, triggered_by_user_id,
            data_collection_id, ${rowIdColumn} AS row_id
       FROM ${runTable} WHERE run_id = ?`,
    [runId]
  );
  const run = runs[0];
  if (!run) return { action: 'missing' };


  if (TERMINAL_STATUSES.has(run.status)) {
    // A retryable failure is not terminal — Cloud Tasks redelivered this task
    // precisely so we can try again. The pipeline resets the run to 'running'
    // and re-executes; the row lock still guards concurrency.
    if (run.status === 'failed' && run.error_category === 'retryable') {
      return { action: 'proceed', run };
    }
    return { action: 'noop', reason: 'terminal' };
  }
 

  if (run.status === 'running') {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT 1 AS live FROM ${rowTable}
        WHERE id = ? AND current_run_id = ? AND lock_expires_at > NOW()`,
      [(run as any).row_id, runId]
    );
    if (rows.length > 0) {
      // Original worker is alive and heartbeating — this delivery is a dupe.
      return { action: 'noop', reason: 'in_flight' };
    }
    // Lock expired mid-run: original worker died. Proceed; the claim in the
    // handler will succeed against the expired lock.
  }

  return { action: 'proceed', run };
}

export function checkImportRunIdempotency(runId: string): Promise<IdempotencyDecision> {
  return check('feed_import_run', 'feed_import', 'import_id', runId);
}

export function checkExportRunIdempotency(runId: string): Promise<IdempotencyDecision> {
  return check('feed_export_run', 'feed_export', 'export_id', runId);
}

/**
 * Materialize runs are collection-scoped, so the "is the original worker still
 * alive?" probe uses feed_collection_lock (holder_run_id + lock_expires_at)
 * where imports and exports use their own row's lock columns. Same three
 * outcomes, same reasoning — only the liveness table differs.
 */
export async function checkMaterializeRunIdempotency(runId: string): Promise<IdempotencyDecision> {
  const [runs] = await argosPool.query<RunRow[]>(
    `SELECT run_id, status, error_category, triggered_by, triggered_by_user_id,
            data_collection_id
       FROM feed_materialize_run WHERE run_id = ?`,
    [runId]
  );
  const run = runs[0];
  if (!run) return { action: 'missing' };

  if (TERMINAL_STATUSES.has(run.status)) {
    if (run.status === 'failed' && run.error_category === 'retryable') {
      return { action: 'proceed', run };
    }
    return { action: 'noop', reason: 'terminal' };
  }

  if (run.status === 'running') {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT 1 AS live FROM feed_collection_lock
        WHERE data_collection_id = ? AND holder_run_id = ? AND lock_expires_at > NOW()`,
      [run.data_collection_id, runId]
    );
    if (rows.length > 0) {
      // Original worker is alive and heartbeating — this delivery is a dupe.
      return { action: 'noop', reason: 'in_flight' };
    }
    // Lock expired mid-run: original worker died. Proceed and re-claim.
    //
    // Note this is weaker than the import/export probe: a run that is between
    // 'running' and its lock claim (or that failed to claim within budget)
    // shows no live lock, so a redelivery in that window proceeds. That is
    // safe — waitForCollectionLock is itself the mutex, so the second attempt
    // blocks rather than merging concurrently.
  }

  return { action: 'proceed', run };
}
