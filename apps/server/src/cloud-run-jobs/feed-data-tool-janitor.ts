// apps/server/src/cloud-run-jobs/feed-data-tool-janitor.ts

// Cloud Run Job, every 15 minutes (§10.1). Recovers from worker crashes:
// abandons runs whose lock expired, clears stale locks. TTLs make the system
// self-heal without it — the janitor just tidies run history faster and
// surfaces crash spikes via its summary/metrics.

export async function run(): Promise<string> {
    const { argosPool } = require('../config/database');
  
    const GRACE_MINUTES = 5;      // beyond lock_expires_at before we intervene
    const STALE_QUEUED_HOURS = 6; // 'queued' runs whose task died in the queue / exhausted retries
  
    let recovered = 0;
  
    // ── 1. Abandon 'running' runs whose row lock expired or was reassigned ────
    const [importRuns] = await argosPool.query(
      `UPDATE feed_import_run r
         JOIN feed_import i ON i.id = r.import_id
          SET r.status = 'abandoned',
              r.finished_at = NOW(),
              r.import_error = COALESCE(r.import_error, 'Abandoned by janitor: worker lock expired without completion')
        WHERE r.status = 'running'
          AND (
                i.current_run_id IS NULL
             OR i.current_run_id <> r.run_id
             OR i.lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE
          )`
    );
    recovered += (importRuns as any).affectedRows ?? 0;

    // An import run that suspended while its source finished work (a Shopify
    // bulk operation) sits in 'queued' with import_status 'running' and its
    // row lock reserved for its next check. If that check never arrives, the
    // reservation lapses like any dead lock — and the run is abandoned here
    // rather than waiting out the 6-hour stale-queued sweep below.
    const [suspendedImportRuns] = await argosPool.query(
      `UPDATE feed_import_run r
         JOIN feed_import i ON i.id = r.import_id
          SET r.status = 'abandoned',
              r.finished_at = NOW(),
              r.import_status = 'failed',
              r.import_error = COALESCE(r.import_error, 'Abandoned by janitor: the run was waiting on its source and its next check never arrived')
        WHERE r.status = 'queued'
          AND r.import_status = 'running'
          AND (
                i.current_run_id IS NULL
             OR i.current_run_id <> r.run_id
             OR i.lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE
          )`
    );
    recovered += (suspendedImportRuns as any).affectedRows ?? 0;

    const [exportRuns] = await argosPool.query(
      `UPDATE feed_export_run r
         JOIN feed_export e ON e.id = r.export_id
          SET r.status = 'abandoned',
              r.finished_at = NOW(),
              r.error = COALESCE(r.error, 'Abandoned by janitor: worker lock expired without completion')
        WHERE r.status = 'running'
          AND (
                e.current_run_id IS NULL
             OR e.current_run_id <> r.run_id
             OR e.lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE
          )`
    );
    recovered += (exportRuns as any).affectedRows ?? 0;
  
    // Materialize runs are collection-scoped, so liveness is the COLLECTION
    // lock rather than a per-row lock — and unlike an import, a materialize run
    // does not hold a lock for its whole life. It is legitimately lock-less
    // while queueing for one, and it releases the lock before it finalizes. So
    // "no live lock" alone cannot mean "crashed", or the janitor would abandon
    // healthy runs that are simply waiting their turn.
    //
    // The bound that does hold is time: a run cannot outlive the Cloud Tasks
    // dispatch deadline (1800s), after which its request is gone whatever the
    // run row still says. Anything past that without a live lock of its own is
    // a worker that died — including one that died in the window between
    // releasing the lock and writing its final status.
    const MATERIALIZE_MAX_RUN_MINUTES = 30 + GRACE_MINUTES;

    const [materializeRuns] = await argosPool.query(
      `UPDATE feed_materialize_run r
         LEFT JOIN feed_collection_lock c
                ON c.data_collection_id = r.data_collection_id
               AND c.holder_run_id = r.run_id
               AND c.lock_expires_at > NOW() - INTERVAL ${GRACE_MINUTES} MINUTE
          SET r.status = 'abandoned',
              r.finished_at = NOW(),
              r.materialize_error = COALESCE(r.materialize_error, 'Abandoned by janitor: worker died without completing the run')
        WHERE r.status = 'running'
          AND c.data_collection_id IS NULL
          AND COALESCE(r.started_at, r.created_at) < NOW() - INTERVAL ${MATERIALIZE_MAX_RUN_MINUTES} MINUTE`
    );
    recovered += (materializeRuns as any).affectedRows ?? 0;
  
    // ── 2. Abandon stale 'queued' runs (task lost or DLQ'd after max attempts) ─
    const [staleQueuedImports] = await argosPool.query(
      `UPDATE feed_import_run
          SET status = 'abandoned', finished_at = NOW(),
              import_status = IF(import_status = 'running', 'failed', import_status),
              import_error = COALESCE(import_error, 'Abandoned by janitor: task never executed (queued > ${STALE_QUEUED_HOURS}h)')
        WHERE status = 'queued' AND created_at < NOW() - INTERVAL ${STALE_QUEUED_HOURS} HOUR`
    );
    recovered += (staleQueuedImports as any).affectedRows ?? 0;
  
    const [staleQueuedExports] = await argosPool.query(
      `UPDATE feed_export_run
          SET status = 'abandoned', finished_at = NOW(),
              error = 'Abandoned by janitor: task never executed (queued > ${STALE_QUEUED_HOURS}h)'
        WHERE status = 'queued' AND created_at < NOW() - INTERVAL ${STALE_QUEUED_HOURS} HOUR`
    );
    recovered += (staleQueuedExports as any).affectedRows ?? 0;
  
    const [staleQueuedMaterializes] = await argosPool.query(
      `UPDATE feed_materialize_run
          SET status = 'abandoned', finished_at = NOW(),
              materialize_error = 'Abandoned by janitor: task never executed (queued > ${STALE_QUEUED_HOURS}h)'
        WHERE status = 'queued' AND created_at < NOW() - INTERVAL ${STALE_QUEUED_HOURS} HOUR`
    );
    recovered += (staleQueuedMaterializes as any).affectedRows ?? 0;
  
    // ── 3. Clear stale locks with no active matching run ──────────────────────
    let locksCleared = 0;
  
    const [importLocks] = await argosPool.query(
      `UPDATE feed_import
          SET lock_token = NULL, lock_expires_at = NULL, current_run_id = NULL,
              last_run_status = IF(last_run_status = 'running', 'failed', last_run_status)
        WHERE lock_token IS NOT NULL
          AND lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE`
    );
    locksCleared += (importLocks as any).affectedRows ?? 0;
  
    const [exportLocks] = await argosPool.query(
      `UPDATE feed_export
          SET lock_token = NULL, lock_expires_at = NULL, current_run_id = NULL,
              last_run_status = IF(last_run_status = 'running', 'failed', last_run_status)
        WHERE lock_token IS NOT NULL
          AND lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE`
    );
    locksCleared += (exportLocks as any).affectedRows ?? 0;
  
    const [collectionLocks] = await argosPool.query(
      `UPDATE feed_collection_lock
          SET lock_token = NULL, lock_expires_at = NULL, holder_run_id = NULL
        WHERE lock_token IS NOT NULL
          AND lock_expires_at < NOW() - INTERVAL ${GRACE_MINUTES} MINUTE`
    );
    locksCleared += (collectionLocks as any).affectedRows ?? 0;
  
    // Metric hook (§10.3): log-based metric feed_pipeline.stuck_locks_recovered_total
    console.log(JSON.stringify({
      job: 'feed-data-tool-janitor',
      stuckLocksRecoveredTotal: locksCleared,
      runsAbandoned: recovered,
    }));
  
    // Nothing recovered is the normal, healthy state for this job — stay
    // silent instead of notifying every tick. Only report when there was
    // actually something to abandon/clear.
    if (recovered === 0 && locksCleared === 0) {
      return '';
    }

    return `Abandoned ${recovered} stale run(s), cleared ${locksCleared} expired lock(s)`;
  }