// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize-pipeline.service.ts

import { v4 as uuidv4 } from 'uuid';
import { argosPool } from '../../../../config/database';
import { materializeService } from './materialize.service';
import { feedActivityService } from '../activity.service';
import { classifyError, httpStatusFor } from '../../../../services/feed-data-tool-worker/lib/error-classifier';
import {
  ensureCollectionLockRow,
  waitForCollectionLock,
  startCollectionLockHeartbeat,
  releaseCollectionLock,
  recordSuccessfulMaterialize,
} from '../../../../services/feed-data-tool-worker/lib/lock';
import { checkMaterializeRunIdempotency } from '../../../../services/feed-data-tool-worker/lib/idempotency';
import type { ErrorCategory, PipelineOutcome, MaterializeRunRequest } from '@argos/types';
import { log } from '../../../../utils/log';

// Standalone materialize as a work unit. This is the same merge an import run
// performs in its Phase B, lifted out so it can be asked for on its own — after
// a data-view config change, when the inputs have not moved but the mapping
// has.
//
// It runs on the worker under Cloud Tasks, not inside an API request. That is
// the whole point of the run model: a rebuild of a large collection takes
// minutes, outlives any browser, and must survive an instance recycling with a
// retry rather than stranding feed_collection_lock until the janitor sweeps it.
//
// Budget mirrors the import pipeline: under the Cloud Tasks 1800s dispatch
// deadline, with the margin reserved so a run that cannot get the lock in time
// fails 'retryable' on its own terms instead of being cut off mid-merge.
const REQUEST_BUDGET_MS = 28 * 60 * 1000;


export class MaterializePipelineService {

