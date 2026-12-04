// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/cloud-tasks-client.ts

import { CloudTasksClient } from '@google-cloud/tasks';
import { v4 as uuidv4 } from 'uuid';
import { argosPool } from '../../../../config/database';
import env from '../../../../config/env';
import type { ImportTriggeredBy, ExportTriggeredBy, MaterializeTriggeredBy, FeedDownloadFormat } from '@argos/types';

// Enqueue wrapper used by the dispatcher (scheduled runs) and the
// manual-trigger service (Run now / Test run / Force full).
//
// Requires (add to apps/server/src/config/env):
//   FEED_TASKS_PROJECT           — 'argos-31415'
//   FEED_TASKS_LOCATION          — 'us-west1'
//   FEED_IMPORT_QUEUE            — 'feed-import-queue'
//   FEED_EXPORT_QUEUE            — 'feed-export-queue'
//   FEED_COMPARE_QUEUE           — 'feed-compare-queue'
//   FEED_MATERIALIZE_QUEUE       — 'feed-materialize-queue'
//   FEED_WORKER_URL              — worker Cloud Run Service URL
//   FEED_TASKS_SERVICE_ACCOUNT   — 'feed-tasks-invoker@argos-31415.iam.gserviceaccount.com'
//
// npm install @google-cloud/tasks   (run in apps/server)

// Cloud Tasks max HTTP dispatch deadline — matches the worker's request
// budget strategy (worker aims to finish or fail-retryable within this).
const DISPATCH_DEADLINE_SECONDS = 1800;


let tasksClient: CloudTasksClient | null = null;
function getTasksClient(): CloudTasksClient {
  if (!tasksClient) tasksClient = new CloudTasksClient();
  return tasksClient;
}

async function enqueueTask(
  queueName: string,
  urlPath: '/run/import' | '/run/export' | '/run/compare' | '/run/materialize',
  body: Record<string, any>,
  delayMs = 0
): Promise<void> {
  const client = getTasksClient();
  const parent = client.queuePath(env.FEED_TASKS_PROJECT, env.FEED_TASKS_LOCATION, queueName);

  await client.createTask({
    parent,
    task: {
      ...(delayMs > 0
        ? { scheduleTime: { seconds: Math.ceil((Date.now() + delayMs) / 1000) } }
        : {}),
      dispatchDeadline: { seconds: DISPATCH_DEADLINE_SECONDS },
      httpRequest: {
        httpMethod: 'POST',
        url: `${env.FEED_WORKER_URL}${urlPath}`,
        headers: { 'Content-Type': 'application/json' },
        body: Buffer.from(JSON.stringify(body)).toString('base64'),
        oidcToken: {
          serviceAccountEmail: env.FEED_TASKS_SERVICE_ACCOUNT,
          audience: env.FEED_WORKER_URL,
        },
      },
    },
  });
}

/** Creates the feed_import_run row and enqueues the task. Returns the runId. */
export async function enqueueImportRun(params: {
  importId: number;
  collectionId: number;
  triggeredBy: ImportTriggeredBy;
  userId?: number;
}): Promise<string> {
  const runId = uuidv4();

  await argosPool.query(
    `INSERT INTO feed_import_run
       (run_id, import_id, data_collection_id, triggered_by, triggered_by_user_id, status)
     VALUES (?, ?, ?, ?, ?, 'queued')`,
    [runId, params.importId, params.collectionId, params.triggeredBy, params.userId ?? null]
  );

  await enqueueTask(env.FEED_IMPORT_QUEUE, '/run/import', {
    type: 'import',
    importId: params.importId,
    collectionId: params.collectionId,
    runId,
  });

  return runId;
}

/**
 * Schedules the next check of an import run that suspended while its source
 * finished work on its own side (a Shopify bulk operation). Same task body as
 * the original delivery, so /run/import handles it unchanged; the run row
 * already exists, so none is created.
 */
export async function enqueueImportContinuation(params: {
  importId: number;
  collectionId: number;
  runId: string;
  delayMs: number;
}): Promise<void> {
  await enqueueTask(
    env.FEED_IMPORT_QUEUE,
    '/run/import',
    {
      type: 'import',
      importId: params.importId,
      collectionId: params.collectionId,
      runId: params.runId,
    },
    params.delayMs
  );
}

/** Creates the feed_export_run row and enqueues the task. Returns the runId. */
export async function enqueueExportRun(params: {
  exportId: number;
  collectionId: number;
  triggeredBy: ExportTriggeredBy;
  userId?: number;
  /**
   * Full-content test run: preview the entire feed rather than the delta.
   * Carried on push_mode (which already accepts 'full') rather than a new
   * triggered_by value, so no enum change is needed.
   */
  previewFullContent?: boolean;
  /**
   * "Download feed" only: the file format to write. Seeded into the run's
   * metrics, where the pipeline reads it back, for the same reason push_mode
   * carries previewFullContent: no new column.
   */
  feedFormat?: FeedDownloadFormat;
}): Promise<string> {
  const runId = uuidv4();

  await argosPool.query(
    `INSERT INTO feed_export_run
       (run_id, export_id, data_collection_id, triggered_by, triggered_by_user_id, status, push_mode, metrics)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
    [
      runId, params.exportId, params.collectionId, params.triggeredBy, params.userId ?? null,
      params.previewFullContent ? 'full' : null,
      params.feedFormat ? JSON.stringify({ requestedFeedFormat: params.feedFormat }) : null,
    ]
  );

  await enqueueTask(env.FEED_EXPORT_QUEUE, '/run/export', {
    type: 'export',
    exportId: params.exportId,
    collectionId: params.collectionId,
    runId,
  });

  return runId;
}
/**
 * Enqueues a GMC comparison.
 *
 * Unlike imports and exports this writes no run row: the comparison's state
 * lives in its own manifest.json artifact, which is also what lets the status
 * endpoint work across App Engine instances without a table.
 */
export async function enqueueComparisonRun(params: {
  exportId: number;
  collectionId: number;
  comparisonId: string;
  userId?: number;
}): Promise<void> {
  await enqueueTask(env.FEED_COMPARE_QUEUE, '/run/compare', {
    type: 'compare',
    exportId: params.exportId,
    collectionId: params.collectionId,
    comparisonId: params.comparisonId,
    userId: params.userId,
  });
}

/**
 * Creates the feed_materialize_run row and enqueues the task. Returns the runId.
 *
 * Collection-scoped, so unlike imports and exports there is no row id: the
 * unit of work is the whole collection, and feed_collection_lock is what
 * serializes it against the materialize phase of any concurrent import run.
 */
export async function enqueueMaterializeRun(params: {
  collectionId: number;
  triggeredBy: MaterializeTriggeredBy;
  userId?: number;
}): Promise<string> {
  const runId = uuidv4();

  await argosPool.query(
    `INSERT INTO feed_materialize_run
       (run_id, data_collection_id, triggered_by, triggered_by_user_id, status)
     VALUES (?, ?, ?, ?, 'queued')`,
    [runId, params.collectionId, params.triggeredBy, params.userId ?? null]
  );

  await enqueueTask(env.FEED_MATERIALIZE_QUEUE, '/run/materialize', {
    type: 'materialize',
    collectionId: params.collectionId,
    runId,
  });

  return runId;
}
