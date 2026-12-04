// apps/server/src/cloud-run-jobs/feed-data-tool-dispatcher.ts

// Cloud Run Job, triggered by ONE Cloud Scheduler entry every 5 minutes (§4).
// Scans per-row schedules, creates run rows, enqueues Cloud Tasks. Does no
// pipeline work itself; exits in seconds. Follows the run-job.ts dispatcher
// pattern: exports run(), lazy require() for runtime imports.

export async function run(): Promise<string> {
    const { argosPool } = require('../config/database');
    const { enqueueImportRun, enqueueExportRun } = require('../modules/dev-tools/feed-data-tool/pipelines/cloud-tasks-client');
  
    // Requeue guard (double-enqueue fix): the worker overwrites next_run_at
    // with the real §7 slot at finalize. Bumping it optimistically at enqueue
    // time stops the next 5-min tick from re-selecting a row whose task is
    // still sitting in the queue. If the task is lost entirely, the row
    // becomes due again in 10 minutes — self-healing.
    const REQUEUE_GUARD_MINUTES = 10;
  
    let importsEnqueued = 0;
    let exportsEnqueued = 0;
    const errors: string[] = [];
  
    // ── 1 + 2. Due import rows ─────────────────────────────────────────────────
    const [dueImports] = await argosPool.query(
      `SELECT id, data_collection_id FROM feed_import
        WHERE is_enabled = 1
          AND is_schedule_enabled = 1
          AND next_run_at <= NOW()
          AND (lock_token IS NULL OR lock_expires_at < NOW())`
    );
  
    for (const row of dueImports as Array<{ id: number; data_collection_id: number }>) {
      try {
        const runId = await enqueueImportRun({
          importId: row.id,
          collectionId: row.data_collection_id,
          triggeredBy: 'scheduled',
        });
        await argosPool.query(
          `UPDATE feed_import
              SET next_run_at = NOW() + INTERVAL ${REQUEUE_GUARD_MINUTES} MINUTE
            WHERE id = ? AND next_run_at <= NOW()`,
          [row.id]
        );
        importsEnqueued++;
        console.log(JSON.stringify({ job: 'feed-data-tool-dispatcher', phase: 'import', subphase: 'enqueue', importId: row.id, collectionId: row.data_collection_id, runId }));
      } catch (error: any) {
        errors.push(`import ${row.id}: ${error?.message || error}`);
        console.error(`[Dispatcher] Failed to enqueue import ${row.id}:`, error);
      }
    }
  
    // ── 3 + 4. Due export rows ─────────────────────────────────────────────────
    const [dueExports] = await argosPool.query(
      `SELECT id, data_collection_id FROM feed_export
        WHERE is_enabled = 1
          AND is_schedule_enabled = 1
          AND next_run_at <= NOW()
          AND (lock_token IS NULL OR lock_expires_at < NOW())`
    );
  
    for (const row of dueExports as Array<{ id: number; data_collection_id: number }>) {
      try {
        const runId = await enqueueExportRun({
          exportId: row.id,
          collectionId: row.data_collection_id,
          triggeredBy: 'scheduled',
        });
        await argosPool.query(
          `UPDATE feed_export
              SET next_run_at = NOW() + INTERVAL ${REQUEUE_GUARD_MINUTES} MINUTE
            WHERE id = ? AND next_run_at <= NOW()`,
          [row.id]
        );
        exportsEnqueued++;
        console.log(JSON.stringify({ job: 'feed-data-tool-dispatcher', phase: 'export', subphase: 'enqueue', exportId: row.id, collectionId: row.data_collection_id, runId }));
      } catch (error: any) {
        errors.push(`export ${row.id}: ${error?.message || error}`);
        console.error(`[Dispatcher] Failed to enqueue export ${row.id}:`, error);
      }
    }
  
    if (errors.length > 0) {
      return `Enqueued ${importsEnqueued} import task(s), ${exportsEnqueued} export task(s)` +
        ` — ${errors.length} enqueue error(s): ${errors.slice(0, 3).join('; ')}`;
    }

    // ── 5. Clean run: only report once per hour, not every 5-min tick ─────────
    // The scheduler fires every 5 minutes, so this window is hit exactly once
    // per hour. If the scheduler's offset from :00 ever drifts past 5 minutes,
    // the hourly digest stops firing until the offset is corrected — acceptable
    // for a non-critical informational message.
    if (new Date().getMinutes() >= 5) {
      return '';
    }

    const [hourlyRows] = await argosPool.query(
      `SELECT
         (SELECT COUNT(*) FROM feed_import_run WHERE triggered_by = 'scheduled' AND created_at > NOW() - INTERVAL 1 HOUR) AS imports,
         (SELECT COUNT(*) FROM feed_export_run WHERE triggered_by = 'scheduled' AND created_at > NOW() - INTERVAL 1 HOUR) AS exports`
    );
    const hourlyCounts = (hourlyRows as Array<{ imports: number; exports: number }>)[0];
    const hourlyImports = hourlyCounts?.imports ?? 0;
    const hourlyExports = hourlyCounts?.exports ?? 0;

    return `Hourly check-in — ${hourlyImports} import task(s), ${hourlyExports} export task(s) enqueued in the last hour`;
  }