  async run(request: MaterializeRunRequest): Promise<PipelineOutcome> {
    const { collectionId, runId, workerInstanceId } = request;
    const startedAt = Date.now();

    // ── 1. Idempotency ───────────────────────────────────────────────────────
    const decision = await checkMaterializeRunIdempotency(runId);
    if (decision.action === 'noop') {
      return { httpStatus: 200, runId, status: 'noop', message: `Duplicate delivery (${decision.reason})` };
    }
    if (decision.action === 'missing') {
      // Self-heal: the run row should have been created at enqueue time.
      await argosPool.query(
        `INSERT INTO feed_materialize_run
           (run_id, data_collection_id, triggered_by, status, worker_instance_id)
         VALUES (?, ?, 'scheduled', 'queued', ?)`,
        [runId, collectionId, workerInstanceId]
      );
    }

    const triggeredByUserId = decision.action === 'proceed' ? decision.run.triggered_by_user_id : null;

    // ── 2. Run → running ─────────────────────────────────────────────────────
    // A retryable failure is re-delivered onto the SAME run row, so every phase
    // column still holds the previous attempt's outcome. Cleared here so a run
    // that succeeds on attempt 2 does not render attempt 1's error.
    await argosPool.query(
      `UPDATE feed_materialize_run
          SET status = 'running', started_at = NOW(), worker_instance_id = ?,
              materialize_status = 'pending', materialize_error = NULL,
              materialize_started_at = NULL, materialize_finished_at = NULL,
              materialize_wait_ms = NULL, error_category = NULL
        WHERE run_id = ?`,
      [workerInstanceId, runId]
    );

    const metrics: Record<string, any> = {};
    let finalStatus: 'success' | 'failed' = 'success';
    let finalError: string | null = null;
    let errorCategory: ErrorCategory | null = null;

    // ── 3. Claim the collection lock ─────────────────────────────────────────
    // There is no per-row lock here: the collection lock IS the mutex for this
    // pipeline, so it is claimed up front rather than in a second phase.
    const collectionLockToken = uuidv4();
    await ensureCollectionLockRow(collectionId);

    const waitMs = await waitForCollectionLock(
      collectionId, collectionLockToken, runId, REQUEST_BUDGET_MS,
      () => {
        argosPool.query(
          `UPDATE feed_materialize_run SET materialize_status = 'waiting_for_lock' WHERE run_id = ?`,
          [runId]
        ).catch(() => undefined);
      }
    );

    if (waitMs === null) {
      finalStatus = 'failed';
      finalError = 'Timed out waiting for the collection materialize lock within the request budget.';
      errorCategory = 'retryable';
      await argosPool.query(
        `UPDATE feed_materialize_run
            SET materialize_status = 'failed', materialize_finished_at = NOW(), materialize_error = ?
          WHERE run_id = ?`,
        [finalError, runId]
      );
    } else {
      await argosPool.query(
        `UPDATE feed_materialize_run
            SET materialize_status = 'running', materialize_started_at = NOW(), materialize_wait_ms = ?
          WHERE run_id = ?`,
        [waitMs, runId]
      );

      const stopCollectionHeartbeat = startCollectionLockHeartbeat(
        collectionId, collectionLockToken,
        () => log.error('MaterializePipeline', `Lost collection lock for collection ${collectionId}, run ${runId}`)
      );

      // ── 4. Merge ───────────────────────────────────────────────────────────
      // No need to wait for imports that are mid-fetch: they write to their
      // shadow staging tables and only swap them live under this same
      // collection lock, so the staging read here is always a complete set.
      try {
        // force: the user asked for the merge to run, so it runs even when the
        // fingerprint says the inputs are unchanged. That is the entire reason
        // this pipeline exists — the inputs have not moved, the config has.
        const result = await materializeService.materializeCollection(
          collectionId, runId, undefined, { force: true }
        );
        metrics.rowsMaterialized = result.rowsUpserted;
        metrics.rowsUnchangedByHash = result.rowsUnchangedByHash;
        metrics.rowsDeletedFromView = result.rowsDeleted;
        metrics.totalUnifiedRows = result.totalUnifiedRows;
        metrics.materializeSkipped = result.skipped;
        metrics.materializeBuckets = result.buckets;
        metrics.collectionFingerprint = result.collectionFingerprint;

        await argosPool.query(
          `UPDATE feed_materialize_run
              SET materialize_status = 'success', materialize_finished_at = NOW()
            WHERE run_id = ?`,
          [runId]
        );
        await recordSuccessfulMaterialize(collectionId, runId);
      } catch (error) {
        const classified = classifyError(error);
        finalStatus = 'failed';
        finalError = classified.message;
        errorCategory = classified.category;
        await argosPool.query(
          `UPDATE feed_materialize_run
              SET materialize_status = 'failed', materialize_finished_at = NOW(), materialize_error = ?
            WHERE run_id = ?`,
          [classified.message.slice(0, 2000), runId]
        );
      } finally {
        stopCollectionHeartbeat();
        await releaseCollectionLock(collectionId, collectionLockToken);
      }
    }

    // ── 5. Finalize ──────────────────────────────────────────────────────────
    const durationMs = Date.now() - startedAt;

    try {
      await argosPool.query(
        `UPDATE feed_materialize_run
            SET status = ?, finished_at = NOW(), total_duration_ms = ?,
                metrics = ?, error_category = ?
          WHERE run_id = ?`,
        [finalStatus, durationMs, JSON.stringify(metrics), errorCategory, runId]
      );

      await feedActivityService.logActivity(
        collectionId,
        finalStatus === 'success' ? 'materialize_pipeline_completed' : 'materialize_pipeline_failed',
        finalStatus === 'success'
          ? `View rebuilt · ${(metrics.rowsMaterialized ?? 0).toLocaleString()} changed, ${(metrics.rowsUnchangedByHash ?? 0).toLocaleString()} unchanged${(metrics.rowsDeletedFromView ?? 0) > 0 ? `, ${metrics.rowsDeletedFromView.toLocaleString()} removed` : ''} · ${Math.round(durationMs / 1000)}s`
          : `View rebuild failed: ${finalError}`,
        {
          itemCount: metrics.totalUnifiedRows ?? 0,
          status: finalStatus === 'success' ? 'completed' : 'failed',
          userId: triggeredByUserId ?? undefined,
        }
      );
    } catch (finalizeError) {
      log.error('MaterializePipeline', `Finalize failed for run ${runId}:`, finalizeError);
    }

    // ── 6. HTTP status — drives the Cloud Tasks retry decision ───────────────
    const httpStatus = finalStatus === 'success' ? 200 : httpStatusFor(errorCategory ?? 'retryable');
    return { httpStatus, runId, status: finalStatus, message: finalError ?? undefined };
  }
}

export const materializePipelineService = new MaterializePipelineService();
