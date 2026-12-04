// apps/client/src/modules/dev-tools/feed-data-tool/components/ImportRunsTable.tsx

// Â§9.5 — Import Runs timeline. Row click opens the RunDetailDrawer.

import React from 'react';
import { CheckCircle2, XCircle, Loader2, CircleDashed, Clock3, Ban, Hourglass } from 'lucide-react';
import { Badge, WithTooltip } from '@/components/ui';
import type { ImportRunRow } from '@argos/types';

/** Why a hosted SFTP import run ended without reading a file. */
const SKIPPED_REASONS: Record<NonNullable<ImportRunRow['skipped']>, string> = {
  waiting_for_upload: 'Waiting for the first upload',
  unchanged_upload: 'No new upload since the last run',
};


export function runStatusIcon(status: string): React.ReactNode {
  switch (status) {
    case 'success': return <CheckCircle2 className="w-4 h-4 text-icon-success" strokeWidth={1.3} />;
    case 'failed': return <XCircle className="w-4 h-4 text-icon-error" strokeWidth={1.3} />;
    case 'running':
    case 'waiting_for_lock': return <Loader2 className="w-4 h-4 animate-spin text-icon-primary" strokeWidth={1.3} />;
    case 'queued':
    case 'pending': return <Clock3 className="w-4 h-4 text-icon-inactive" strokeWidth={1.3} />;
    case 'abandoned': return <Ban className="w-4 h-4 text-icon-inactive" strokeWidth={1.3} />;
    default: return <CircleDashed className="w-4 h-4 text-icon-inactive" strokeWidth={1.3} />;
  }
}

export function formatRunDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * Shown while an import run is suspended between checks: its source (a Shopify
 * bulk operation) is still working, and the run checks back on its own.
 */
export function sourceWaitBadge(reason: string | null | undefined): React.ReactNode {
  if (!reason) return null;
  return (
    <span
      title={reason}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-body-xs font-inter
        bg-container-info-muted dark:bg-container-info-muted-dark
        text-text-info dark:text-text-info-dark"
    >
      <Hourglass className="w-3 h-3" strokeWidth={1.3} />
      waiting on source
    </span>
  );
}

/**
 * Shown when an import had to queue behind another bulk operation on the same
 * Shopify shop. Shopify allows one per app+shop, so two imports on one store
 * take turns — this is the run saying "I waited my turn", not a problem.
 */
export function shopQueueBadge(waitMs: number | null | undefined): React.ReactNode {
  if (waitMs === null || waitMs === undefined || waitMs < 1000) return null;
  return (
    <span
      title={`Shopify allows one bulk operation per shop. This import waited ${formatRunDuration(waitMs)} for another import on the same store to finish before starting its own.`}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-body-xs font-inter
        bg-container-info-muted dark:bg-container-info-muted-dark
        text-text-info dark:text-text-info-dark"
    >
      <Hourglass className="w-3 h-3" strokeWidth={1.3} />
      queued {formatRunDuration(waitMs)}
    </span>
  );
}

export function triggeredByBadge(triggeredBy: string): React.ReactNode {
  const styles: Record<string, string> = {
    scheduled: 'bg-container-grey dark:bg-container-grey-dark text-text-subtitle dark:text-text-subtitle-dark',
    manual: 'bg-container-info-muted dark:bg-container-info-muted-dark text-text-info dark:text-text-info-dark',
    manual_test: 'bg-container-warning-muted dark:bg-container-warning-muted-dark text-text-warning dark:text-text-warning-dark',
    manual_force_full: 'bg-container-warning-muted dark:bg-container-warning-muted-dark text-text-warning dark:text-text-warning-dark',
  };
  const labels: Record<string, string> = {
    scheduled: 'scheduled',
    manual: 'manual',
    manual_test: 'test',
    manual_force_full: 'force full',
  };
  return (
    <span className={`px-1.5 py-0.5 rounded text-body-xs font-inter ${styles[triggeredBy] ?? styles.scheduled}`}>
      {labels[triggeredBy] ?? triggeredBy}
    </span>
  );
}

interface ImportRunsTableProps {
  runs: ImportRunRow[];
  loading: boolean;
  onSelectRun: (runId: string) => void;
}

const ImportRunsTable: React.FC<ImportRunsTableProps> = ({ runs, loading, onSelectRun }) => {
  const th = 'px-3 py-2 text-body-xs font-inter font-medium text-text-caption dark:text-text-caption-dark text-left';
  const td = 'px-3 py-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark';

  if (loading) {
    return <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} /></div>;
  }
  if (runs.length === 0) {
    return <p className="text-body-sm font-inter text-text-caption dark:text-text-caption-dark py-6 text-center">No import runs yet.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-divider dark:border-divider-dark">
            <th className={th}>Run</th>
            <th className={th}>Import</th>
            <th className={th}>Source</th>
            <th className={th}>Trigger</th>
            <th className={th}>Started</th>
            <th className={th}>Import → Materialize</th>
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
              <td className={td}>{run.import_name ?? `#${run.import_id}`}</td>
              <td className={`${td} uppercase text-body-xs text-text-subtitle dark:text-text-subtitle-dark`}>{run.source ?? '—'}</td>
              <td className={td}>{triggeredByBadge(run.triggered_by)}</td>
              <td className={`${td} whitespace-nowrap`}>
                {run.started_at ? new Date(run.started_at).toLocaleString() : '—'}
              </td>
              <td className={td}>
                {run.skipped ? (
                  <WithTooltip content={SKIPPED_REASONS[run.skipped]}>
                    <span tabIndex={0}>
                      <Badge variant="neutral" icon={null}>Skipped</Badge>
                    </span>
                  </WithTooltip>
                ) : (
                <span className="inline-flex items-center gap-1.5">
                  {runStatusIcon(run.import_status)}
                  {sourceWaitBadge(run.source_wait_reason)}
                  {shopQueueBadge(run.shop_bulk_wait_ms)}
                  <span className="text-text-inactive dark:text-text-inactive-dark">→</span>
                  {runStatusIcon(run.materialize_status)}
                  {run.materialize_wait_ms !== null && run.materialize_wait_ms > 2000 && (
                    <span className="text-body-xs text-text-caption dark:text-text-caption-dark">
                      waited {formatRunDuration(run.materialize_wait_ms)}
                    </span>
                  )}
                </span>
                )}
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

export default ImportRunsTable;