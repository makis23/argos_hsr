// apps/client/src/modules/dev-tools/feed-data-tool/components/RunsTab.tsx

// Â§9.5 — new collection tab: two stacked timelines (Import Runs, Export
// Runs) with filters, auto-refresh while runs are active, and the detail
// drawer. Export rows can jump to the import run that fed them.

import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCcw, Upload, Download, Database } from 'lucide-react';
import env from '@/config/env';
import ImportRunsTable from './ImportRunsTable';
import ExportRunsTable from './ExportRunsTable';
import MaterializeRunsTable from './MaterializeRunsTable';
import RunDetailDrawer from './RunDetailDrawer';
import type { MaterializeRunRow, ImportRunRow, ExportRunRow } from '@argos/types';

interface RunsTabProps {
  collectionId: number;
}

const STATUS_OPTIONS = ['', 'success', 'failed', 'running', 'queued', 'abandoned', 'skipped_no_data', 'skipped_unchanged'];
const TRIGGER_OPTIONS = ['', 'scheduled', 'manual', 'manual_test', 'manual_force_full'];

const RunsTab: React.FC<RunsTabProps> = ({ collectionId }) => {
  const [importRuns, setImportRuns] = useState<ImportRunRow[]>([]);
  const [exportRuns, setExportRuns] = useState<ExportRunRow[]>([]);
  const [materializeRuns, setMaterializeRuns] = useState<MaterializeRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [triggeredBy, setTriggeredBy] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [drawer, setDrawer] = useState<{ kind: 'import' | 'export' | 'materialize'; runId: string } | null>(null);

  const buildQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (triggeredBy) params.set('triggeredBy', triggeredBy);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, [status, triggeredBy, from, to]);

  const fetchRuns = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const base = `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}`;
      const [importsRes, exportsRes, materializesRes] = await Promise.all([
        fetch(`${base}/import-runs${buildQuery()}`, { credentials: 'include' }),
        fetch(`${base}/export-runs${buildQuery()}`, { credentials: 'include' }),
        fetch(`${base}/materialize-runs${buildQuery()}`, { credentials: 'include' }),
      ]);
      const importsJson = await importsRes.json();
      const exportsJson = await exportsRes.json();
      const materializesJson = await materializesRes.json();
      if (importsJson.success) setImportRuns(importsJson.data);
      if (exportsJson.success) setExportRuns(exportsJson.data);
      if (materializesJson.success) setMaterializeRuns(materializesJson.data);
    } catch (e) {
      console.error('Failed to fetch runs:', e);
    } finally {
      setLoading(false);
    }
  }, [collectionId, buildQuery]);

  useEffect(() => { fetchRuns(true); }, [fetchRuns]);

  // Auto-refresh every 10s while any run is in flight.
  useEffect(() => {
    const active = [...importRuns, ...exportRuns, ...materializeRuns].some(r => r.status === 'running' || r.status === 'queued');
    if (!active) return;
    const timer = setInterval(() => fetchRuns(false), 10_000);
    return () => clearInterval(timer);
  }, [importRuns, exportRuns, materializeRuns, fetchRuns]);

  const selectClasses = `bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
    rounded-md px-2 py-1 text-body-xs font-inter text-text-primary dark:text-text-primary-dark
    focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark`;

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex items-center gap-2 flex-wrap">
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectClasses}>
          {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s || 'All statuses'}</option>)}
        </select>
        <select value={triggeredBy} onChange={(e) => setTriggeredBy(e.target.value)} className={selectClasses}>
          {TRIGGER_OPTIONS.map(t => <option key={t} value={t}>{t ? t.replace(/_/g, ' ') : 'All triggers'}</option>)}
        </select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={selectClasses} aria-label="From date" />
        <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={selectClasses} aria-label="To date" />
        <button
          type="button"
          onClick={() => fetchRuns(true)}
          className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors"
          aria-label="Refresh runs"
        >
          <RefreshCcw className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
        </button>
      </div>

      {/* Import Runs */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Upload className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
          <h3 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Import Runs</h3>
        </div>
        <ImportRunsTable
          runs={importRuns}
          loading={loading}
          onSelectRun={(runId) => setDrawer({ kind: 'import', runId })}
        />
      </div>

      {/* Process Runs — standalone view rebuilds after a config change. An
          import's own rebuild is reported on its import run, not here. */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Database className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
          <h3 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Process Runs</h3>
        </div>
        <MaterializeRunsTable
          runs={materializeRuns}
          loading={loading}
          onSelectRun={(runId) => setDrawer({ kind: 'materialize', runId })}
        />
      </div>

      {/* Export Runs */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Download className="w-4 h-4 text-icon-primary" strokeWidth={1.3} />
          <h3 className="text-body-md font-medium font-inter text-text-primary dark:text-text-primary-dark">Export Runs</h3>
        </div>
        <ExportRunsTable
          runs={exportRuns}
          loading={loading}
          onSelectRun={(runId) => setDrawer({ kind: 'export', runId })}
          onJumpToImportRun={(runId) => setDrawer({ kind: 'import', runId })}
        />
      </div>

      {drawer && (
        <RunDetailDrawer
          kind={drawer.kind}
          runId={drawer.runId}
          onClose={() => setDrawer(null)}
          onJumpToImportRun={(runId) => setDrawer({ kind: 'import', runId })}
        />
      )}
    </div>
  );
};

export default RunsTab;