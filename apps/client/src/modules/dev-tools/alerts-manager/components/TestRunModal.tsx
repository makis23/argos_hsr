// apps/client/src/modules/dev-tools/alerts-manager/components/TestRunModal.tsx
//
// Test runs: evaluate a check on demand — for every client or a few — and see each target's
// outcome, findings, measures, payload and the Slack message it would post. Nothing is written
// to the issue tables and nothing is posted, so a check can be iterated on quickly.

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, FlaskConical, Search, X } from 'lucide-react';
import type {
  CheckClientRow,
  CheckRunSummary,
  CheckTestRunDetail,
  CheckTestTargetResult,
  CheckTestTargetStatus,
  IssueSeverity,
} from '@argos/types';
import { Button } from '@/components/ui/button';
import { alertsManagerApi } from '../api';
import { formatUtc } from '../format';

export interface TestRunModalProps {
  isOpen: boolean;
  onClose: () => void;
  checkId: string;
  checkName: string;
  clients: CheckClientRow[];
}

const POLL_MS = 3000;
const SUB = 'text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark';
const BADGE = 'text-body-xs font-inter rounded-md px-2 py-0.5 inline-flex items-center whitespace-nowrap';
const INPUT =
  'border border-border dark:border-border-dark rounded-lg text-body-sm font-inter text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark placeholder:text-text-subtitle dark:placeholder:text-text-subtitle-dark focus:outline-none focus:ring-1 focus:ring-brand-primary';

const STATUS_STYLE: Record<CheckTestTargetStatus, string> = {
  findings: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  clean: 'bg-brand-success/10 dark:bg-brand-success-dark/10 text-brand-success dark:text-brand-success-dark',
  skipped: 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
  failed: 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark',
};

const SEVERITY_STYLE: Record<IssueSeverity, string> = {
  critical: 'bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark',
  high: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  medium: 'bg-brand-warning/10 dark:bg-brand-warning-dark/10 text-brand-warning dark:text-brand-warning-dark',
  low: 'bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-subtitle dark:text-text-subtitle-dark',
};

