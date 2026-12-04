// apps/client/src/modules/dev-tools/feed-data-tool/components/MaterializeRunsTable.tsx

// Process Runs timeline — standalone view rebuilds, triggered by saving a
// data-view config. Collection-scoped, so there is no row column: every run
// covers the whole collection.

import React from 'react';
import { Loader2 } from 'lucide-react';
import type { MaterializeRunRow } from '@argos/types';
import { runStatusIcon, formatRunDuration, triggeredByBadge } from './ImportRunsTable';

interface MaterializeRunsTableProps {
  runs: MaterializeRunRow[];
  loading: boolean;
  onSelectRun: (runId: string) => void;
}

const MaterializeRunsTable: React.FC<MaterializeRunsTableProps> = ({ runs, loading, onSelectRun }) => {
  const th = 'px-3 py-2 text-body-xs font-inter font-medium text-text-caption dark:text-text-caption-dark text-left';
  const td = 'px-3 py-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark';

  if (loading) {
    return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} /></div>;
  }
  if (runs.length === 0) {
    return <p className="text-body-sm font-inter text-text-caption dark:text-text-caption-dark py-6 text-center">No process runs yet.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-divider dark:border-divider-dark">
            <th className={th}>Run</th>
            <th className={th}>Trigger</th>
            <th className={th}>Started</th>
            <th className={th}>Process</th>
            <th className={th}>Duration</th>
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
              <td className={td}>{triggeredByBadge(run.triggered_by)}</td>
              <td className={`${td} whitespace-nowrap`}>
                {run.started_at ? new Date(run.started_at).toLocaleString() : '—'}
              </td>
              <td className={td}>
                <span className="inline-flex items-center gap-1.5">
                  {runStatusIcon(run.materialize_status)}
                  {run.materialize_wait_ms !== null && run.materialize_wait_ms > 2000 && (
                    <span className="text-body-xs text-text-caption dark:text-text-caption-dark">
                      waited {formatRunDuration(run.materialize_wait_ms)}
                    </span>
                  )}
                </span>
              </td>
              <td className={`${td} whitespace-nowrap`}>{formatRunDuration(run.total_duration_ms)}</td>
              <td className={`${td} max-w-[240px]`}>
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

export default MaterializeRunsTable;
