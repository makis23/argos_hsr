// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/export-pipeline.service.ts

import { v4 as uuidv4 } from 'uuid';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';

import { writeTestRunPreview, TEST_RUN_PREVIEW_MAX_ROWS } from '../test-run/test-run-preview-writer';
import { computeNextRunAt } from './schedule-math';
import { feedActivityService } from '../activity.service';
import { feedExportsService, parseDestinationConfig } from '../exports.service';
import type { JsonColumn, DestinationConfig, TransformedRow, DestinationPushResult, ErrorCategory, ExportRunRequest, ExportPipelineOutcome, FeedDownloadFormat } from '@argos/types';
import { getDestinationAdapter } from '../destinations/destination-adapter';
import { loadTransformerReferenceIssues } from '../transformers/reference-audit-loader';
import {
  buildExportRenderContext,
  newExportRenderStats,
  streamRenderedExportRows,
  exportHasMapping,
  exportDelimitedHeaders,
  ExportRenderContext,
} from './export-render';
import { writeTestRunFeedFile } from '../test-run/test-run-feed-file';
import { FEED_DOWNLOAD_FORMATS } from './feed-file-writer';
import { computeMappedHash } from './materialize.service';
import { classifyError, httpStatusFor } from '../../../../services/feed-data-tool-worker/lib/error-classifier';
import {
  claimRowLock,
  releaseRowLock,
  startRowLockHeartbeat,
  getCollectionMaterializeMeta,
} from '../../../../services/feed-data-tool-worker/lib/lock';
import { checkExportRunIdempotency } from '../../../../services/feed-data-tool-worker/lib/idempotency';
import { runFinalizeStep } from './finalize-step';
import { log } from '../../../../utils/log';

// Adapter registration now lives in ./export-render, which every entry point
// that resolves an adapter goes through.

const PUSHED_STATE_WRITE_BATCH = 500;

/**
 * Identifies what `feed_export_pushed_state.pushed_hash` is a hash OF.
 *
 * 'v1' hashed the unified row, so the attribute mapping, productDetails and
 * destination_config — all applied later, at push time — were invisible to
 * change detection: a mapping change dirtied nothing and pushed nothing.
 * 'v2-rendered' hashes the destination wire payload instead.
 *
 * A row whose stored algo differs from this constant is treated as dirty, so
 * the basis change reconciles itself with one explicit re-push per export
 * rather than a silent mass upsert. Bump this on any future change of basis.
 */
const PUSHED_HASH_ALGO = 'v2-rendered';

interface FeedExportPipelineRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string;
  destination: string;
  /** `json` column — mysql2 decodes it. See JsonColumn / parseDestinationConfig. */
  destination_config: JsonColumn<DestinationConfig>;
  is_enabled: number;
  is_schedule_enabled: number;
  frequency_hours: number | null;
  anchor_time: string | null;
  timezone: string;
  last_processed_content_version: number | null;
  last_processed_config_hash: string | null;
}

/**
 * Everything other than the view's rows that decides what this export sends:
 * its config, mapping, transformers and filter, the day the date operators
 * compare against, the pushed-hash basis, and the worker revision (a deploy can
 * change how rows render). Paired with the collection's content_version, an
 * unchanged value means a run would send exactly what the last clean one did.
 *
 * The day is what guarantees every export still does a full run at least once
 * per UTC day, whatever else stays the same.
 */
function exportConfigHash(destination: string, ctx: ExportRenderContext): string {
  return computeMappedHash({
    destination,
    destinationConfig: ctx.destinationConfig,
    attributeMapping: ctx.attributeMapping,
    productDetails: ctx.productDetails,
    transformers: ctx.scopedTransformers,
    exportFilter: ctx.exportFilter,
    evalContext: ctx.evalContext,
    pushedHashAlgo: PUSHED_HASH_ALGO,
    workerRevision: process.env.K_REVISION ?? null,
  });
}

type RowMark = 'upsert' | 'skip' | 'delete';

export class ExportPipelineService {

