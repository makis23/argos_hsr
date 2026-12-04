// apps/client/src/modules/dev-tools/alerts-manager/screens/AlertsOverview.tsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, ArrowUp, ArrowDown, ArrowUpDown, CheckCircle2, ChevronDown, AlertCircle, XCircle } from 'lucide-react';
import type { CheckDataSource, CheckSummary } from '@argos/types';
import { AlertRunModal } from '../components/AlertRunModal';
import { alertsManagerApi } from '../api';
import { DATA_SOURCE_LABEL, formatUtc, runOutcomeLabel, scheduleLabel, scheduleSortKey } from '../format';

type SortKey = 'name' | 'schedule' | 'status' | 'lastRun';
type SortDir = 'asc' | 'desc';
type StatusFilter = 'all' | 'active' | 'stopped';
type SourceFilter = 'all' | CheckDataSource;

export interface AlertsOverviewProps {
  onSelectAlert: (checkId: string) => void;
}

const TH_TEXT = 'text-[11px] font-semibold font-inter text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-[0.5px] whitespace-nowrap';

const DELIVERY_BADGE: Record<CheckSummary['deliveryMode'], string> = {
  off: 'Off',
  test: 'Test',
  uat: 'UAT',
  live: 'Live',
};

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (active) {
    return dir === 'asc'
      ? <ArrowUp size={11} className="text-brand-primary flex-shrink-0" />
      : <ArrowDown size={11} className="text-brand-primary flex-shrink-0" />;
  }
  return <ArrowUpDown size={11} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />;
}

export function Toggle({ enabled, onClick, disabled = false }: { enabled: boolean; onClick: (e: React.MouseEvent) => void; disabled?: boolean }) {
  return (
    <div
      role="switch"
      aria-checked={enabled}
      aria-disabled={disabled}
      onClick={onClick}
      className={`relative w-9 h-5 rounded-full transition-colors duration-200 flex-shrink-0 ${
        disabled ? 'cursor-not-allowed' : 'cursor-pointer'
      } ${enabled ? 'bg-brand-primary' : 'bg-border dark:bg-border-dark'}`}
    >
      <div
        className={`absolute top-[2px] w-4 h-4 rounded-full bg-white dark:bg-gray-100 shadow-sm transition-all duration-200 ${
          enabled ? 'left-[18px]' : 'left-[2px]'
        }`}
      />
    </div>
  );
}

