// apps/server/src/modules/dev-tools/feed-data-tool/runs.service.ts

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import type { CollectionHealth, RunListFilters } from '@argos/types';

// Read-side service for the Runs tab (§9.5) and the collection health badge
// (§9.6). Pure queries over feed_import_run / feed_export_run.


const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export class FeedRunsService {

  // ─── Import runs ───────────────────────────────────────────────────────────

  async getImportRuns(collectionId: number, filters: RunListFilters = {}) {
    const { where, params } = this.buildFilters('r.import_id', collectionId, filters);
    const limit = Math.min(filters.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.run_id, r.import_id, i.name AS import_name, i.source,
              r.triggered_by, r.status, r.started_at, r.finished_at,
              r.total_duration_ms, r.import_status, r.materialize_status,
              r.materialize_wait_ms, r.error_category,
              -- Phase A's queue wait behind another bulk export on the same
              -- Shopify shop. Lives in the metrics JSON rather than a column
              -- of its own; pulled out here so the Runs table can badge it.
              JSON_VALUE(r.metrics, '$.shopBulkWaitMs' RETURNING UNSIGNED) AS shop_bulk_wait_ms,
              -- What a suspended run is waiting on (import-pipeline.service.ts,
              -- suspend/resume). Only meaningful while it is suspended.
              IF(r.status = 'queued' AND r.import_status = 'running',
                 JSON_UNQUOTE(JSON_EXTRACT(r.metrics, '$.sourceWaitReason')), NULL) AS source_wait_reason,
              -- Set when a hosted SFTP import had no file, or no new upload.
              JSON_UNQUOTE(JSON_EXTRACT(r.metrics, '$.skipped')) AS skipped,
              LEFT(COALESCE(r.import_error, r.materialize_error), 300) AS error_preview
         FROM feed_import_run r
         LEFT JOIN feed_import i ON i.id = r.import_id
        ${where}
        ORDER BY r.created_at DESC
        LIMIT ?`,
      [...params, limit]
    );
    return rows;
  }

  async getImportRunDetail(runId: string) {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.*, i.name AS import_name, i.source
         FROM feed_import_run r
         LEFT JOIN feed_import i ON i.id = r.import_id
        WHERE r.run_id = ?`,
      [runId]
    );
    const run = rows[0];
    if (run && typeof run.metrics === 'string') {
      try { run.metrics = JSON.parse(run.metrics); } catch { /* leave raw */ }
    }
    return run ?? null;
  }

  // ─── Export runs ───────────────────────────────────────────────────────────

  async getExportRuns(collectionId: number, filters: RunListFilters = {}) {
    const { where, params } = this.buildFilters('r.export_id', collectionId, filters);
    const limit = Math.min(filters.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.run_id, r.export_id, e.name AS export_name, e.destination,
              r.triggered_by, r.status, r.started_at, r.finished_at,
              r.total_duration_ms, r.push_mode,
              r.rows_evaluated, r.rows_upserted, r.rows_deleted, r.rows_unchanged,
              r.source_materialize_run_id, r.test_run_preview_gcs_path,
              r.error_category, LEFT(r.error, 300) AS error_preview
         FROM feed_export_run r
         LEFT JOIN feed_export e ON e.id = r.export_id
        ${where}
        ORDER BY r.created_at DESC
        LIMIT ?`,
      [...params, limit]
    );
    return rows;
  }

  async getExportRunDetail(runId: string) {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.*, e.name AS export_name, e.destination
         FROM feed_export_run r
         LEFT JOIN feed_export e ON e.id = r.export_id
        WHERE r.run_id = ?`,
      [runId]
    );
    const run = rows[0];
    if (run && typeof run.metrics === 'string') {
      try { run.metrics = JSON.parse(run.metrics); } catch { /* leave raw */ }
    }
    return run ?? null;
  }

  async getTestRunPreviewPath(runId: string): Promise<string | null> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT test_run_preview_gcs_path FROM feed_export_run WHERE run_id = ?`,
      [runId]
    );
    return rows[0]?.test_run_preview_gcs_path ?? null;
  }

  // ─── Materialize runs ──────────────────────────────────────────────────────
  // Collection-scoped, so there is no row table to join and no rowId filter —
  // the collection is the unit of work.

  async getMaterializeRuns(collectionId: number, filters: RunListFilters = {}) {
    // rowId is dropped rather than passed through: there is no row to filter on
    // here, and buildFilters would otherwise apply it to data_collection_id and
    // silently return nothing.
    const { rowId: _ignored, ...collectionFilters } = filters;
    const { where, params } = this.buildFilters('r.data_collection_id', collectionId, collectionFilters);
    const limit = Math.min(filters.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.run_id, r.triggered_by, r.status, r.started_at, r.finished_at,
              r.total_duration_ms, r.materialize_status, r.materialize_wait_ms,
              r.error_category, LEFT(r.materialize_error, 300) AS error_preview
         FROM feed_materialize_run r
        ${where}
        ORDER BY r.created_at DESC
        LIMIT ?`,
      [...params, limit]
    );
    return rows;
  }

  async getMaterializeRunDetail(runId: string) {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT r.* FROM feed_materialize_run r WHERE r.run_id = ?`,
      [runId]
    );
    const run = rows[0];
    if (run && typeof run.metrics === 'string') {
      try { run.metrics = JSON.parse(run.metrics); } catch { /* leave raw */ }
    }
    return run ?? null;
  }

  // ─── Collection health (§9.6) ──────────────────────────────────────────────
  // Green: everything scheduled is on time and recent runs are clean.
  // Yellow: a scheduled row is delayed beyond 2× its frequency.
  // Red: consecutive failures on any row, or no successful cycle in 24h.





  async getCollectionHealth(collectionId: number): Promise<{
    health: CollectionHealth;
    reasons: string[];
  }> {
    const reasons: string[] = [];
    let health: CollectionHealth = 'green';
 
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT 'import' AS kind, id, name, frequency_hours, last_run_at, last_run_status, next_run_at, created_at
         FROM feed_import
        WHERE data_collection_id = ? AND is_enabled = 1 AND is_schedule_enabled = 1
       UNION ALL
       SELECT 'export' AS kind, id, name, frequency_hours, last_run_at, last_run_status, next_run_at, created_at
         FROM feed_export
        WHERE data_collection_id = ? AND is_enabled = 1 AND is_schedule_enabled = 1`,
      [collectionId, collectionId]
    );
 
    // Delay check: last successful activity older than 2× frequency → yellow.
    for (const row of rows) {
      if (!row.frequency_hours) continue;
      const thresholdMs = row.frequency_hours * 2 * 3_600_000;
 
      if (!row.last_run_at) {
        const nextRunAt = row.next_run_at ? new Date(row.next_run_at).getTime() : null;
        if (nextRunAt !== null && Date.now() - nextRunAt > thresholdMs) {
          health = 'yellow';
          reasons.push(`${row.kind} "${row.name}" missed its first scheduled run`);
        }
        continue;
      }
 
      const lastRunAt = new Date(row.last_run_at).getTime();
      if (Date.now() - lastRunAt > thresholdMs) {
        health = 'yellow';
        reasons.push(`${row.kind} "${row.name}" hasn't run within 2× its frequency`);
      }
    }
 
    // Consecutive-failure check → red. Only rows still enabled and scheduled
    // are considered — a disabled/unscheduled row's old failure streak would
    // otherwise never clear, since it can never produce a new successful run.
    const [failStreaks] = await argosPool.query<RowDataPacket[]>(
      `SELECT x.kind, x.row_id, MAX(x.name) AS name, SUM(x.is_failed) AS recent_failures, COUNT(*) AS considered
         FROM (
           SELECT 'import' AS kind, r.import_id AS row_id, i.name,
                  IF(r.status = 'failed', 1, 0) AS is_failed,
                  ROW_NUMBER() OVER (PARTITION BY r.import_id ORDER BY r.created_at DESC) AS rn
             FROM feed_import_run r
             JOIN feed_import i ON i.id = r.import_id
            WHERE r.data_collection_id = ? AND r.status IN ('success','failed')
              AND i.is_enabled = 1 AND i.is_schedule_enabled = 1
           UNION ALL
           SELECT 'export', r.export_id, e.name,
                  IF(r.status = 'failed', 1, 0),
                  ROW_NUMBER() OVER (PARTITION BY r.export_id ORDER BY r.created_at DESC)
             FROM feed_export_run r
             JOIN feed_export e ON e.id = r.export_id
            WHERE r.data_collection_id = ? AND r.status IN ('success','failed')
              AND e.is_enabled = 1 AND e.is_schedule_enabled = 1
         ) x
        WHERE x.rn <= 2
        GROUP BY x.kind, x.row_id
       HAVING recent_failures >= 2`,
      [collectionId, collectionId]
    );
    if (failStreaks.length > 0) {
      health = 'red';
      // Named, so the badge points at the row to open rather than a count.
      for (const streak of failStreaks) {
        reasons.push(`${streak.kind} "${streak.name}" failed its last ${streak.recent_failures} runs`);
      }
    }
 
    // No successful cycle in 24h (only meaningful if something is scheduled
    // and has been scheduled long enough or has run before) → red.
    const dayMs = 24 * 3_600_000;
    const cycleEligible = (kind: string) =>
      rows.some(r =>
        r.kind === kind &&
        (r.last_run_at !== null || Date.now() - new Date(r.created_at).getTime() > dayMs)
      );
 
    if (rows.length > 0) {
      const [cycle] = await argosPool.query<RowDataPacket[]>(
        `SELECT
           (SELECT COUNT(*) FROM feed_import_run
             WHERE data_collection_id = ? AND status = 'success'
               AND finished_at > NOW() - INTERVAL 24 HOUR) AS ok_imports,
           (SELECT COUNT(*) FROM feed_export_run
             WHERE data_collection_id = ? AND status = 'success'
               AND finished_at > NOW() - INTERVAL 24 HOUR) AS ok_exports`,
        [collectionId, collectionId]
      );
      const importsOk = !cycleEligible('import') || Number(cycle[0]?.ok_imports ?? 0) > 0;
      const exportsOk = !cycleEligible('export') || Number(cycle[0]?.ok_exports ?? 0) > 0;
      if (!importsOk || !exportsOk) {
        health = 'red';
        reasons.push('No successful full cycle in the last 24h');
      }
    }
 
    return { health, reasons };
  }







  // ─── Shared filter builder ─────────────────────────────────────────────────

  private buildFilters(
    rowIdColumn: string,
    collectionId: number,
    filters: RunListFilters
  ): { where: string; params: any[] } {
    const clauses = ['r.data_collection_id = ?'];
    const params: any[] = [collectionId];

    if (filters.status) { clauses.push('r.status = ?'); params.push(filters.status); }
    if (filters.triggeredBy) { clauses.push('r.triggered_by = ?'); params.push(filters.triggeredBy); }
    if (filters.rowId) { clauses.push(`${rowIdColumn} = ?`); params.push(filters.rowId); }
    if (filters.from) { clauses.push('r.created_at >= ?'); params.push(new Date(filters.from)); }
    if (filters.to) { clauses.push('r.created_at <= ?'); params.push(new Date(filters.to)); }

    return { where: `WHERE ${clauses.join(' AND ')}`, params };
  }
}

export const feedRunsService = new FeedRunsService();