// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service.ts

import { v4 as uuidv4 } from 'uuid';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import type { ImportRunMetrics, RawSourceRow, ErrorCategory, ImportRunRequest, PipelineOutcome, ImportTriggeredBy, IncrementalStagingMode, StagingApplyStrategy, StagingDiffResult } from '@argos/types';
import { getSourceAdapter, SourceNotReady, SourceSkipped } from '../sources/source-adapter';
import { isHostedSftpConfig } from '../sources/hosted-sftp-source';
import { applyRowSplit, resolveRowSplitConfig, supportsRowSplit } from '../sources/row-split';
import { materializeService, computeMappedHash } from './materialize.service';
import { computeNextRunAt } from './schedule-math';
import { StagingDiff, chooseApplyStrategy, resolveIncrementalStagingMode } from './staging-delta';
import { enqueueImportContinuation } from './cloud-tasks-client';
import { feedActivityService } from '../activity.service';
import { classifyError, httpStatusFor } from '../../../../services/feed-data-tool-worker/lib/error-classifier';
import {
  claimRowLock,
  releaseRowLock,
  reserveRowLockForResume,
  getRowLockHolder,
  startRowLockHeartbeat,
  ensureCollectionLockRow,
  waitForCollectionLock,
  startCollectionLockHeartbeat,
  releaseCollectionLock,
  recordSuccessfulMaterialize,
} from '../../../../services/feed-data-tool-worker/lib/lock';
import { checkImportRunIdempotency } from '../../../../services/feed-data-tool-worker/lib/idempotency';

// Ensure adapters self-register.
import '../sources/shopify';
import '../sources/gmc';
import '../sources/csv';
import '../sources/google-sheets';
import '../sources/url';
import '../sources/sftp';
import { log } from '../../../../utils/log';

// Total in-request budget kept under the Cloud Tasks 30-min HTTP dispatch
// deadline. Whatever Phase A doesn't spend is available as materialize
// lock-wait budget; when it runs out we fail retryable and let Cloud Tasks
// re-attempt with backoff instead of blowing the deadline mid-flight.
//
// 30 min is a ceiling, not a target: dispatchDeadline is already pinned to the
// Cloud Tasks maximum of 1800s and the worker's Cloud Run request timeout
// matches it. Work that can outlast it — a Shopify bulk operation building on
// Shopify's side — does not run inside it: Phase A suspends (see below).
const REQUEST_BUDGET_MS = 28 * 60 * 1000;
const STAGING_WRITE_BATCH = 500;
// staging_id lists in DELETE / INSERT…SELECT statements.
const STAGING_ID_BATCH = 1000;
const STAGING_COLUMNS = 'external_row_key, raw_payload, raw_hash, imported_at, imported_by_run_id';

// How long one request may wait on the source before suspending. Small stores
// finish well inside it, so they still complete in a single request.
const SOURCE_WAIT_WINDOW_MS = 10 * 60 * 1000;

// What Phase A holds back, after the source is ready, for the download and
// staging writes. The source wait window is cut down to fit around it.
const PHASE_A_FETCH_RESERVE_MS = 15 * 60 * 1000;

// A run that is still waiting on its source this long after it was created
// gives up with a clear error rather than being abandoned by the janitor's
// 6-hour stale-queued sweep.
const MAX_RUN_AGE_MS = 5 * 60 * 60 * 1000;

interface FeedImportPipelineRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string;
  source: string;
  source_config: string | null;
  is_enabled: number;
  is_schedule_enabled: number;
  frequency_hours: number | null;
  anchor_time: string | null;
  timezone: string;
}

/** What Phase A left in the shadow table, and how Phase B makes it live. */
interface StagedImport {
  /** Rows the source produced — what live staging holds once applied. */
  rowsStaged: number;
  mode: IncrementalStagingMode;
  /** Null when the run rewrote staging in full without comparing. */
  diff: StagingDiffResult | null;
  strategy: StagingApplyStrategy | null;
}

/** What earlier requests of this run left behind. */
interface PriorRunStateRow extends RowDataPacket {
  status: string;
  import_status: string;
  metrics: string | ImportRunMetrics | null;
  source_operation_id: string | null;
  age_ms: number | null;
}