function TargetRow({ result }: { result: CheckTestTargetResult }) {
  const [open, setOpen] = useState(false);
  const [openPayload, setOpenPayload] = useState<number | null>(null);
  const expandable = result.findings.length > 0 || !!result.reason;

  return (
    <div className="border-b border-divider dark:border-divider-dark last:border-b-0">
      <button
        type="button"
        onClick={() => expandable && setOpen(o => !o)}
        className={`w-full flex items-center gap-3 px-4 py-2.5 text-left ${expandable ? 'hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark' : 'cursor-default'}`}
      >
        {expandable
          ? (open ? <ChevronDown size={14} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" /> : <ChevronRight size={14} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />)
          : <span className="w-[14px] flex-shrink-0" />}
        <span className={`${BADGE} ${STATUS_STYLE[result.status]} capitalize w-20 justify-center`}>{result.status}</span>
        <span className="flex-1 min-w-0">
          <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{result.websiteName}</span>
          <span className={SUB}> · {result.clientName}{result.accountRef ? ` · ${result.accountRef}` : ''}</span>
          {result.findings[0] && <span className="block text-body-xs font-inter text-text-primary dark:text-text-primary-dark truncate">{result.findings[0].title}</span>}
          {!result.findings.length && result.reason && <span className={`block truncate ${SUB}`}>{result.reason}</span>}
        </span>
        <span className={SUB}>{result.findings.length ? `${result.findings.length} finding${result.findings.length === 1 ? '' : 's'} · ` : ''}{(result.durationMs / 1000).toFixed(1)} s</span>
      </button>

      {open && (
        <div className="px-4 pb-4 pl-11 flex flex-col gap-3">
          {result.reason && <p className={`${SUB} break-words`}>{result.reason}</p>}
          {result.findings.map((f, i) => (
            <div key={i} className="border border-border dark:border-border-dark rounded-lg p-3">
              <div className="flex items-center gap-2">
                <span className={`${BADGE} ${SEVERITY_STYLE[f.severity]} capitalize`}>{f.severity}</span>
                <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{f.title}</span>
              </div>
              <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark mt-1">{f.rationale}</p>
              <p className={`${SUB} mt-1 font-mono`}>entity {f.entityId}{f.discriminator ? ` · ${f.discriminator}` : ''}</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {Object.entries(f.measures).map(([k, v]) => (
                  <span key={k} className={`${BADGE} bg-ui-sidebar dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark`}>{k}: {v.toLocaleString('en-US')}</span>
                ))}
              </div>
              <p className="text-[11px] font-semibold font-inter uppercase tracking-[0.5px] text-text-subtitle dark:text-text-subtitle-dark mt-3 mb-1">Slack preview (not sent)</p>
              <pre className="text-[12px] font-mono whitespace-pre-wrap break-words text-text-primary dark:text-text-primary-dark bg-ui-sidebar dark:bg-ui-sidebar-dark rounded-md p-2">{f.slackPreview}</pre>
              <button type="button" onClick={() => setOpenPayload(openPayload === i ? null : i)} className={`${SUB} mt-2 inline-flex items-center gap-1 hover:text-brand-primary`}>
                {openPayload === i ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Payload
              </button>
              {openPayload === i && (
                <pre className="mt-1 text-[12px] font-mono whitespace-pre-wrap break-words text-text-primary dark:text-text-primary-dark bg-ui-sidebar dark:bg-ui-sidebar-dark rounded-md p-2 max-h-80 overflow-auto">
                  {f.payload === null ? '(dropped to keep the run under the size limit)' : JSON.stringify(f.payload, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ModalBody({ onClose, checkId, checkName, clients }: Omit<TestRunModalProps, 'isOpen'>) {
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [clientSearch, setClientSearch] = useState('');
  const [runId, setRunId] = useState<number | null>(null);
  const [detail, setDetail] = useState<CheckTestRunDetail | null>(null);
  const [recent, setRecent] = useState<CheckRunSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<CheckTestTargetStatus | 'all'>('all');

  useEffect(() => {
    alertsManagerApi.listTestRuns(checkId).then(setRecent).catch(() => undefined);
  }, [checkId, runId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Poll while the run is queued or running; results arrive as the worker saves progress.
  useEffect(() => {
    if (runId === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await alertsManagerApi.getTestRun(runId);
        if (stopped) return;
        setDetail(next);
        setError(null);
        if (next.run.status === 'queued' || next.run.status === 'running') timer = setTimeout(load, POLL_MS);
      } catch (err: any) {
        if (!stopped) setError(err.message);
      }
    };
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runId]);

  const shownClients = useMemo(() => {
    const term = clientSearch.trim().toLowerCase();
    return clients.filter(c => !term || c.websiteName.toLowerCase().includes(term) || c.clientName.toLowerCase().includes(term));
  }, [clients, clientSearch]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const { runId: id } = await alertsManagerApi.runTest(checkId, scope === 'selected' ? { websiteIds: [...selected] } : {});
      setDetail(null);
      setRunId(id);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  }

  const results = detail?.results ?? [];
  const counts = results.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
  const filtered = statusFilter === 'all' ? results : results.filter(r => r.status === statusFilter);
  const running = detail ? detail.run.status === 'queued' || detail.run.status === 'running' : runId !== null;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-6" onClick={onClose}>
      <div
        className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden border border-border dark:border-border-dark"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-border dark:border-border-dark">
          <div>
            <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark flex items-center gap-2">
              <FlaskConical size={16} className="text-brand-primary" /> Test run · {checkName}
            </h2>
            <p className={SUB}>Evaluates the check and shows what it finds. Nothing is written to issues and nothing is posted to Slack.</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors" aria-label="Close">
            <X size={18} className="text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
        </div>

        {error && (
          <div className="mx-6 mt-4 px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 rounded-lg flex items-center gap-2">
            <AlertCircle size={15} className="text-brand-error dark:text-brand-error-dark" />
            <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</span>
          </div>
        )}

        <div className="px-6 py-4 border-b border-border dark:border-border-dark flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark cursor-pointer">
              <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} className="accent-brand-primary" />
              Every client ({clients.length})
            </label>
            <label className="flex items-center gap-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark cursor-pointer">
              <input type="radio" checked={scope === 'selected'} onChange={() => setScope('selected')} className="accent-brand-primary" />
              Selected clients ({selected.size})
            </label>
            <Button
              variant="primary"
              size="sm"
              onClick={start}
              isLoading={starting}
              disabled={starting || running || (scope === 'selected' && selected.size === 0)}
            >
              Start test run
            </Button>
            {recent.length > 0 && (
              <div className="relative ml-auto">
                <select
                  value={runId ?? ''}
                  onChange={e => { setDetail(null); setRunId(e.target.value ? Number(e.target.value) : null); }}
                  className={`h-8 pl-3 pr-8 appearance-none ${INPUT} text-text-subtitle dark:text-text-subtitle-dark`}
                >
                  <option value="">Recent test runs…</option>
                  {recent.map(r => (
                    <option key={r.id} value={r.id}>
                      #{r.id} · {formatUtc(r.startedAt)} · {r.status} · {r.issuesFound} findings
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
              </div>
            )}
          </div>

          {scope === 'selected' && (
            <div className="border border-border dark:border-border-dark rounded-lg">
              <div className="relative border-b border-border dark:border-border-dark">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
                <input value={clientSearch} onChange={e => setClientSearch(e.target.value)} placeholder="Search clients…" className="w-full h-9 pl-9 pr-3 bg-transparent text-body-sm font-inter text-text-primary dark:text-text-primary-dark focus:outline-none" />
              </div>
              <div className="max-h-40 overflow-auto p-2 grid grid-cols-2 gap-1">
                {shownClients.map(c => (
                  <label key={c.websiteId} className="flex items-center gap-2 text-body-xs font-inter text-text-primary dark:text-text-primary-dark cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected.has(c.websiteId)}
                      onChange={e => setSelected(prev => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(c.websiteId); else next.delete(c.websiteId);
                        return next;
                      })}
                      className="accent-brand-primary"
                    />
                    <span className="truncate">{c.websiteName} <span className={SUB}>· {c.clientName}</span></span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {runId !== null && (
          <div className="px-6 py-3 flex flex-wrap items-center gap-2 border-b border-border dark:border-border-dark">
            <span className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">Run #{runId}</span>
            <span className={SUB}>
              {detail ? `${detail.run.status} · ${results.length} of ${detail.totalTargets || '…'} targets` : 'queued…'}
              {running ? ' · updating every few seconds' : detail?.run.completedAt ? ` · finished ${formatUtc(detail.run.completedAt)}` : ''}
            </span>
            {detail?.payloadsTrimmed && <span className={`${BADGE} ${STATUS_STYLE.skipped}`}>payloads trimmed</span>}
            <div className="ml-auto flex items-center gap-1">
              {(['all', 'findings', 'clean', 'skipped', 'failed'] as const).map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`px-2.5 h-7 rounded-md text-body-xs font-inter border transition-colors capitalize ${
                    statusFilter === s
                      ? 'bg-brand-primary border-brand-primary text-white'
                      : 'bg-ui-background dark:bg-ui-background-dark border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark'
                  }`}
                >
                  {s} {s === 'all' ? results.length : counts[s] ?? 0}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-auto">
          {runId === null && <p className={`${SUB} px-6 py-10 text-center`}>Pick a scope and start a test run, or open a recent one.</p>}
          {runId !== null && results.length === 0 && (
            <p className={`${SUB} px-6 py-10 text-center`}>{running ? 'Waiting for the first results…' : 'No targets were evaluated.'}</p>
          )}
          {filtered.map(r => <TargetRow key={`${r.websiteId}|${r.accountRef}`} result={r} />)}
          {detail?.run.errorMessage && !running && <p className={`${SUB} px-6 py-3`}>{detail.run.errorMessage}</p>}
        </div>
      </div>
    </div>
  );
}

export function TestRunModal({ isOpen, ...props }: TestRunModalProps) {
  if (!isOpen) return null;
  return <ModalBody {...props} />;
}
