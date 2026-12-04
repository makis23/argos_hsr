// apps/client/src/modules/dev-tools/feed-data-tool/components/RunDetailDrawer.tsx

// Â§9.5 — slide-over drawer with full per-phase run detail. Handles all three
// run kinds; fetches GET /import-runs/:runId, /export-runs/:runId or
// /materialize-runs/:runId.

import React, { useState, useEffect, useCallback } from 'react';
import { X, Loader2 } from 'lucide-react';
import env from '@/config/env';
import { runStatusIcon, formatRunDuration } from './ImportRunsTable';
import TestRunPreviewButton from './TestRunPreviewButton';

interface RunDetailDrawerProps {
  kind: 'import' | 'export' | 'materialize';
  runId: string;
  onClose: () => void;
  /** Export drawers: jump to the materialize (import) run that fed this push. */
  onJumpToImportRun?: (importRunId: string) => void;
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 border-b border-divider dark:border-divider-dark">
    <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark shrink-0">{label}</span>
    <span className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark text-right break-all">{children}</span>
  </div>
);

const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h4 className="text-body-sm font-medium font-inter text-text-primary dark:text-text-primary-dark mt-4 mb-1">{children}</h4>
);

const RunDetailDrawer: React.FC<RunDetailDrawerProps> = ({ kind, runId, onClose, onJumpToImportRun }) => {
  const [run, setRun] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/${kind}-runs/${runId}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      setRun(json.success ? json.data : null);
    } catch (e) {
      console.error('Failed to fetch run detail:', e);
      setRun(null);
    } finally {
      setLoading(false);
    }
  }, [kind, runId]);

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  const metrics = run?.metrics && typeof run.metrics === 'object' ? run.metrics : {};

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-40" onClick={onClose} />
      <div className="fixed right-0 top-0 h-full w-full max-w-md z-50 bg-ui-background dark:bg-ui-background-dark
        border-l border-border dark:border-border-dark shadow-xl overflow-y-auto p-5">

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            {run && runStatusIcon(run.status)}
            <h3 className="text-heading-md font-medium font-inter text-text-primary dark:text-text-primary-dark">
              {kind === 'import' ? 'Import run' : kind === 'export' ? 'Export run' : 'Process run'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" strokeWidth={1.3} />
          </button>
        </div>

        {loading && (
          <div className="flex justify-center py-10">
            <Loader2 className="w-5 h-5 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
          </div>
        )}

        {!loading && !run && (
          <p className="text-body-sm font-inter text-text-caption dark:text-text-caption-dark">Run not found.</p>
        )}

        {!loading && run && (
          <div>
            <Field label="Run ID"><span className="font-mono text-body-xs">{run.run_id}</span></Field>
            {kind !== 'materialize' && (
              <>
                <Field label={kind === 'import' ? 'Import' : 'Export'}>
                  {kind === 'import' ? (run.import_name ?? run.import_id) : (run.export_name ?? run.export_id)}
                </Field>
                <Field label={kind === 'import' ? 'Source' : 'Destination'}>
                  <span className="uppercase text-body-xs">{kind === 'import' ? run.source : run.destination}</span>
                </Field>
              </>
            )}
            <Field label="Triggered by">{run.triggered_by}{run.triggered_by_user_id ? ` (user ${run.triggered_by_user_id})` : ''}</Field>
            <Field label="Started">{run.started_at ? new Date(run.started_at).toLocaleString() : '—'}</Field>
            <Field label="Finished">{run.finished_at ? new Date(run.finished_at).toLocaleString() : '—'}</Field>
            <Field label="Total duration">{formatRunDuration(run.total_duration_ms)}</Field>
            {run.error_category && <Field label="Error category">{run.error_category}</Field>}

            {kind === 'import' && (
              <>
                <SectionTitle>Import phase</SectionTitle>
                <Field label="Status"><span className="inline-flex items-center gap-1.5">{runStatusIcon(run.import_status)} {run.import_status}</span></Field>
                {run.status === 'queued' && run.import_status === 'running' && metrics.sourceWaitReason && (
                  <Field label="Waiting on source">
                    <span className="inline-flex flex-col gap-0.5">
                      <span className="text-body-xs">{metrics.sourceWaitReason}</span>
                      <span className="text-body-xs text-text-caption dark:text-text-caption-dark">
                        The run checks back on its own
                        {typeof metrics.sourceContinuations === 'number'
                          ? ` (checked ${metrics.sourceContinuations} time${metrics.sourceContinuations === 1 ? '' : 's'} so far)`
                          : ''}
                        . The view keeps its current data until the import finishes.
                      </span>
                    </span>
                  </Field>
                )}
                <Field label="Rows fetched">{metrics.rowsFetched?.toLocaleString() ?? '—'}</Field>
                <Field label="Rows staged">{metrics.rowsStaged?.toLocaleString() ?? '—'}</Field>
                {(metrics.shopBulkOperationId || run.source_operation_id) && (
                  <Field label="Shopify bulk operation">
                    <span className="inline-flex flex-col gap-0.5 items-end">
                      <span className="font-mono text-body-xs">
                        {String(metrics.shopBulkOperationId ?? run.source_operation_id).split('/').pop()}
                      </span>
                      {metrics.shopBulkStatus && (
                        <span className="text-body-xs text-text-caption dark:text-text-caption-dark">
                          {String(metrics.shopBulkStatus).toLowerCase()}
                          {typeof metrics.shopBulkObjectCount === 'number'
                            ? ` · ${metrics.shopBulkObjectCount.toLocaleString()} objects`
                            : ''}
                          {metrics.shopBulkSubmittedAt
                            ? ` · submitted ${new Date(metrics.shopBulkSubmittedAt).toLocaleString()}`
                            : ''}
                        </span>
                      )}
                    </span>
                  </Field>
                )}
                {typeof metrics.shopBulkWaitMs === 'number' && (
                  <Field label="Shopify queue wait">
                    <span className="inline-flex flex-col gap-0.5">
                      <span>{formatRunDuration(metrics.shopBulkWaitMs)}</span>
                      <span className="text-body-xs text-text-caption dark:text-text-caption-dark">
                        Shopify allows one bulk operation per shop — this import waited for another
                        one on the same store to finish
                        {metrics.shopBulkCancelledStaleOperation
                          ? ', then cancelled one that nothing would read'
                          : ''}
                        .
                      </span>
                    </span>
                  </Field>
                )}
                {run.import_error && <Field label="Error"><span className="text-text-error dark:text-text-error-dark text-body-xs">{run.import_error}</span></Field>}

                <SectionTitle>Materialize phase</SectionTitle>
                <Field label="Status"><span className="inline-flex items-center gap-1.5">{runStatusIcon(run.materialize_status)} {run.materialize_status}</span></Field>
                <Field label="Lock wait">{run.materialize_wait_ms !== null ? formatRunDuration(run.materialize_wait_ms) : '—'}</Field>
                <Field label="Rows materialized">{metrics.rowsMaterialized?.toLocaleString() ?? '—'}</Field>
                <Field label="Unchanged by hash">{metrics.rowsUnchangedByHash?.toLocaleString() ?? '—'}</Field>
                <Field label="Removed from view">{metrics.rowsDeletedFromView?.toLocaleString() ?? '—'}</Field>
                <Field label="Total unified rows">{metrics.totalUnifiedRows?.toLocaleString() ?? '—'}</Field>
                {run.materialize_error && <Field label="Error"><span className="text-text-error dark:text-text-error-dark text-body-xs">{run.materialize_error}</span></Field>}
              </>
            )}

            {kind === 'materialize' && (
              <>
                <SectionTitle>Process phase</SectionTitle>
                <Field label="Status"><span className="inline-flex items-center gap-1.5">{runStatusIcon(run.materialize_status)} {run.materialize_status}</span></Field>
                <Field label="Lock wait">{run.materialize_wait_ms !== null ? formatRunDuration(run.materialize_wait_ms) : '—'}</Field>
                <Field label="Rows materialized">{metrics.rowsMaterialized?.toLocaleString() ?? '—'}</Field>
                <Field label="Unchanged by hash">{metrics.rowsUnchangedByHash?.toLocaleString() ?? '—'}</Field>
                <Field label="Removed from view">{metrics.rowsDeletedFromView?.toLocaleString() ?? '—'}</Field>
                <Field label="Total unified rows">{metrics.totalUnifiedRows?.toLocaleString() ?? '—'}</Field>
                {run.materialize_error && <Field label="Error"><span className="text-text-error dark:text-text-error-dark text-body-xs">{run.materialize_error}</span></Field>}
              </>
            )}

            {kind === 'export' && (
              <>
                <SectionTitle>Push</SectionTitle>
                <Field label="Mode">{run.push_mode ?? '—'}</Field>
                <Field label="Rows evaluated">{run.rows_evaluated?.toLocaleString() ?? '—'}</Field>
                <Field label="Upserted">{run.rows_upserted?.toLocaleString() ?? '—'}</Field>
                <Field label="Deleted">{run.rows_deleted?.toLocaleString() ?? '—'}</Field>
                <Field label="Unchanged">{run.rows_unchanged?.toLocaleString() ?? '—'}</Field>
                <Field label="Excluded by transformers">{metrics.rowsExcludedByTransformers?.toLocaleString() ?? '—'}</Field>


                <Field label="Transformers applied">{metrics.transformersApplied ?? '—'}</Field>



<Field label="Transformers applied">
  {metrics.transformersApplied !== undefined && metrics.transformersLoaded !== undefined
    ? `${metrics.transformersApplied} of ${metrics.transformersLoaded}`
    : metrics.transformersApplied ?? metrics.transformersLoaded ?? '—'}
</Field>
{Array.isArray(metrics.transformerMatchCounts) && metrics.transformerMatchCounts.length > 0 && (
  <div className="mt-1 space-y-0.5">
    {metrics.transformerMatchCounts.map((t: { id: number; name: string | null; rowsMatched: number }) => (
      <div
        key={t.id}
        className="flex items-center justify-between text-body-xs font-inter pl-3"
      >
        <span
          className={
            t.rowsMatched > 0
              ? 'text-text-subtitle dark:text-text-subtitle-dark truncate'
              : 'text-text-caption dark:text-text-caption-dark truncate'
          }
        >
          {t.name || `Transformer #${t.id}`}
        </span>
        <span
          className={
            t.rowsMatched > 0
              ? 'text-text-primary dark:text-text-primary-dark font-mono flex-shrink-0 ml-2'
              : 'text-text-caption dark:text-text-caption-dark font-mono flex-shrink-0 ml-2'
          }
        >
          {t.rowsMatched.toLocaleString()} row{t.rowsMatched === 1 ? '' : 's'}
        </span>
      </div>
    ))}
  </div>
)}



                {run.source_materialize_run_id && (
                  <Field label="Data from materialize run">
                    <button
                      type="button"
                      onClick={() => onJumpToImportRun?.(run.source_materialize_run_id)}
                      className="font-mono text-body-xs text-text-info dark:text-text-info-dark hover:underline"
                    >
                      {run.source_materialize_run_id.slice(0, 8)}
                    </button>
                  </Field>
                )}
                {run.error && <Field label="Error"><span className="text-text-error dark:text-text-error-dark text-body-xs">{run.error}</span></Field>}

                {Array.isArray(metrics.perRowErrors) && metrics.perRowErrors.length > 0 && (
                  <>
                    <SectionTitle>Per-row errors ({metrics.perRowErrorCount ?? metrics.perRowErrors.length})</SectionTitle>
                    <div className="space-y-1 max-h-56 overflow-y-auto">
                      {metrics.perRowErrors.map((e: any, i: number) => (
                        <p key={i} className="text-body-xs font-inter text-text-error dark:text-text-error-dark break-all">
                          <span className="font-mono">{e.unifiedRowKey}</span>: {e.error}
                        </p>
                      ))}
                    </div>
                  </>
                )}

                {run.triggered_by === 'manual_test' && (run.test_run_preview_gcs_path || run.push_mode === 'full') && (
                  <div className="mt-4">
                    <TestRunPreviewButton runId={run.run_id} pushMode={run.push_mode} hasPreview={!!run.test_run_preview_gcs_path} />
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
};

export default RunDetailDrawer;
