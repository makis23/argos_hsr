// apps/server/src/modules/dev-tools/feed-data-tool/manual-trigger.service.ts
//
// Replaced the old schedule.service.ts, now deleted. All polling-loop and
// inline-execution logic is gone: manual triggers create run rows and enqueue
// Cloud Tasks; the worker does the work (§6). In non-production environments
// (no Cloud Tasks pushing to localhost) the pipeline runs in-process instead,
// fire-and-forget, through the exact same pipeline code path.

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../config/env';
import { enqueueImportRun, enqueueExportRun, enqueueMaterializeRun } from './pipelines/cloud-tasks-client';
import type { ImportTriggeredBy, ExportTriggeredBy, TriggerResult, FeedDownloadFormat } from '@argos/types';
import { log } from '../../../utils/log';

interface TriggerableRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  name: string;
  is_enabled: number;
  lock_token: string | null;
  lock_expires_at: Date | null;
}


const LOCAL_WORKER_INSTANCE = `local-manual:${process.pid}`;

async function runLocallyInsteadOfEnqueue(
  kind: 'import' | 'export' | 'materialize',
  ids: { rowId: number; collectionId: number; runId: string }
): Promise<void> {
  // Dev-only path — same pipeline code the worker runs.
  if (kind === 'materialize') {
    const { materializePipelineService } = require('./pipelines/materialize-pipeline.service');
    materializePipelineService
      .run({ collectionId: ids.collectionId, runId: ids.runId, workerInstanceId: LOCAL_WORKER_INSTANCE })
      .catch((error: unknown) => log.error('ManualTrigger', `Local materialize run ${ids.runId} failed:`, error));
    return;
  }
  if (kind === 'import') {
    const { importPipelineService } = require('./pipelines/import-pipeline.service');
    importPipelineService
      .run({ importId: ids.rowId, collectionId: ids.collectionId, runId: ids.runId, workerInstanceId: LOCAL_WORKER_INSTANCE })
      .catch((error: unknown) => log.error('ManualTrigger', `Local import run ${ids.runId} failed:`, error));
  } else {
    const { exportPipelineService } = require('./pipelines/export-pipeline.service');
    exportPipelineService
      .run({ exportId: ids.rowId, collectionId: ids.collectionId, runId: ids.runId, workerInstanceId: LOCAL_WORKER_INSTANCE })
      .catch((error: unknown) => log.error('ManualTrigger', `Local export run ${ids.runId} failed:`, error));
  }
}

export class ManualTriggerService {

  // ─── Single-row triggers (§6.1 / §6.2) ─────────────────────────────────────

  async triggerImport(
    importId: number,
    triggeredBy: Exclude<ImportTriggeredBy, 'scheduled'>,
    userId?: number
  ): Promise<TriggerResult> {
    const row = await this.getRow('feed_import', importId);
    const precheck = this.precheck(row);
    if (precheck) return precheck;

    if (env.NODE_ENV !== 'production') {
      const { v4: uuidv4 } = require('uuid');
      const runId: string = uuidv4();
      await argosPool.query(
        `INSERT INTO feed_import_run
           (run_id, import_id, data_collection_id, triggered_by, triggered_by_user_id, status)
         VALUES (?, ?, ?, ?, ?, 'queued')`,
        [runId, importId, row!.data_collection_id, triggeredBy, userId ?? null]
      );
      await runLocallyInsteadOfEnqueue('import', { rowId: importId, collectionId: row!.data_collection_id, runId });
      return { enqueued: true, runId, name: row!.name };
    }

    const runId = await enqueueImportRun({
      importId,
      collectionId: row!.data_collection_id,
      triggeredBy,
      userId,
    });
    return { enqueued: true, runId, name: row!.name };
  }

