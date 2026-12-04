// apps/server/src/services/feed-data-tool-worker/lib/lock.ts

import { argosPool } from '../../../config/database';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { v5 as uuidv5 } from 'uuid';

// §5.3 — the core correctness primitive. All claims are conditional UPDATEs;
// exactly one concurrent claimer can win. TTLs self-release on worker death.

// TTLs are the crash-recovery window, not a work-duration allowance: every
// holder heartbeats, so a live run extends its own lock indefinitely and only
// a dead one lets it lapse. Sizing them for the slowest imaginable materialize
// just means a worker that dies mid-run blocks the row (and every scheduled
// tick for it — the dispatcher skips locked rows rather than queueing them)
// for that whole window. Keep TTL comfortably above the beat interval so a
// couple of missed beats are survivable, and no higher.
export const ROW_LOCK_TTL_MINUTES = 15;
export const COLLECTION_LOCK_TTL_MINUTES = 10;
export const HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000;

type RowLockTable = 'feed_import' | 'feed_export';

// ─── Per-row locks (feed_import / feed_export) ───────────────────────────────

// A run that suspends between requests (an import waiting on a Shopify bulk
// operation) keeps its row locked with a token derived from its run id, so the
// follow-up delivery can take the lock back and nobody else can. Derived rather
// than stored because lock_token is a 36-char column with no room for a prefix,
// and a v5 UUID fits it exactly.
const RESUME_TOKEN_NAMESPACE = '6f1c7a52-3d0e-4d44-9a41-1b8f3f0c2e7d';

export function resumeTokenFor(runId: string): string {
  return uuidv5(runId, RESUME_TOKEN_NAMESPACE);
}

/**
 * Claims the row when it is free, when its lock has expired, or when it is
 * reserved for this very run (see reserveRowLockForResume). The reservation
 * token is swapped for `lockToken` in the same statement, so of two deliveries
 * for one suspended run exactly one wins.
 */
export async function claimRowLock(
  table: RowLockTable,
  rowId: number,
  lockToken: string,
  runId: string
): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE ${table}
        SET lock_token = ?,
            lock_expires_at = NOW() + INTERVAL ${ROW_LOCK_TTL_MINUTES} MINUTE,
            last_run_status = 'running',
            current_run_id = ?
      WHERE id = ?
        AND (lock_token IS NULL OR lock_expires_at < NOW() OR lock_token = ?)`,
    [lockToken, runId, rowId, resumeTokenFor(runId)]
  );
  return result.affectedRows === 1;
}

/**
 * Hands the row lock from the request that is ending to the run's next
 * delivery. The row stays locked — the dispatcher and "Run now" both treat it
 * as running — for `ttlMinutes`, after which it lapses like any dead lock.
 * Returns false if `lockToken` no longer held the lock.
 */
export async function reserveRowLockForResume(
  table: RowLockTable,
  rowId: number,
  lockToken: string,
  runId: string,
  ttlMinutes: number = ROW_LOCK_TTL_MINUTES
): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE ${table}
        SET lock_token = ?,
            lock_expires_at = NOW() + INTERVAL ? MINUTE
      WHERE id = ? AND lock_token = ? AND current_run_id = ?`,
    [resumeTokenFor(runId), ttlMinutes, rowId, lockToken, runId]
  );
  return result.affectedRows === 1;
}

/** The run currently holding (or reserved) the row's lock, or null. */
export async function getRowLockHolder(table: RowLockTable, rowId: number): Promise<string | null> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT current_run_id FROM ${table}
      WHERE id = ? AND lock_token IS NOT NULL AND lock_expires_at > NOW()`,
    [rowId]
  );
  return rows[0]?.current_run_id ?? null;
}

/** Extends the TTL. Returns false if the lock was lost (token mismatch). */
export async function heartbeatRowLock(
  table: RowLockTable,
  rowId: number,
  lockToken: string
): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE ${table}
        SET lock_expires_at = NOW() + INTERVAL ${ROW_LOCK_TTL_MINUTES} MINUTE
      WHERE id = ? AND lock_token = ?`,
    [rowId, lockToken]
  );
  return result.affectedRows === 1;
}

export async function releaseRowLock(
  table: RowLockTable,
  rowId: number,
  lockToken: string
): Promise<void> {
  await argosPool.query(
    `UPDATE ${table}
        SET lock_token = NULL, lock_expires_at = NULL, current_run_id = NULL
      WHERE id = ? AND lock_token = ?`,
    [rowId, lockToken]
  );
}

/** Starts a heartbeat interval; returns a stop function. `onLost` fires if
 *  the token no longer holds the lock (TTL expired + reclaimed elsewhere). */