export function AlertsOverview({ onSelectAlert }: AlertsOverviewProps) {
  const [checks, setChecks] = useState<CheckSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [modalCheck, setModalCheck] = useState<CheckSummary | null>(null);

  const load = useCallback(async () => {
    try {
      setChecks(await alertsManagerApi.listChecks());
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  const filtered = useMemo(() => {
    let result = checks;
    if (search.trim()) {
      const term = search.toLowerCase();
      result = result.filter(c => c.name.toLowerCase().includes(term));
    }
    if (statusFilter === 'active') result = result.filter(c => c.enabled);
    if (statusFilter === 'stopped') result = result.filter(c => !c.enabled);
    if (sourceFilter !== 'all') result = result.filter(c => c.dataSource === sourceFilter);

    if (sortKey) {
      result = [...result].sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'name') cmp = a.name.localeCompare(b.name);
        else if (sortKey === 'schedule') cmp = scheduleSortKey(a.schedule).localeCompare(scheduleSortKey(b.schedule));
        else if (sortKey === 'status') cmp = a.enabled === b.enabled ? 0 : a.enabled ? -1 : 1;
        else if (sortKey === 'lastRun') cmp = (a.lastRun?.startedAt ?? '').localeCompare(b.lastRun?.startedAt ?? '');
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return result;
  }, [checks, search, statusFilter, sourceFilter, sortKey, sortDir]);

  async function toggleEnabled(check: CheckSummary, e: React.MouseEvent) {
    e.stopPropagation();
    if (pending.has(check.id)) return;
    setPending(prev => new Set(prev).add(check.id));
    setChecks(prev => prev.map(c => (c.id === check.id ? { ...c, enabled: !c.enabled } : c)));
    try {
      const updated = await alertsManagerApi.updateCheck(check.id, { enabled: !check.enabled });
      setChecks(prev => prev.map(c => (c.id === check.id ? updated : c)));
    } catch (err: any) {
      setChecks(prev => prev.map(c => (c.id === check.id ? check : c)));
      setError(err.message);
    } finally {
      setPending(prev => {
        const next = new Set(prev);
        next.delete(check.id);
        return next;
      });
    }
  }

  return (
    <div className="p-10">

      <h1 className="text-xl font-semibold text-text-primary dark:text-text-primary-dark font-inter">
        Alerts Management
      </h1>
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1.5">
        Checks that run on schedule, record issues and, when enabled, post them to Slack.
      </p>

      {error && (
        <div className="mt-4 px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 border border-brand-error/20 dark:border-brand-error-dark/20 rounded-lg flex items-center gap-2">
          <AlertCircle size={15} strokeWidth={2} className="text-brand-error dark:text-brand-error-dark flex-shrink-0" />
          <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</span>
        </div>
      )}

      <div className="flex items-center gap-2 mt-6 mb-4">
        <div className="relative">
          <Search
            size={16}
            strokeWidth={1.5}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none"
          />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search alerts..."
            className="w-72 h-9 pl-9 pr-3 border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
          />
        </div>

        <div className="relative">
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as StatusFilter)}
            className="h-9 w-32 pl-3 pr-8 appearance-none border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark bg-ui-background dark:bg-ui-background-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="stopped">Stopped</option>
          </select>
          <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
        </div>

        <div className="relative">
          <select
            value={sourceFilter}
            onChange={e => setSourceFilter(e.target.value as SourceFilter)}
            className="h-9 w-48 pl-3 pr-8 appearance-none border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark bg-ui-background dark:bg-ui-background-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
          >
            <option value="all">All Sources</option>
            {(Object.keys(DATA_SOURCE_LABEL) as CheckDataSource[]).map(source => (
              <option key={source} value={source}>{DATA_SOURCE_LABEL[source]}</option>
            ))}
          </select>
          <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
        </div>
      </div>

      <div className="bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg overflow-y-auto max-h-[calc(100vh-280px)]">
        <table className="w-full">
          <thead>
            <tr className="bg-ui-sidebar dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark h-10 sticky top-0 z-10">
              <th className="text-left">
                <button onClick={() => handleSort('name')} className={`${TH_TEXT} h-10 px-4 flex items-center gap-1 hover:text-text-primary dark:hover:text-text-primary-dark transition-colors`}>
                  Alert Name
                  <SortIcon active={sortKey === 'name'} dir={sortDir} />
                </button>
              </th>
              <th className={`${TH_TEXT} px-4 text-left`}>Data Source</th>
              <th className="text-left">
                <button onClick={() => handleSort('schedule')} className={`${TH_TEXT} h-10 px-4 flex items-center gap-1 hover:text-text-primary dark:hover:text-text-primary-dark transition-colors`}>
                  Schedule
                  <SortIcon active={sortKey === 'schedule'} dir={sortDir} />
                </button>
              </th>
              <th className="text-left">
                <button onClick={() => handleSort('status')} className={`${TH_TEXT} h-10 px-4 flex items-center gap-1 hover:text-text-primary dark:hover:text-text-primary-dark transition-colors`}>
                  Status
                  <SortIcon active={sortKey === 'status'} dir={sortDir} />
                </button>
              </th>
              <th className="text-left">
                <button onClick={() => handleSort('lastRun')} className={`${TH_TEXT} h-10 px-4 flex items-center gap-1 hover:text-text-primary dark:hover:text-text-primary-dark transition-colors`}>
                  Last Run
                  <SortIcon active={sortKey === 'lastRun'} dir={sortDir} />
                </button>
              </th>
              <th className={`${TH_TEXT} px-4 text-left`}>Slack</th>
              <th className={`${TH_TEXT} px-4 text-left`}>Enabled</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(check => (
              <tr
                key={check.id}
                onClick={() => onSelectAlert(check.id)}
                className="h-12 bg-ui-background dark:bg-ui-background-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark cursor-pointer border-b border-divider dark:border-divider-dark transition-colors duration-150 last:border-b-0"
              >
                <td className="px-4">
                  <div className="flex items-center gap-2">
                    <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark whitespace-nowrap">
                      {check.name}
                    </span>
                    {!check.implemented && (
                      <span className="text-brand-warning dark:text-brand-warning-dark bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-body-xs font-inter rounded-md px-2 py-0.5 whitespace-nowrap">
                        No code on this server
                      </span>
                    )}
                  </div>
                </td>

                <td className="px-4">
                  <span className="bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap">
                    {DATA_SOURCE_LABEL[check.dataSource]}
                  </span>
                </td>

                <td className="px-4">
                  <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap">
                    {scheduleLabel(check.schedule)}
                  </span>
                </td>

                <td className="px-4">
                  {check.enabled ? (
                    <span className="text-brand-success dark:text-brand-success-dark bg-brand-success/10 dark:bg-brand-success-dark/10 text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap">
                      Active
                    </span>
                  ) : (
                    <span className="text-brand-error dark:text-brand-error-dark bg-brand-error/10 dark:bg-brand-error-dark/10 text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap">
                      Stopped
                    </span>
                  )}
                </td>

                <td className="px-4">
                  <p className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap">
                    {check.lastRun ? formatUtc(check.lastRun.startedAt) : 'Never'}
                  </p>
                  {check.lastRun && (
                    <div className="flex items-center gap-1 mt-0.5">
                      {check.lastRun.status === 'failed'
                        ? <XCircle size={11} className="text-brand-error dark:text-brand-error-dark flex-shrink-0" />
                        : <CheckCircle2 size={11} className="text-brand-success dark:text-brand-success-dark flex-shrink-0" />}
                      <button
                        onClick={e => { e.stopPropagation(); setModalCheck(check); }}
                        className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap hover:text-brand-primary hover:underline transition-colors"
                      >
                        {runOutcomeLabel(check.lastRun)}
                      </button>
                    </div>
                  )}
                </td>

                <td className="px-4">
                  <span className={`text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap ${
                    check.deliveryMode === 'live'
                      ? 'bg-brand-primary/10 text-brand-primary'
                      : 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark'
                  }`}>
                    {DELIVERY_BADGE[check.deliveryMode]}
                  </span>
                </td>

                <td className="px-4">
                  <Toggle enabled={check.enabled} onClick={e => toggleEnabled(check, e)} disabled={pending.has(check.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && filtered.length === 0 && (
          <div className="py-16 flex flex-col items-center justify-center">
            <Search className="w-8 h-8 text-text-subtitle dark:text-text-subtitle-dark mb-3 opacity-40" strokeWidth={1.5} />
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              {checks.length === 0 ? 'No checks registered yet.' : 'No alerts match your filters.'}
            </p>
          </div>
        )}
        {loading && (
          <div className="py-16 flex items-center justify-center">
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Loading…</p>
          </div>
        )}
      </div>

      <AlertRunModal
        isOpen={!!modalCheck?.lastRun}
        onClose={() => setModalCheck(null)}
        alertName={modalCheck?.name ?? ''}
        runId={modalCheck?.lastRun?.id ?? null}
      />
    </div>
  );
}
