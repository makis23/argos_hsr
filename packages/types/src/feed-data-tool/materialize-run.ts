// packages/types/src/feed-data-tool/materialize-run.ts

// A standalone rebuild of a collection's data view, run on the worker under
// Cloud Tasks rather than inside an API request.
//
// Collection-scoped: unlike an import or export run there is no row id, because
// materialize merges every import in the collection in one pass.

export type MaterializeRunTriggeredBy = 'manual' | 'scheduled';

export type MaterializeRunStatus =
  | 'queued'
  | 'running'
  | 'success'
  | 'failed'
  | 'abandoned';

/** The merge phase underneath the run's overall status. */
export type MaterializePhaseStatus =
  | 'pending'
  | 'waiting_for_lock'
  | 'running'
  | 'success'
  | 'failed';

/** Row shape returned by GET /collections/:collectionId/materialize-runs. */
export interface MaterializeRunRow {
  run_id: string;
  triggered_by: MaterializeRunTriggeredBy;
  status: MaterializeRunStatus;
  started_at: string | null;
  finished_at: string | null;
  total_duration_ms: number | null;
  materialize_status: MaterializePhaseStatus;
  /** How long the run waited on feed_collection_lock before merging. */
  materialize_wait_ms: number | null;
  error_category: 'retryable' | 'permanent' | null;
  error_preview: string | null;
}

/** What the pipeline records on the run row for the detail drawer. */
export interface MaterializeRunMetrics {
  rowsMaterialized?: number;
  rowsUnchangedByHash?: number;
  rowsDeletedFromView?: number;
  totalUnifiedRows?: number;
  materializeSkipped?: boolean;
  materializeBuckets?: number;
  collectionFingerprint?: string | null;
}

/** Shape returned by GET /materialize-runs/:runId. */
export interface MaterializeRunDetail extends MaterializeRunRow {
  data_collection_id: number;
  triggered_by_user_id: number | null;
  worker_instance_id: string | null;
  materialize_started_at: string | null;
  materialize_finished_at: string | null;
  materialize_error: string | null;
  created_at: string;
  metrics: MaterializeRunMetrics | null;
}

/**
 * Response from POST /collections/:collectionId/data-view/materialize.
 * `collapsed` means a rebuild was already pending and `runId` is that run —
 * repeated saves do not stack rebuilds.
 */
export interface MaterializeTriggerResponse {
  enqueued: boolean;
  runId?: string;
  collapsed?: boolean;
}