export function startRowLockHeartbeat(
  table: RowLockTable,
  rowId: number,
  lockToken: string,
  onLost?: () => void
): () => void {
  const timer = setInterval(async () => {
    try {
      const stillHeld = await heartbeatRowLock(table, rowId, lockToken);
      if (!stillHeld) {
        clearInterval(timer);
        onLost?.();
      }
    } catch (error) {
      console.error(`[Lock] Heartbeat failed for ${table}#${rowId}:`, error);
    }
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

// ─── Collection lock (materialize serialization, §3.4) ───────────────────────

interface CollectionLockMetaRow extends RowDataPacket {
  last_materialized_at: Date | null;
  last_materialize_run_id: string | null;
  content_version: number;
}

/** Rows are created lazily on first materialize per collection. */
export async function ensureCollectionLockRow(dataCollectionId: number): Promise<void> {
  await argosPool.query(
    `INSERT IGNORE INTO feed_collection_lock (data_collection_id) VALUES (?)`,
    [dataCollectionId]
  );
}

export async function tryClaimCollectionLock(
  dataCollectionId: number,
  lockToken: string,
  holderRunId: string
): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE feed_collection_lock
        SET lock_token = ?,
            lock_expires_at = NOW() + INTERVAL ${COLLECTION_LOCK_TTL_MINUTES} MINUTE,
            holder_run_id = ?
      WHERE data_collection_id = ?
        AND (lock_token IS NULL OR lock_expires_at < NOW())`,
    [lockToken, holderRunId, dataCollectionId]
  );
  return result.affectedRows === 1;
}

/**
 * Blocking claim with a hard time budget (§5.1 Phase B + Cloud Tasks
 * deadline safety): polls every 2s until claimed or the budget is spent.
 * Returns waitMs on success, or null if the budget ran out — the caller
 * classifies that as retryable so Cloud Tasks re-attempts the run.
 */
export async function waitForCollectionLock(
  dataCollectionId: number,
  lockToken: string,
  holderRunId: string,
  maxWaitMs: number,
  onWaiting?: () => void
): Promise<number | null> {
  const startedAt = Date.now();
  let signaledWaiting = false;

  while (true) {
    const claimed = await tryClaimCollectionLock(dataCollectionId, lockToken, holderRunId);
    if (claimed) return Date.now() - startedAt;

    if (!signaledWaiting) {
      signaledWaiting = true;
      onWaiting?.();
    }

    if (Date.now() - startedAt + 2000 > maxWaitMs) return null;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

/** Extends the TTL. Returns false if the lock was lost (token mismatch). */
export async function heartbeatCollectionLock(
  dataCollectionId: number,
  lockToken: string
): Promise<boolean> {
  const [result] = await argosPool.query<ResultSetHeader>(
    `UPDATE feed_collection_lock
        SET lock_expires_at = NOW() + INTERVAL ${COLLECTION_LOCK_TTL_MINUTES} MINUTE
      WHERE data_collection_id = ? AND lock_token = ?`,
    [dataCollectionId, lockToken]
  );
  return result.affectedRows === 1;
}

/** Mirrors startRowLockHeartbeat. Without this the TTL has to cover the
 *  slowest possible materialize, which means a worker that dies mid-merge
 *  strands the lock for that whole window and every other import on the
 *  collection burns its request budget waiting on a holder that is gone. */
export function startCollectionLockHeartbeat(
  dataCollectionId: number,
  lockToken: string,
  onLost?: () => void
): () => void {
  const timer = setInterval(async () => {
    try {
      const stillHeld = await heartbeatCollectionLock(dataCollectionId, lockToken);
      if (!stillHeld) {
        clearInterval(timer);
        onLost?.();
      }
    } catch (error) {
      console.error(`[Lock] Collection heartbeat failed for collection ${dataCollectionId}:`, error);
    }
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

export async function releaseCollectionLock(
  dataCollectionId: number,
  lockToken: string
): Promise<void> {
  await argosPool.query(
    `UPDATE feed_collection_lock
        SET lock_token = NULL, lock_expires_at = NULL, holder_run_id = NULL
      WHERE data_collection_id = ? AND lock_token = ?`,
    [dataCollectionId, lockToken]
  );
}

/** §5.1 Phase B step j — called only after a successful materialize. */
export async function recordSuccessfulMaterialize(
  dataCollectionId: number,
  runId: string
): Promise<void> {
  await argosPool.query(
    `UPDATE feed_collection_lock
        SET last_materialized_at = NOW(), last_materialize_run_id = ?
      WHERE data_collection_id = ?`,
    [runId, dataCollectionId]
  );
}

export async function getCollectionMaterializeMeta(
  dataCollectionId: number
): Promise<{ lastMaterializedAt: Date | null; lastMaterializeRunId: string | null; contentVersion: number | null }> {
  const [rows] = await argosPool.query<CollectionLockMetaRow[]>(
    `SELECT last_materialized_at, last_materialize_run_id, content_version
       FROM feed_collection_lock WHERE data_collection_id = ?`,
    [dataCollectionId]
  );
  return {
    lastMaterializedAt: rows[0]?.last_materialized_at ?? null,
    lastMaterializeRunId: rows[0]?.last_materialize_run_id ?? null,
    contentVersion: rows[0] ? Number(rows[0].content_version) : null,
  };
}

/**
 * Records that the collection's materialized view changed. Every writer of
 * feed_materialized_row calls this, and only when it actually wrote: exports
 * skip a scheduled run while the version they last pushed is still current,
 * so a write that does not bump it is a change no export will send.
 */
export async function bumpCollectionContentVersion(dataCollectionId: number): Promise<void> {
  await argosPool.query(
    `INSERT INTO feed_collection_lock (data_collection_id, content_version) VALUES (?, 1)
     ON DUPLICATE KEY UPDATE content_version = content_version + 1`,
    [dataCollectionId]
  );
}