  async run(request: ExportRunRequest): Promise<ExportPipelineOutcome> {
    const { exportId, runId, workerInstanceId } = request;
    const startedAt = Date.now();

    // ── 2. Idempotency ───────────────────────────────────────────────────────
    const decision = await checkExportRunIdempotency(runId);
    if (decision.action === 'noop') {
      return { httpStatus: 200, runId, status: 'noop', message: `Duplicate delivery (${decision.reason})` };
    }
    if (decision.action === 'missing') {
      await argosPool.query(
        `INSERT INTO feed_export_run (run_id, export_id, data_collection_id, triggered_by, status, worker_instance_id)
         VALUES (?, ?, ?, 'scheduled', 'queued', ?)`,
        [runId, exportId, request.collectionId, workerInstanceId]
      );
    }
    const triggeredBy = decision.action === 'proceed' ? decision.run.triggered_by : 'scheduled';
    const triggeredByUserId = decision.action === 'proceed' ? decision.run.triggered_by_user_id : null;

    const [preLockRows] = await argosPool.query<FeedExportPipelineRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [exportId]
    );
    if (!preLockRows[0]) {
      await this.markRunTerminal(runId, 'failed', startedAt, 'Export row not found', 'permanent');
      return { httpStatus: 200, runId, status: 'failed', message: 'Export row not found' };
    }

    // ── 3. Atomic per-row lock claim ─────────────────────────────────────────
    const lockToken = uuidv4();
    const claimed = await claimRowLock('feed_export', exportId, lockToken, runId);
    if (!claimed) {
      await this.markRunTerminal(runId, 'abandoned', startedAt, 'Row lock held by another run', null);
      return { httpStatus: 200, runId, status: 'abandoned', message: 'Already running' };
    }

    // Re-read under the lock. An edit that re-targets a GMC export clears its
    // pushed state only while no run holds the lock (exports.service
    // updateExport), so the config this run pushes with must be read after the
    // claim; one read before it could still carry the old target.
    const [exportRows] = await argosPool.query<FeedExportPipelineRow[]>(
      `SELECT * FROM feed_export WHERE id = ?`,
      [exportId]
    );
    const exportRow = exportRows[0] ?? preLockRows[0];
    const collectionId = exportRow.data_collection_id;

    let stopHeartbeat: (() => void) | null = null;
    let finalStatus: 'success' | 'failed' | 'skipped_no_data' | 'skipped_unchanged' = 'success';
    let finalError: string | null = null;
    let errorCategory: ErrorCategory | null = null;
    const metrics: Record<string, any> = { destination: exportRow.destination };

    // Hoisted so the finalize block still reports a partial count when the
    // render stream throws part-way through.
    const renderStats = newExportRenderStats();
    let rowsUnchanged = 0;
    let rowsUpsertedOut: number | null = null;
    let rowsDeletedOut: number | null = null;
    let pushMode: 'delta' | 'full' = 'delta';