// ─── Suspend / resume ────────────────────────────────────────────────────────
//
// A source that is still working on its own side throws SourceNotReady from
// Phase A. The run does not fail and does not hold the request open. Instead:
//
//   1. The run goes back to status 'queued' with import_status still 'running'.
//      Its metrics (and the source's operation ID, in source_operation_id)
//      are persisted.
//   2. The import's row lock is handed to a token derived from the run id
//      (reserveRowLockForResume). The import still reads as running — the
//      dispatcher skips it, "Run now" says it is already running — and only
//      this run's next delivery can take the lock back.
//   3. A follow-up Cloud Task for the same run is scheduled. It arrives as an
//      ordinary /run/import delivery, idempotency lets 'queued' proceed, the
//      claim swaps the reserved token for a fresh one, and Phase A re-attaches
//      to the recorded operation instead of starting another.
//
// A worker that dies while a run is suspended leaves a reservation that lapses
// after the row-lock TTL; the janitor then abandons the run.
//
// ─── Staging ─────────────────────────────────────────────────────────────────
//
// Phase A never touches the live staging table. It fills a shadow table
// (feed_import_staging_<id>_next), and Phase B swaps the two with a single
// RENAME while it holds the collection lock — the same lock every materialize
// holds while it reads staging. A failed or suspended import therefore leaves
// the last good data in place, and no materialize can ever read a staging
// table that is half refilled.
//
// With FEED_INCREMENTAL_STAGING=on (staging-delta.ts), Phase A compares each
// source row with live staging and writes only the rows that are not already
// there. Phase B then does one of three things, still under the collection
// lock: nothing (the source is unchanged — most hourly runs), delete the
// removed rows and append the changed ones in one transaction, or — when most
// of the feed changed — swap the shadow table live as before, after Phase A has
// copied the unchanged rows into it.

export class ImportPipelineService {