  async triggerExport(
    exportId: number,
    triggeredBy: Exclude<ExportTriggeredBy, 'scheduled'>,
    userId?: number,
    previewFullContent?: boolean,
    /** "Download feed" only: the file format to write. Absent = the export's own. */
    feedFormat?: FeedDownloadFormat
  ): Promise<TriggerResult> {
    const row = await this.getRow('feed_export', exportId);
    const precheck = this.precheck(row);
    if (precheck) return precheck;

    if (env.NODE_ENV !== 'production') {
      const { v4: uuidv4 } = require('uuid');
      const runId: string = uuidv4();
      await argosPool.query(
        `INSERT INTO feed_export_run
           (run_id, export_id, data_collection_id, triggered_by, triggered_by_user_id, status, push_mode, metrics)
         VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
        [
          runId, exportId, row!.data_collection_id, triggeredBy, userId ?? null,
          previewFullContent ? 'full' : null,
          feedFormat ? JSON.stringify({ requestedFeedFormat: feedFormat }) : null,
        ]
      );
      await runLocallyInsteadOfEnqueue('export', { rowId: exportId, collectionId: row!.data_collection_id, runId });
      return { enqueued: true, runId, name: row!.name };
    }

    const runId = await enqueueExportRun({
      exportId,
      collectionId: row!.data_collection_id,
      triggeredBy,
      userId,
      previewFullContent,
      feedFormat,
    });
    return { enqueued: true, runId, name: row!.name };
  }

  // ─── Materialize (collection-scoped) ───────────────────────────────────────

  /**
   * Rebuild the data view on its own, without an import.
   *
   * Collapses rather than stacks: saving a data-view config three times in a
   * row should not queue three full rebuilds that then serialize behind
   * feed_collection_lock, each redoing the last one's work. If a run is already
   * queued or running for this collection, that run's id comes back instead —
   * it has not started merging yet, or it is merging right now, and either way
   * it will pick up the config that was just saved.
   *
   * Best-effort, like precheck(): a race can still let two through, and that is
   * harmless — the collection lock serializes them and the second one just
   * repeats work.
   */
  async triggerMaterialize(collectionId: number, userId?: number): Promise<TriggerResult> {
    const [pending] = await argosPool.query<RowDataPacket[]>(
      `SELECT run_id FROM feed_materialize_run
        WHERE data_collection_id = ? AND status IN ('queued', 'running')
        ORDER BY created_at DESC LIMIT 1`,
      [collectionId]
    );
    if (pending.length > 0) {
      return { enqueued: true, collapsed: true, runId: String(pending[0]!.run_id) };
    }

    if (env.NODE_ENV !== 'production') {
      const { v4: uuidv4 } = require('uuid');
      const runId: string = uuidv4();
      await argosPool.query(
        `INSERT INTO feed_materialize_run
           (run_id, data_collection_id, triggered_by, triggered_by_user_id, status)
         VALUES (?, ?, 'manual', ?, 'queued')`,
        [runId, collectionId, userId ?? null]
      );
      await runLocallyInsteadOfEnqueue('materialize', { rowId: 0, collectionId, runId });
      return { enqueued: true, runId };
    }

    const runId = await enqueueMaterializeRun({ collectionId, triggeredBy: 'manual', userId });
    return { enqueued: true, runId };
  }

  // ─── Collection-level "Run all" (§6.3) ─────────────────────────────────────
  // One manual task per enabled row; each handled independently. Materialize
  // serialization on feed_collection_lock rebuilds the view after every
  // successful import in the burst.

  async triggerAllImports(collectionId: number, userId?: number): Promise<TriggerResult[]> {
    const [rows] = await argosPool.query<TriggerableRow[]>(
      `SELECT id FROM feed_import WHERE data_collection_id = ? AND is_enabled = 1 ORDER BY id ASC`,
      [collectionId]
    );
    const results: TriggerResult[] = [];
    for (const row of rows) {
      results.push(await this.triggerImport(row.id, 'manual', userId));
    }
    return results;
  }

  async triggerAllExports(collectionId: number, userId?: number): Promise<TriggerResult[]> {
    const [rows] = await argosPool.query<TriggerableRow[]>(
      `SELECT id FROM feed_export WHERE data_collection_id = ? AND is_enabled = 1 ORDER BY id ASC`,
      [collectionId]
    );
    const results: TriggerResult[] = [];
    for (const row of rows) {
      results.push(await this.triggerExport(row.id, 'manual', userId));
    }
    return results;
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private async getRow(
    table: 'feed_import' | 'feed_export',
    id: number
  ): Promise<TriggerableRow | null> {
    const [rows] = await argosPool.query<TriggerableRow[]>(
      `SELECT id, data_collection_id, name, is_enabled, lock_token, lock_expires_at
         FROM ${table} WHERE id = ?`,
      [id]
    );
    return rows[0] ?? null;
  }

  /** UX pre-check only — the worker's atomic lock claim is the correctness
   *  guarantee (§6.1 step 5). A race past this check just yields an
   *  'abandoned' run and an "Already running" toast. */
  private precheck(row: TriggerableRow | null): TriggerResult | null {
    if (!row) return { enqueued: false, reason: 'not_found' };
    if (row.is_enabled === 0) return { enqueued: false, reason: 'disabled', name: row.name };
    if (row.lock_token && row.lock_expires_at && new Date(row.lock_expires_at) > new Date()) {
      return { enqueued: false, reason: 'already_running', name: row.name };
    }
    return null;
  }
}

export const manualTriggerService = new ManualTriggerService();