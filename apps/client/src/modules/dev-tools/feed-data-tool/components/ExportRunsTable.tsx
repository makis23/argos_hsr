// apps/client/src/modules/dev-tools/feed-data-tool/components/ExportRunsTable.tsx

// Â§9.5 — Export Runs timeline. source_materialize_run_id is clickable and
// jumps to the corresponding import-run drawer.

import React from 'react';
import { Loader2 } from 'lucide-react';
import { runStatusIcon, formatRunDuration, triggeredByBadge } from './ImportRunsTable';
import TestRunPreviewButton from './TestRunPreviewButton';
import type { ExportRunRow } from '@argos/types';


interface ExportRunsTableProps {
  runs: ExportRunRow[];
  loading: boolean;
  onSelectRun: (runId: string) => void;
  onJumpToImportRun: (importRunId: string) => void;
}

const ExportRunsTable: React.FC<ExportRunsTableProps> = ({
  runs,
  loading,
  onSelectRun,
  onJumpToImportRun,
}) => {
  const th = 'px-3 py-2 text-body-xs font-inter font-medium text-text-caption dark:text-text-caption-dark text-left';
  const td = 'px-3 py-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark';

  if (loading) {
    return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} /></div>;
  }
  if (runs.length === 0) {
    return <p className="text-body-sm font-inter text-text-caption dark:text-text-caption-dark py-6 text-center">No export runs yet.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-divider dark:border-divider-dark">
            <th className={th}>Run</th>
            <th className={th}>Export</th>
            <th className={th}>Destination</th>
            <th className={th}>Trigger</th>
            <th className={th}>Started</th>
            <th className={th}>Status</th>
            <th className={th}>Mode</th>
            <th className={th}>Upserted</th>
            <th className={th}>Deleted</th>
            <th className={th}>Unchanged</th>
            <th className={th}>Duration</th>
            <th className={th}>Data from</th>
            <th className={th}>Error</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr
              key={run.run_id}
              onClick={() => onSelectRun(run.run_id)}
              className="border-b border-divider dark:border-divider-dark cursor-pointer
                hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
            >
              <td className={`${td} font-mono text-body-xs`}>{run.run_id.slice(0, 8)}</td>
              <td className={td}>{run.export_name ?? `#${run.export_id}`}</td>
              <td className={`${td} uppercase text-body-xs text-text-subtitle dark:text-text-subtitle-dark`}>{run.destination ?? '—'}</td>
              <td className={td}>
                <span className="inline-flex items-center gap-1.5">
                  {triggeredByBadge(run.triggered_by)}
                  {run.triggered_by === 'manual_test' && (run.test_run_preview_gcs_path || run.push_mode === 'full') && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <TestRunPreviewButton runId={run.run_id} pushMode={run.push_mode} hasPreview={!!run.test_run_preview_gcs_path} />
                    </span>
                  )}
                </span>
              </td>
              <td className={`${td} whitespace-nowrap`}>
                {run.started_at ? new Date(run.started_at).toLocaleString() : '—'}
              </td>
              <td className={td}>{runStatusIcon(run.status)}</td>
              <td className={`${td} text-body-xs`}>{run.push_mode ?? '—'}</td>
              <td className={td}>{run.rows_upserted?.toLocaleString() ?? '—'}</td>
              <td className={td}>{run.rows_deleted?.toLocaleString() ?? '—'}</td>
              <td className={td}>{run.rows_unchanged?.toLocaleString() ?? '—'}</td>
              <td className={`${td} whitespace-nowrap`}>{formatRunDuration(run.total_duration_ms)}</td>
              <td className={td}>
                {run.source_materialize_run_id ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToImportRun(run.source_materialize_run_id!);
                    }}
                    className="font-mono text-body-xs text-text-info dark:text-text-info-dark hover:underline"
                  >
                    {run.source_materialize_run_id.slice(0, 8)}
                  </button>
                ) : '—'}
              </td>
              <td className={`${td} max-w-[220px]`}>
                {run.error_preview
                  ? <span className="text-text-error dark:text-text-error-dark text-body-xs truncate block" title={run.error_preview}>{run.error_preview}</span>
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default ExportRunsTable;