  async run(request: ImportRunRequest): Promise<PipelineOutcome> {
    const { importId, runId, workerInstanceId } = request;
    const startedAt = Date.now();

    // ── 2. Idempotency ───────────────────────────────────────────────────────
    const decision = await checkImportRunIdempotency(runId);
    if (decision.action === 'noop') {
      return { httpStatus: 200, runId, status: 'noop', message: `Duplicate delivery (${decision.reason})` };
    }
    if (decision.action === 'missing') {
      // Self-heal: run row should have been created at enqueue time.
      await argosPool.query(
        `INSERT INTO feed_import_run (run_id, import_id, data_collection_id, triggered_by, status, worker_instance_id)
         VALUES (?, ?, ?, 'scheduled', 'queued', ?)`,
        [runId, importId, request.collectionId, workerInstanceId]
      );
    }
    const triggeredBy = (decision.action === 'proceed' ? decision.run.triggered_by : 'scheduled') as ImportTriggeredBy;

    const [importRows] = await argosPool.query<FeedImportPipelineRow[]>(
      `SELECT * FROM feed_import WHERE id = ?`,
      [importId]
    );
    const importRow = importRows[0];
    if (!importRow) {
      await this.markRunTerminal(runId, 'failed', startedAt, 'Import row not found', 'permanent');
      return { httpStatus: 200, runId, status: 'failed', message: 'Import row not found' };
    }
    const collectionId = importRow.data_collection_id;

    const prior = await this.loadPriorRunState(runId);
    const isContinuation = prior?.status === 'queued' && prior.import_status === 'running';

    // ── 3. Atomic per-row lock claim ─────────────────────────────────────────
    const lockToken = uuidv4();
    const claimed = await claimRowLock('feed_import', importId, lockToken, runId);
    if (!claimed) {
      // A second delivery for a run that another delivery just resumed: the
      // run is fine and in progress, so this one steps aside quietly.
      if ((await getRowLockHolder('feed_import', importId)) === runId) {
        return { httpStatus: 200, runId, status: 'noop', message: 'Duplicate delivery (in_flight)' };
      }
      await this.markRunTerminal(runId, 'abandoned', startedAt, 'Row lock held by another run', null);
      return { httpStatus: 200, runId, status: 'abandoned', message: 'Already running' };
    }

    // ── 4 + 5. Run → running, start heartbeat ────────────────────────────────
    // A retryable failure is re-delivered onto the SAME run row (§5.6), so
    // every phase column still holds the previous attempt's outcome. Left
    // behind, a run that succeeds on attempt 2 still renders attempt 1's error
    // in the Runs tab — the read side shows COALESCE(import_error,
    // materialize_error) regardless of status.
    //
    // A continuation is the same attempt picking up where it left off, so it
    // keeps its start times; everything else is reset as before.
    await argosPool.query(
      `UPDATE feed_import_run
          SET status = 'running', worker_instance_id = ?,
              started_at = IF(?, COALESCE(started_at, NOW()), NOW()),
              import_error = NULL,
              import_started_at = IF(?, import_started_at, NULL),
              import_finished_at = NULL,
              materialize_status = 'pending', materialize_error = NULL,
              materialize_started_at = NULL, materialize_finished_at = NULL,
              materialize_wait_ms = NULL, error_category = NULL
        WHERE run_id = ?`,
      [workerInstanceId, isContinuation, isContinuation, runId]
    );
    let stopHeartbeat = startRowLockHeartbeat('feed_import', importId, lockToken, () => {
      log.error('ImportPipeline', `Lost row lock for import ${importId}, run ${runId}`);
    });

    const metrics: ImportRunMetrics = isContinuation
      ? { ...this.parseMetrics(prior?.metrics), source: importRow.source }
      : { source: importRow.source };
    let finalStatus: 'success' | 'failed' = 'success';
    let finalError: string | null = null;
    let errorCategory: ErrorCategory | null = null;
    let notReady: SourceNotReady | null = null;
    let skipped: SourceSkipped | null = null;
    let suspendedOutcome: PipelineOutcome | null = null;
    let staged: StagedImport | null = null;

    try {
      // ── 6. PHASE A — import into shadow staging (raw, no field mapping) ────
      try {
        staged = await this.runImportPhase(importRow, runId, {
          budgetMs: Math.max(
            0,
            Math.min(
              SOURCE_WAIT_WINDOW_MS,
              REQUEST_BUDGET_MS - (Date.now() - startedAt) - PHASE_A_FETCH_RESERVE_MS
            )
          ),
          operationId: prior?.source_operation_id ?? null,
          triggeredBy,
          metrics: { ...metrics },
          onMetric: (patch) => Object.assign(metrics, patch),
          // "Force full" is the operator's way to rebuild staging from scratch.
          forceFull: decision.action === 'proceed' && decision.run.triggered_by === 'manual_force_full',
        });
        metrics.rowsFetched = staged.rowsStaged;
        metrics.rowsStaged = staged.rowsStaged;
        if (staged.mode !== 'off' && staged.diff && staged.strategy) {
          metrics.incrementalStaging = {
            mode: staged.mode,
            strategy: staged.strategy,
            rowsChanged: staged.diff.rowsChanged,
            rowsRemoved: staged.diff.removedIds.length,
            rowsKept: staged.diff.keptIds.length,
          };
        }
        delete metrics.sourceWaitReason;
        await argosPool.query(
          `UPDATE feed_import_run
              SET import_status = 'success', import_finished_at = NOW()
            WHERE run_id = ?`,
          [runId]
        );
      } catch (error) {
        const runAgeMs = Number(prior?.age_ms ?? 0) + (Date.now() - startedAt);
        if (error instanceof SourceSkipped) {
          // No file yet, or (scheduled) nothing new: not a failure, and
          // nothing to stage. Phase B is skipped so the live staging table
          // and the collection keep the last good data.
          skipped = error;
          metrics.skipped = error.reason;
          metrics.rowsFetched = 0;
          metrics.rowsStaged = 0;
          await argosPool.query(
            `UPDATE feed_import_run
                SET import_status = 'success', import_finished_at = NOW()
              WHERE run_id = ?`,
            [runId]
          );
        } else if (error instanceof SourceNotReady && runAgeMs < MAX_RUN_AGE_MS) {
          notReady = error;
        } else {
          const classified = error instanceof SourceNotReady
            ? {
                category: 'permanent' as const,
                message:
                  `Gave up after ${Math.round(runAgeMs / 60_000)} minutes waiting on the source. ` +
                  `Last status: ${error.message}`,
              }
            : classifyError(error);
          finalStatus = 'failed';
          finalError = classified.message;
          errorCategory = classified.category;
          await argosPool.query(
            `UPDATE feed_import_run
                SET import_status = 'failed', import_finished_at = NOW(), import_error = ?
              WHERE run_id = ?`,
            [classified.message.slice(0, 2000), runId]
          );
        }
      }

      // ── 7. PHASE B — promote staging, then materialize ─────────────────────
      if (finalStatus === 'success' && !notReady && !skipped) {
        const collectionLockToken = uuidv4();
        await ensureCollectionLockRow(collectionId);

        const remainingBudget = Math.max(0, REQUEST_BUDGET_MS - (Date.now() - startedAt));
        const waitMs = await waitForCollectionLock(
          collectionId, collectionLockToken, runId, remainingBudget,
          () => {
            argosPool.query(
              `UPDATE feed_import_run SET materialize_status = 'waiting_for_lock' WHERE run_id = ?`,
              [runId]
            ).catch(() => undefined);
          }
        );

        if (waitMs === null) {
          // The shadow table keeps this run's rows; the retry re-attaches to
          // the completed source operation and restages them.
          finalStatus = 'failed';
          finalError = 'Timed out waiting for the collection materialize lock within the request budget.';
          errorCategory = 'retryable';
          await argosPool.query(
            `UPDATE feed_import_run
                SET materialize_status = 'failed', materialize_finished_at = NOW(), materialize_error = ?
              WHERE run_id = ?`,
            [finalError, runId]
          );
        } else {
          await argosPool.query(
            `UPDATE feed_import_run
                SET materialize_status = 'running', materialize_started_at = NOW(), materialize_wait_ms = ?
              WHERE run_id = ?`,
            [waitMs, runId]
          );

          const stopCollectionHeartbeat = startCollectionLockHeartbeat(
            collectionId, collectionLockToken,
            () => log.error('ImportPipeline', `Lost collection lock for collection ${collectionId}, run ${runId}`)
          );

          try {
            // Under the collection lock, so no materialize is mid-read.
            await this.applyStaging(importRow.id, staged!);

            const result = await materializeService.materializeCollection(collectionId, runId);
            metrics.rowsMaterialized = result.rowsUpserted;
            metrics.rowsUnchangedByHash = result.rowsUnchangedByHash;
            metrics.rowsDeletedFromView = result.rowsDeleted;
            metrics.totalUnifiedRows = result.totalUnifiedRows;
            metrics.materializeSkipped = result.skipped;
            metrics.materializeBuckets = result.buckets;
            // Recorded whether the merge ran or was skipped, so an unchanged
            // streak keeps comparing against this value instead of decaying
            // back to a full merge on the next run.
            metrics.collectionFingerprint = result.collectionFingerprint;

            await argosPool.query(
              `UPDATE feed_import_run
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
              `UPDATE feed_import_run
                  SET materialize_status = 'failed', materialize_finished_at = NOW(), materialize_error = ?
                WHERE run_id = ?`,
              [classified.message.slice(0, 2000), runId]
            );
          } finally {
            stopCollectionHeartbeat();
            await releaseCollectionLock(collectionId, collectionLockToken);
          }
        }
      }
    } finally {
      stopHeartbeat();
      stopHeartbeat = () => undefined;

      if (notReady) {
        suspendedOutcome = await this.suspendRun(request, importRow, lockToken, metrics, notReady, startedAt);
      } else {
        await this.finalizeRun(
          request, importRow, lockToken, metrics, finalStatus, finalError, errorCategory, startedAt,
          decision.action === 'proceed' ? decision.run.triggered_by_user_id : null,
          skipped?.message ?? null
        );
      }
    }

    if (suspendedOutcome) return suspendedOutcome;

    // ── 9. HTTP status per §5.5 ───────────────────────────────────────────────
    const httpStatus = finalStatus === 'success' ? 200 : httpStatusFor(errorCategory ?? 'retryable');
    return { httpStatus, runId, status: finalStatus, message: finalError ?? undefined };
  }

  // ─── Finalize (terminal outcome) ───────────────────────────────────────────

  private async finalizeRun(
    request: ImportRunRequest,
    importRow: FeedImportPipelineRow,
    lockToken: string,
    metrics: ImportRunMetrics,
    finalStatus: 'success' | 'failed',
    finalError: string | null,
    errorCategory: ErrorCategory | null,
    startedAt: number,
    triggeredByUserId: number | null,
    skippedMessage: string | null = null
  ): Promise<void> {
    const { runId } = request;
    const importId = importRow.id;
    delete metrics.sourceWaitReason;

    try {
      // From the run's own start, which a continuation carries over — not
      // just this request's share of it.
      const durationMs = await this.runDurationMs(runId, startedAt);

      if (importRow.is_schedule_enabled === 1 && importRow.frequency_hours && importRow.anchor_time) {
        const nextRunAt = computeNextRunAt(
          importRow.frequency_hours, importRow.anchor_time, importRow.timezone
        );
        await argosPool.query(
          `UPDATE feed_import SET next_run_at = ? WHERE id = ?`,
          [nextRunAt, importId]
        );
      }

      await argosPool.query(
        `UPDATE feed_import
            SET last_run_status = ?, last_run_at = NOW(),
                last_run_duration_ms = ?, last_run_error = ?
          WHERE id = ?`,
        skippedMessage
          ? ['skipped', durationMs, skippedMessage.slice(0, 2000), importId]
          : [finalStatus, durationMs, finalError ? finalError.slice(0, 2000) : null, importId]
      );

      await releaseRowLock('feed_import', importId, lockToken);

      await argosPool.query(
        `UPDATE feed_import_run
            SET status = ?, finished_at = NOW(), total_duration_ms = ?,
                metrics = ?, error_category = ?
          WHERE run_id = ?`,
        [finalStatus, durationMs, JSON.stringify(metrics), errorCategory, runId]
      );

      await feedActivityService.logActivity(
        importRow.data_collection_id,
        finalStatus === 'success' ? 'import_pipeline_completed' : 'import_pipeline_failed',
        skippedMessage
          ? `Import "${importRow.name}" (${importRow.source}) skipped: ${skippedMessage}`
          : finalStatus === 'success'
          ? `Import "${importRow.name}" (${importRow.source}) · ${(metrics.rowsStaged ?? 0).toLocaleString()} rows staged · view: ${(metrics.rowsMaterialized ?? 0).toLocaleString()} changed, ${(metrics.rowsUnchangedByHash ?? 0).toLocaleString()} unchanged${(metrics.rowsDeletedFromView ?? 0) > 0 ? `, ${metrics.rowsDeletedFromView!.toLocaleString()} removed` : ''} · ${Math.round(durationMs / 1000)}s`
          : `Import "${importRow.name}" (${importRow.source}) failed: ${finalError}`,
        {
          itemCount: metrics.rowsStaged ?? 0,
          status: finalStatus === 'success' ? 'completed' : 'failed',
          userId: triggeredByUserId ?? undefined,
        }
      );
    } catch (finalizeError) {
      log.error('ImportPipeline', `Finalize failed for run ${runId}:`, finalizeError);
    }
  }

  // ─── Suspend (source still working) ────────────────────────────────────────

  private async suspendRun(
    request: ImportRunRequest,
    importRow: FeedImportPipelineRow,
    lockToken: string,
    metrics: ImportRunMetrics,
    notReady: SourceNotReady,
    startedAt: number
  ): Promise<PipelineOutcome> {
    const { runId } = request;
    metrics.sourceWaitReason = notReady.message;
    metrics.sourceContinuations = (Number(metrics.sourceContinuations) || 0) + 1;

    await argosPool.query(
      `UPDATE feed_import_run SET status = 'queued', metrics = ? WHERE run_id = ?`,
      [JSON.stringify(metrics), runId]
    );

    const reserved = await reserveRowLockForResume('feed_import', importRow.id, lockToken, runId);
    if (!reserved) {
      // The heartbeat lapsed and another run took the import. It owns the
      // import now; this run's source operation is left for it to reclaim.
      await this.markRunTerminal(
        runId, 'abandoned', startedAt,
        'Lost the import lock while waiting on the source; another run took over the import.', null
      );
      return { httpStatus: 200, runId, status: 'abandoned', message: 'Lost the import lock while suspended' };
    }

    try {
      await this.scheduleContinuation(request, notReady.resumeAfterMs);
    } catch (error) {
      // The run stays queued with its lock reserved. Failing this delivery
      // makes Cloud Tasks redeliver it, and the redelivery resumes exactly as
      // the lost continuation would have.
      log.error('ImportPipeline', `Could not schedule the next check for run ${runId}:`, error);
      return { httpStatus: 500, runId, status: 'waiting', message: 'Could not schedule the next check' };
    }

    log.info('ImportPipeline', `[import ${importRow.id}] Run ${runId} waiting on source ` +
      `(check #${metrics.sourceContinuations} in ${Math.round(notReady.resumeAfterMs / 1000)}s): ${notReady.message}`);
    return { httpStatus: 200, runId, status: 'waiting', message: notReady.message };
  }

  private async scheduleContinuation(request: ImportRunRequest, delayMs: number): Promise<void> {
    // On the worker the check is a delayed Cloud Task. Anywhere else (local
    // dev, where manual triggers already run in-process) it is a timer in this
    // process, through the same pipeline code.
    if (process.env.FEED_RUNTIME === 'worker') {
      await enqueueImportContinuation({
        importId: request.importId,
        collectionId: request.collectionId,
        runId: request.runId,
        delayMs,
      });
      return;
    }
    setTimeout(() => {
      this.run({ ...request, workerInstanceId: `local-continuation:${process.pid}` })
        .catch(error => log.error('ImportPipeline', `Local continuation of run ${request.runId} failed:`, error));
    }, delayMs);
  }

  // ─── Phase A implementation ────────────────────────────────────────────────

  private async runImportPhase(
    importRow: FeedImportPipelineRow,
    runId: string,
    options: {
      budgetMs: number;
      operationId: string | null;
      triggeredBy: ImportTriggeredBy;
      metrics: ImportRunMetrics;
      onMetric: (patch: Record<string, unknown>) => void;
      forceFull: boolean;
    }
  ): Promise<StagedImport> {
    const mode = options.forceFull
      ? 'off'
      : resolveIncrementalStagingMode(process.env.FEED_INCREMENTAL_STAGING);

    await argosPool.query(
      `UPDATE feed_import_run
          SET import_status = 'running', import_started_at = COALESCE(import_started_at, NOW())
        WHERE run_id = ?`,
      [runId]
    );

    let sourceConfig: any = {};
    if (importRow.source_config) {
      sourceConfig = typeof importRow.source_config === 'string'
        ? JSON.parse(importRow.source_config)
        : importRow.source_config;
    }

    const lastImportedGeneration = isHostedSftpConfig(sourceConfig)
      ? await this.loadLastImportedGeneration(importRow.id, runId)
      : undefined;

    const adapter = getSourceAdapter(importRow.source);
    const liveTable = this.stagingTableName(importRow.id);
    const shadowTable = this.shadowStagingTableName(importRow.id);
    await this.ensureStagingTable(liveTable);
    await argosPool.query(`CREATE TABLE IF NOT EXISTS \`${shadowTable}\` LIKE \`${liveTable}\``);
    await argosPool.query(`TRUNCATE TABLE \`${shadowTable}\``);

    let rowsStaged = 0;
    let batch: Array<{ key: string; payload: RawSourceRow['payload']; hash: string }> = [];

    const flush = async () => {
      if (batch.length === 0) return;
      const placeholders = batch.map(() => '(?, ?, ?, NOW(), ?)').join(', ');
      const params = batch.flatMap(row => [row.key, JSON.stringify(row.payload), row.hash, runId]);
      await argosPool.query(
        `INSERT INTO \`${shadowTable}\`
           (external_row_key, raw_payload, raw_hash, imported_at, imported_by_run_id)
         VALUES ${placeholders}`,
        params
      );
      batch = [];
    };

    // Loaded on the first row rather than up front: a source that suspends
    // (SourceNotReady, thrown before any row) would otherwise re-read it on
    // every check.
    let diff: StagingDiff | null = null;
    const getDiff = async (): Promise<StagingDiff> => {
      if (!diff) {
        diff = new StagingDiff([]);
        await this.loadLiveStaging(liveTable, diff);
      }
      return diff;
    };

    const fetched = adapter.fetch({
      importId: importRow.id,
      runId,
      config: sourceConfig,
      onProgress: (message) => log.info('ImportPipeline', `[import ${importRow.id}] ${message}`),
      budgetMs: options.budgetMs,
      triggeredBy: options.triggeredBy,
      lastImportedGeneration,
      onMetric: options.onMetric,
      metrics: options.metrics,
      sourceOperation: {
        id: options.operationId,
        save: (operationId) => this.saveSourceOperationId(runId, operationId),
      },
    });

    // Row split runs here, before staging, so the data view, joins,
    // transformers and exports all see ordinary rows (§ row-split.ts).
    const rowSplit = supportsRowSplit(importRow.source) ? resolveRowSplitConfig(sourceConfig) : null;
    const stream = rowSplit ? applyRowSplit(fetched, rowSplit) : fetched;

    for await (const row of stream) {
      rowsStaged++;
      const key = row.externalRowKey.slice(0, 255);
      const hash = computeMappedHash(row.payload);
      const changed = mode === 'off' ? true : (await getDiff()).observe(key, hash);
      // 'shadow' still writes every row; only 'on' acts on the comparison.
      if (mode !== 'on' || changed) batch.push({ key, payload: row.payload, hash });
      if (batch.length >= STAGING_WRITE_BATCH) await flush();
    }
    await flush();

    if (mode === 'off') return { rowsStaged, mode, diff: null, strategy: null };

    // A source that produced no rows still has to be compared: every live row
    // is then a removal.
    const result = (await getDiff()).finish();
    const strategy = chooseApplyStrategy(result);

    if (mode === 'on' && strategy === 'swap') {
      // Most of the feed changed: complete the shadow table with the rows that
      // did not, so Phase B can swap it live exactly as a full rewrite would.
      await this.copyStagingRows(liveTable, shadowTable, result.keptIds);
    }

    return { rowsStaged, mode, diff: result, strategy };
  }

  /**
   * Makes this run's shadow table the live staging table. One RENAME swaps
   * both names atomically; the previous contents end up in the shadow table
   * and are truncated straight away so they do not sit on disk until the next
   * run. item_count moves with the swap, so the torn-staging guard in
   * materialize always compares against what is actually live.
   *
   * Callers must hold the collection lock.
   */
  private async promoteStaging(importId: number, rowsStaged: number): Promise<void> {
    const liveTable = this.stagingTableName(importId);
    const shadowTable = this.shadowStagingTableName(importId);
    const rotateTable = `${liveTable}_rotate`;

    await argosPool.query(
      `RENAME TABLE \`${liveTable}\` TO \`${rotateTable}\`,
                    \`${shadowTable}\` TO \`${liveTable}\`,
                    \`${rotateTable}\` TO \`${shadowTable}\``
    );
    await argosPool.query(`TRUNCATE TABLE \`${shadowTable}\``);
    await argosPool.query(
      `UPDATE feed_import SET item_count = ? WHERE id = ?`,
      [rowsStaged, importId]
    );
  }

  /** Phase B: make Phase A's result live. Callers must hold the collection lock. */
  private async applyStaging(importId: number, staged: StagedImport): Promise<void> {
    if (staged.mode !== 'on' || staged.strategy === 'swap') {
      // A full shadow table: everything Phase A wrote, plus (when 'on') the
      // unchanged rows it copied in.
      await this.promoteStaging(importId, staged.rowsStaged);
    } else if (staged.strategy === 'append') {
      await this.appendStagingDelta(importId, staged.rowsStaged, staged.diff!.removedIds);
    }
    // 'unchanged': live staging already matches the source.
  }

  /**
   * Applies a small delta to live staging in one transaction: the rows no
   * source row matched go, the changed rows in the shadow table come in. A
   * failure rolls back to the previous staging, and a retry compares against
   * whatever is live, so it converges either way.
   *
   * Callers must hold the collection lock.
   */
  private async appendStagingDelta(importId: number, rowsStaged: number, removedIds: number[]): Promise<void> {
    const liveTable = this.stagingTableName(importId);
    const shadowTable = this.shadowStagingTableName(importId);

    const connection = await argosPool.getConnection();
    try {
      await connection.beginTransaction();
      for (let i = 0; i < removedIds.length; i += STAGING_ID_BATCH) {
        await connection.query(
          `DELETE FROM \`${liveTable}\` WHERE staging_id IN (?)`,
          [removedIds.slice(i, i + STAGING_ID_BATCH)]
        );
      }
      await connection.query(
        `INSERT INTO \`${liveTable}\` (${STAGING_COLUMNS})
         SELECT ${STAGING_COLUMNS} FROM \`${shadowTable}\` ORDER BY staging_id`
      );
      await connection.query(
        `UPDATE feed_import SET item_count = ? WHERE id = ?`,
        [rowsStaged, importId]
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await argosPool.query(`TRUNCATE TABLE \`${shadowTable}\``);
  }

  /**
   * Copies the given live rows into another staging table. Needs no lock: only
   * this import's runs write its live staging, and the row lock serialises them.
   */
  private async copyStagingRows(fromTable: string, toTable: string, stagingIds: number[]): Promise<void> {
    const ids = [...stagingIds].sort((a, b) => a - b);
    for (let i = 0; i < ids.length; i += STAGING_ID_BATCH) {
      await argosPool.query(
        `INSERT INTO \`${toTable}\` (${STAGING_COLUMNS})
         SELECT ${STAGING_COLUMNS} FROM \`${fromTable}\`
          WHERE staging_id IN (?) ORDER BY staging_id`,
        [ids.slice(i, i + STAGING_ID_BATCH)]
      );
    }
  }

  /**
   * Feeds every live row's key and hash — never its payload — to the diff.
   * Selecting only these columns lets MySQL answer from the
   * (external_row_key, raw_hash) index instead of reading the rows.
   */
  private async loadLiveStaging(liveTable: string, diff: StagingDiff): Promise<void> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT staging_id, external_row_key, raw_hash FROM \`${liveTable}\``
    );
    for (const r of rows) {
      diff.addLive({ stagingId: Number(r.staging_id), key: r.external_row_key, hash: r.raw_hash });
    }
  }

  /** The hosted file generation the last real (not skipped) successful run read. */
  private async loadLastImportedGeneration(importId: number, runId: string): Promise<string | null> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT JSON_UNQUOTE(JSON_EXTRACT(metrics, '$.hostedGeneration')) AS g
         FROM feed_import_run
        WHERE import_id = ? AND status = 'success' AND run_id <> ?
          AND JSON_EXTRACT(metrics, '$.hostedGeneration') IS NOT NULL
          AND JSON_EXTRACT(metrics, '$.skipped') IS NULL
        ORDER BY finished_at DESC LIMIT 1`,
      [importId, runId]
    );
    return rows[0]?.g ?? null;
  }

  private async saveSourceOperationId(runId: string, operationId: string | null): Promise<void> {
    await argosPool.query(
      `UPDATE feed_import_run SET source_operation_id = ? WHERE run_id = ?`,
      [operationId, runId]
    );
  }

  private async loadPriorRunState(runId: string): Promise<PriorRunStateRow | null> {
    const [rows] = await argosPool.query<PriorRunStateRow[]>(
      `SELECT status, import_status, metrics, source_operation_id,
              TIMESTAMPDIFF(MICROSECOND, created_at, NOW()) DIV 1000 AS age_ms
         FROM feed_import_run WHERE run_id = ?`,
      [runId]
    );
    return rows[0] ?? null;
  }

  private parseMetrics(raw: string | ImportRunMetrics | null | undefined): ImportRunMetrics {
    if (!raw) return {};
    if (typeof raw === 'object') return { ...raw };
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private async runDurationMs(runId: string, requestStartedAt: number): Promise<number> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT TIMESTAMPDIFF(MICROSECOND, started_at, NOW()) DIV 1000 AS ms
         FROM feed_import_run WHERE run_id = ?`,
      [runId]
    );
    const ms = Number(rows[0]?.ms);
    return Number.isFinite(ms) && ms >= 0 ? ms : Date.now() - requestStartedAt;
  }

  // ─── Staging table lifecycle (self-healing; imports.service also creates
  //     on row INSERT and drops on row DELETE) ────────────────────────────────

  stagingTableName(importId: number): string {
    if (!Number.isInteger(importId)) throw new Error(`Invalid import id: ${importId}`);
    return `feed_import_staging_${importId}`;
  }

  /** Where Phase A writes; promoted to the live name by promoteStaging(). */
  shadowStagingTableName(importId: number): string {
    return `${this.stagingTableName(importId)}_next`;
  }

  async ensureStagingTable(stagingTable: string): Promise<void> {
    await argosPool.query(
      `CREATE TABLE IF NOT EXISTS \`${stagingTable}\` (
         staging_id         BIGINT       NOT NULL AUTO_INCREMENT,
         external_row_key   VARCHAR(255) NOT NULL,
         raw_payload        JSON         NOT NULL,
         raw_hash           CHAR(64)     NULL,
         imported_at        DATETIME     NOT NULL,
         imported_by_run_id VARCHAR(36)  NOT NULL,
         PRIMARY KEY (staging_id),
         KEY idx_staging_external_key (external_row_key, raw_hash)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );
  }

  private async markRunTerminal(
    runId: string,
    status: 'failed' | 'abandoned',
    startedAt: number,
    error: string | null,
    errorCategory: ErrorCategory | null
  ): Promise<void> {
    // import_status too: a run abandoned while suspended still reads 'running'
    // there, and would otherwise spin in the Runs tab forever.
    await argosPool.query(
      `UPDATE feed_import_run
          SET status = ?, finished_at = NOW(), total_duration_ms = ?,
              import_status = IF(import_status = 'running', 'failed', import_status),
              import_error = COALESCE(import_error, ?), error_category = ?
        WHERE run_id = ?`,
      [status, Date.now() - startedAt, error, errorCategory, runId]
    );
  }
}

export const importPipelineService = new ImportPipelineService();