    try {
      // ── 4. Data-existence check ────────────────────────────────────────────
      const materializeMeta = await getCollectionMaterializeMeta(collectionId);
      if (!materializeMeta.lastMaterializedAt) {
        finalStatus = 'skipped_no_data';
        return { httpStatus: 200, runId, status: 'skipped_no_data' };
      }

      // ── 5 + 6 + 7. push_mode, run → running, heartbeat ────────────────────
      // A test run honours the push_mode already stamped on its run row: the
      // "full content" variant seeds 'full' at insert so the preview contains
      // the whole feed rather than an empty delta. Everything else derives it
      // from the trigger as before. Read with an export-only query because
      // feed_import_run has no push_mode column to share.
      pushMode = triggeredBy === 'manual_force_full' || getDestinationAdapter(exportRow.destination).alwaysFullPush
        ? 'full'
        : 'delta';
      // The format a "Download feed" asked for rides on the run row's metrics,
      // seeded at enqueue like push_mode (manual-trigger.service).
      let feedDownloadFormat: FeedDownloadFormat | null = null;
      if (triggeredBy === 'manual_test') {
        const [seeded] = await argosPool.query<RowDataPacket[]>(
          `SELECT push_mode, metrics->>'$.requestedFeedFormat' AS requested_feed_format
             FROM feed_export_run WHERE run_id = ?`,
          [runId]
        );
        if (seeded[0]?.push_mode === 'full') pushMode = 'full';
        const requested = seeded[0]?.requested_feed_format;
        if (FEED_DOWNLOAD_FORMATS.includes(requested)) feedDownloadFormat = requested;
      }

      // The destination config and attribute mapping are resolved HERE, before
      // the delta, not after it. Rendering each row into its wire payload up
      // front is what lets change detection see a mapping or destination-config
      // change at all: it used to hash the unified row and build the payload
      // later, so re-pointing an attribute dirtied nothing and pushed nothing.
      const destinationConfig = parseDestinationConfig(exportRow.destination_config);

      const renderCtx = await buildExportRenderContext({
        collectionId,
        exportId,
        destination: exportRow.destination,
        destinationConfig,
      });

      // ── 7b. Change gate ───────────────────────────────────────────────────
      // A scheduled run whose view and config are both what the last clean run
      // pushed has nothing to send, so it ends here without reading the view.
      // File destinations are left out: they re-upload the whole file every
      // run by design.
      const configHash = renderCtx.adapter.alwaysFullPush
        ? null
        : exportConfigHash(exportRow.destination, renderCtx);
      if (
        triggeredBy === 'scheduled' &&
        configHash !== null &&
        materializeMeta.contentVersion !== null &&
        exportRow.last_processed_config_hash === configHash &&
        exportRow.last_processed_content_version !== null &&
        Number(exportRow.last_processed_content_version) === materializeMeta.contentVersion
      ) {
        finalStatus = 'skipped_unchanged';
        metrics.contentVersion = materializeMeta.contentVersion;
        return { httpStatus: 200, runId, status: 'skipped_unchanged' };
      }
      // This run does the work. Until it proves clean, no later run may skip on
      // the strength of an earlier one: a failure part-way through could have
      // left the destination short of what the earlier run recorded.
      if (triggeredBy !== 'manual_test' && exportRow.last_processed_config_hash !== null) {
        await argosPool.query(
          `UPDATE feed_export
              SET last_processed_content_version = NULL, last_processed_config_hash = NULL
            WHERE id = ?`,
          [exportId]
        );
      }

      await argosPool.query(
        `UPDATE feed_export_run
            SET status = 'running', started_at = NOW(), push_mode = ?,
                source_materialize_run_id = ?, worker_instance_id = ?
          WHERE run_id = ?`,
        [pushMode, materializeMeta.lastMaterializeRunId, workerInstanceId, runId]
      );
      stopHeartbeat = startRowLockHeartbeat('feed_export', exportId, lockToken, () => {
        log.error('ExportPipeline', `Lost row lock for export ${exportId}, run ${runId}`);
      });

      // ── 8. PHASE A — read + transform + render ────────────────────────────
      metrics.transformersLoaded = renderCtx.scopedTransformers.length;

      // Two internal fields mapped to one destination attribute: the render
      // step keeps only the last non-empty one, so the other never ships. Not
      // fatal — last-wins is the shipped behaviour — but recorded on the run so
      // dead mapping config is visible in run history, not just to whoever
      // happens to open the Attribute Mapping tab.
      const duplicateGmcFields = feedExportsService.findDuplicateGmcFields(renderCtx.attributeMapping);
      if (duplicateGmcFields.length > 0) {
        metrics.duplicateGmcFields = duplicateGmcFields;
        log.warn('ExportPipeline', `[export ${exportId}] ${duplicateGmcFields.length} destination ` +
          `attribute(s) mapped more than once — only one internal field per attribute is sent: ` +
          duplicateGmcFields
            .map(d => `${d.gmcField} ← ${d.internalFields.join(', ')}`)
            .join('; '));
      }

      // A rule reading a field that cannot resolve produces a blank column and
      // nothing else — and a `replace` whose source is missing writes undefined
      // over its own target, wiping whatever an earlier rule put there. Advisory
      // only: the run proceeds exactly as before, but the run log names the
      // rules instead of leaving a blank feed to be explained later.
      try {
        const referenceIssues = await loadTransformerReferenceIssues(collectionId);
        if (referenceIssues.length > 0) {
          log.warn('ExportPipeline', `[export ${exportId}] ${referenceIssues.length} transformer ` +
            `field reference(s) cannot resolve — affected rules produce blanks: ` +
            referenceIssues
              .map(i => `#${i.transformerId} ${i.field} (${i.kind})`)
              .join('; '));
        }
      } catch (e) {
        // Diagnostics must never take an export down.
        log.warn('ExportPipeline', `[export ${exportId}] reference audit skipped: ` +
          (e instanceof Error ? e.message : 'unknown error'));
      }

      // The destination adapter used to raise this itself, at push time. Now
      // that rendering runs first, an unmapped export renders nothing sendable,
      // push is never reached, and the run would otherwise report a silent
      // success having done nothing at all.
      if (!exportHasMapping(renderCtx)) {
        finalStatus = 'failed';
        finalError = renderCtx.adapter.isMapped
          ? "No columns configured. Set up the export's Field Mapping before running."
          : "No attribute mapping configured. Map fields in the export's Attribute Mapping tab before running.";
        errorCategory = 'permanent';
        return { httpStatus: httpStatusFor('permanent'), runId, status: 'failed', message: finalError };
      }

      const transformed = new Map<string, { hash: string; payload: Record<string, any>; renderedPayload: Record<string, any> }>();
      // Rows the destination cannot render (no offerId, nothing mapped). They
      // are neither pushed nor treated as removed — dropping them into the
      // delete set would silently reap products over a config mistake.
      const unsendable: Array<{ unifiedRowKey: string; reason: string }> = [];

      for await (const row of streamRenderedExportRows(renderCtx, renderStats)) {
        if (!row.rendered.payload || !row.hash) {
          unsendable.push({
            unifiedRowKey: row.unifiedRowKey,
            reason: row.rendered.skipReason ?? 'not_renderable',
          });
          continue;
        }
        transformed.set(row.unifiedRowKey, {
          payload: row.unifiedPayload,
          renderedPayload: row.rendered.payload,
          hash: row.hash,
        });
      }

      metrics.rowsExcludedByTransformers = renderStats.rowsExcludedByTransformers;
      metrics.rowsExcludedByFilter = renderStats.rowsExcludedByFilter;
      metrics.rowsGeneratedByExpansion = renderStats.rowsGeneratedByExpansion;
      metrics.rowsUnsendable = unsendable.length;
      if (unsendable.length > 0) {
        metrics.unsendableRows = unsendable.slice(0, 50);
        log.warn('ExportPipeline', `[export ${exportId}] ${unsendable.length} row(s) could not be ` +
          `rendered for ${exportRow.destination} and were neither pushed nor deleted`);
      }
      metrics.transformersApplied = [...renderStats.transformerMatchCounts.values()].filter(c => c > 0).length;
      metrics.transformerMatchCounts = renderCtx.scopedTransformers.map(t => ({
        id: t.id,
        name: t.name ?? null,
        rowsMatched: renderStats.transformerMatchCounts.get(t.id) ?? 0,
      }));



      // ── 9. PHASE B — delta computation ────────────────────────────────────
      // Loaded in full mode too: delete-reconciliation and Phase D need it.
      const pushedState = new Map<string, { hash: string; algo: string }>();
      const [stateRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT unified_row_key, pushed_hash, hash_algo FROM feed_export_pushed_state WHERE export_id = ?`,
        [exportId]
      );
      for (const r of stateRows) {
        pushedState.set(r.unified_row_key, { hash: r.pushed_hash, algo: r.hash_algo ?? 'v1' });
      }

      const upserts: TransformedRow[] = [];
      const deletes: Array<{ unifiedRowKey: string }> = [];
      const plannedUpsertHashes = new Map<string, string>();
      let rowsDirtyByHashBasis = 0;

      for (const [key, entry] of transformed) {
        const prev = pushedState.get(key);
        // A baseline recorded under an older hash basis says nothing about the
        // current payload, so treat it as dirty rather than trusting it.
        const staleBasis = !!prev && prev.algo !== PUSHED_HASH_ALGO;
        if (staleBasis) rowsDirtyByHashBasis++;

        const mark: RowMark = pushMode === 'full'
          ? 'upsert'
          : (!prev || staleBasis || prev.hash !== entry.hash) ? 'upsert' : 'skip';

        if (mark === 'upsert') {
          upserts.push({
            unifiedRowKey: key,
            payload: entry.payload,
            renderedPayload: entry.renderedPayload,
          });
          plannedUpsertHashes.set(key, entry.hash);
        } else {
          rowsUnchanged++;
        }
      }
      // Unsendable rows are absent from `transformed` but must not be reaped.
      const unsendableKeys = new Set(unsendable.map(u => u.unifiedRowKey));
      for (const key of pushedState.keys()) {
        if (!transformed.has(key) && !unsendableKeys.has(key)) deletes.push({ unifiedRowKey: key });
      }
      metrics.rowsDirtyByHashBasis = rowsDirtyByHashBasis;

      // ── 10. PHASE C — push (or test-run preview) ──────────────────────────
      if (triggeredBy === 'manual_test') {
        const plannedUpserts = upserts.length;
        let truncated = false;
        // The full variant is what "Download feed" runs: write every row as the
        // destination's file, uncapped, for the feed-file endpoint to hand out.
        // It writes no JSON preview — serializing a large feed's rows into one
        // string exceeds V8's limit ("Invalid string length"), and the feed file
        // already holds every row.
        if (pushMode === 'full') {
          metrics.testRunFeedFile = await writeTestRunFeedFile({
            runId,
            destination: exportRow.destination,
            destinationConfig: renderCtx.destinationConfig,
            headers: exportDelimitedHeaders(renderCtx),
            payloads: (function* () {
              for (const u of upserts) {
                if (u.renderedPayload) yield u.renderedPayload;
              }
            })(),
            format: feedDownloadFormat,
          });
        } else {
          const previewUpserts = upserts.slice(0, TEST_RUN_PREVIEW_MAX_ROWS);
          truncated = previewUpserts.length < plannedUpserts;
          if (truncated) {
            log.warn('ExportPipeline', `[export ${exportId}] Test-run preview capped at ` +
              `${TEST_RUN_PREVIEW_MAX_ROWS} of ${plannedUpserts} planned upserts`);
          }

          const previewPath = await writeTestRunPreview({
            runId,
            exportId,
            dataCollectionId: collectionId,
            pushMode,
            generatedAt: new Date().toISOString(),
            counts: { upserts: previewUpserts.length, deletes: deletes.length, unchanged: rowsUnchanged },
            plannedUpserts,
            truncated,
            upserts: previewUpserts,
            deletes,
            unsendable: unsendable.slice(0, TEST_RUN_PREVIEW_MAX_ROWS),
          });
          await argosPool.query(
            `UPDATE feed_export_run SET test_run_preview_gcs_path = ? WHERE run_id = ?`,
            [previewPath, runId]
          );
        }
        rowsUpsertedOut = 0;
        rowsDeletedOut = 0;
        metrics.testRunPlannedUpserts = plannedUpserts;
        metrics.testRunPlannedDeletes = deletes.length;
        metrics.testRunPreviewTruncated = truncated;
        return { httpStatus: 200, runId, status: 'success', message: 'Test run preview written' };
      }

      let pushResult: DestinationPushResult = {
        upserted: 0, deleted: 0, perRowErrors: [],
        confirmedKeys: [], confirmedDeleteKeys: [], skipped: [],
        externalResponseSummary: null,
      };

      // File destinations re-upload every run — an emptied feed must still
      // replace the partner's file with a header-only one.
      if (
        upserts.length > 0 || deletes.length > 0 || renderCtx.adapter.alwaysFullPush ||
        renderCtx.adapter.pushWithoutChanges?.(renderCtx.destinationConfig)
      ) {
        pushResult = await renderCtx.adapter.push({
          upserts: (async function* () { yield* upserts; })(),
          deletes: (async function* () { yield* deletes; })(),
          currentRows: (function* () {
            for (const [unifiedRowKey, entry] of transformed) {
              yield { unifiedRowKey, renderedPayload: entry.renderedPayload };
            }
          })(),
          unsendableCount: unsendable.length,
          exportConfig: renderCtx.destinationConfig,
          attributeMapping: renderCtx.attributeMapping,
          productDetails: renderCtx.productDetails,
          runId,
          userId: triggeredByUserId ?? undefined,
          onProgress: (message) => log.info('ExportPipeline', `[export ${exportId}] ${message}`),
        });
      }

      rowsUpsertedOut = pushResult.upserted;
      rowsDeletedOut = pushResult.deleted;
      metrics.externalResponseSummary = pushResult.externalResponseSummary;
      metrics.perRowErrors = pushResult.perRowErrors.slice(0, 50);
      metrics.perRowErrorCount = pushResult.perRowErrors.length;

      const attempted = upserts.length + deletes.length;
      const succeeded = pushResult.upserted + pushResult.deleted;
      if (attempted > 0 && succeeded === 0 && pushResult.perRowErrors.length > 0) {
        // Total failure — partial success stays 'success' (§5.2 step 10d).
        finalStatus = 'failed';
        finalError = pushResult.perRowErrors[0]?.error ?? 'All rows failed at destination';
        errorCategory = 'retryable';
        return { httpStatus: 500, runId, status: 'failed', message: finalError };
      }

      // ── 11. PHASE D — update pushed state ─────────────────────────────────
      // Only rows the destination positively confirmed earn a baseline. This
      // used to be "everything planned, minus whatever reported an error",
      // which quietly promoted two kinds of row that were never pushed: ones
      // the adapter couldn't render, and ones whose error couldn't be pinned to
      // a key. Either way they inherited a hash and the delta skipped them for
      // good. `confirmedKeys` inverts that: silence means not pushed.
      const confirmedUpsertKeys = new Set(pushResult.confirmedKeys);
      const confirmedDeleteKeys = new Set(pushResult.confirmedDeleteKeys);

      const stateUpserts: any[][] = [];
      for (const row of upserts) {
        if (!confirmedUpsertKeys.has(row.unifiedRowKey)) continue;
        stateUpserts.push([
          exportId, row.unifiedRowKey,
          plannedUpsertHashes.get(row.unifiedRowKey)!, PUSHED_HASH_ALGO, runId,
        ]);
      }
      metrics.rowsPlannedNotConfirmed = upserts.length - stateUpserts.length;
      metrics.destinationSkipped = pushResult.skipped.slice(0, 50);
      if (metrics.rowsPlannedNotConfirmed > 0) {
        log.warn('ExportPipeline', `[export ${exportId}] ${metrics.rowsPlannedNotConfirmed} of ` +
          `${upserts.length} planned upserts were not confirmed — they keep their previous ` +
          `baseline and will be retried on the next run`);
      }
      for (let i = 0; i < stateUpserts.length; i += PUSHED_STATE_WRITE_BATCH) {
        const chunk = stateUpserts.slice(i, i + PUSHED_STATE_WRITE_BATCH);
        const placeholders = chunk.map(() => '(?, ?, ?, ?, NOW(), ?)').join(', ');
        await argosPool.query(
          `INSERT INTO feed_export_pushed_state
             (export_id, unified_row_key, pushed_hash, hash_algo, pushed_at, pushed_by_run_id)
           VALUES ${placeholders}
           ON DUPLICATE KEY UPDATE
             pushed_hash = VALUES(pushed_hash),
             hash_algo = VALUES(hash_algo),
             pushed_at = VALUES(pushed_at),
             pushed_by_run_id = VALUES(pushed_by_run_id)`,
          chunk.flat()
        );
      }

      const deletedKeys = deletes
        .map(d => d.unifiedRowKey)
        .filter(k => confirmedDeleteKeys.has(k));
      for (let i = 0; i < deletedKeys.length; i += PUSHED_STATE_WRITE_BATCH) {
        const chunk = deletedKeys.slice(i, i + PUSHED_STATE_WRITE_BATCH);
        await argosPool.query(
          `DELETE FROM feed_export_pushed_state
            WHERE export_id = ? AND unified_row_key IN (?)`,
          [exportId, chunk]
        );
      }

      if (pushMode === 'full') {
        await argosPool.query(
          `UPDATE feed_export SET last_full_pushed_at = NOW() WHERE id = ?`,
          [exportId]
        );
      }

      // ── 11b. Record a clean run for the change gate ───────────────────────
      // Only when the destination confirmed every planned upsert and delete:
      // anything left over must be retried by the next run, not skipped.
      const clean =
        configHash !== null &&
        materializeMeta.contentVersion !== null &&
        pushResult.perRowErrors.length === 0 &&
        stateUpserts.length === upserts.length &&
        deletedKeys.length === deletes.length;
      if (clean) {
        await argosPool.query(
          `UPDATE feed_export
              SET last_processed_content_version = ?, last_processed_config_hash = ?
            WHERE id = ?`,
          [materializeMeta.contentVersion, configHash, exportId]
        );
      }

      return { httpStatus: 200, runId, status: 'success' };
    } catch (error) {
      const classified = classifyError(error);
      finalStatus = 'failed';
      finalError = classified.message;
      errorCategory = classified.category;
      return {
        httpStatus: httpStatusFor(classified.category),
        runId,
        status: 'failed',
        message: classified.message,
      };
    } finally {
      stopHeartbeat?.();

      // ── 12. Finalize ───────────────────────────────────────────────────────
      const durationMs = Date.now() - startedAt;

      // These statements are independent of one another. They used to share a
      // single try/catch, so the first failure skipped every statement after it
      // — including the lock release and the run record — and was reported as a
      // blanket 'Finalize failed' that named no statement. Each one is now
      // contained and reported on its own.
      const frequencyHours = exportRow.frequency_hours;
      const anchorTime = exportRow.anchor_time;
      if (exportRow.is_schedule_enabled === 1 && frequencyHours && anchorTime) {
        await runFinalizeStep(runId, 'schedule next run', async () => {
          const nextRunAt = computeNextRunAt(
            frequencyHours, anchorTime, exportRow.timezone
          );
          await argosPool.query(
            `UPDATE feed_export SET next_run_at = ? WHERE id = ?`,
            [nextRunAt, exportId]
          );
        });
      }

      await runFinalizeStep(runId, 'update export summary', async () => {
        await argosPool.query(
          `UPDATE feed_export
              SET last_run_status = ?, last_run_at = NOW(),
                  last_run_duration_ms = ?, last_run_error = ?,
                  last_successful_run_id = IF(? = 'success', ?, last_successful_run_id)
            WHERE id = ?`,
          [
            // The export is as current as its last clean run, so the summary
            // reads 'success'; the run row keeps the distinct status.
            finalStatus === 'skipped_unchanged' ? 'success' : finalStatus, durationMs,
            finalError ? finalError.slice(0, 2000) : null,
            finalStatus, runId,
            exportId,
          ]
        );
      });

      await runFinalizeStep(runId, 'release row lock', async () => {
        await releaseRowLock('feed_export', exportId, lockToken);
      });

      await runFinalizeStep(runId, 'update run record', async () => {
        await argosPool.query(
          `UPDATE feed_export_run
              SET status = ?, finished_at = NOW(), total_duration_ms = ?,
                  rows_evaluated = ?, rows_upserted = ?, rows_deleted = ?, rows_unchanged = ?,
                  error = ?, error_category = ?, metrics = ?
            WHERE run_id = ?`,
          [
            finalStatus, durationMs,
            renderStats.rowsEvaluated, rowsUpsertedOut, rowsDeletedOut, rowsUnchanged,
            finalError ? finalError.slice(0, 4000) : null,
            errorCategory,
            JSON.stringify(metrics),
            runId,
          ]
        );
      });

      if (finalStatus !== 'skipped_no_data' && finalStatus !== 'skipped_unchanged') {
        // Audit-only. A deleted data collection makes this fail on its foreign
        // key, which must not colour the run's outcome.
        await runFinalizeStep(runId, 'log activity', async () => {
          await feedActivityService.logActivity(
            collectionId,
            finalStatus === 'success' ? 'export_pipeline_completed' : 'export_pipeline_failed',
            finalStatus === 'success'
              ? `Export "${exportRow.name}" (${exportRow.destination}, ${pushMode}) · ${(rowsUpsertedOut ?? 0).toLocaleString()} upserted, ${(rowsDeletedOut ?? 0).toLocaleString()} deleted, ${rowsUnchanged.toLocaleString()} unchanged · ${Math.round(durationMs / 1000)}s`
              : `Export "${exportRow.name}" (${exportRow.destination}) failed: ${finalError}`,
            {
              itemCount: rowsUpsertedOut ?? 0,
              status: finalStatus === 'success' ? 'completed' : 'failed',
              userId: triggeredByUserId ?? undefined,
            }
          );
        });
      }
    }
  }

 

  private async markRunTerminal(
    runId: string,
    status: 'failed' | 'abandoned',
    startedAt: number,
    error: string | null,
    errorCategory: ErrorCategory | null
  ): Promise<void> {
    await argosPool.query(
      `UPDATE feed_export_run
          SET status = ?, finished_at = NOW(), total_duration_ms = ?,
              error = COALESCE(error, ?), error_category = ?
        WHERE run_id = ?`,
      [status, Date.now() - startedAt, error, errorCategory, runId]
    );
  }
}

export const exportPipelineService = new ExportPipelineService();