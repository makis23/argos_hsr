// apps/client/src/modules/dev-tools/issue-analysis/screens/IssueList.tsx
//
// Issues grouped by check: one row per check with its counts, expanding into its issues.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Search, Sparkles } from 'lucide-react';
import type { IssueListFilters, IssueListItem, IssueListResponse, IssueSeverity, IssueStatus } from '@argos/types';
import { issueAnalysisApi } from '../api';
import {
  BADGE, CARD, INPUT, SEVERITY_STYLE, STATUS_STYLE, TH_TEXT, checkLabel, formatUtc,
} from '../format';

export interface IssueListProps {
  onSelect: (fingerprint: string) => void;
}

const SELECT = `h-9 pl-3 pr-8 appearance-none ${INPUT} text-text-subtitle dark:text-text-subtitle-dark`;
const SEVERITIES: IssueSeverity[] = ['critical', 'high', 'medium', 'low'];
const PAGE = 50;

interface CheckGroup {
  checkKey: string;
  issues: IssueListItem[];
  bySeverity: Record<IssueSeverity, number>;
  websites: number;
  withCause: number;
  analysed: number;
}

function groupByCheck(issues: IssueListItem[]): CheckGroup[] {
  const groups = new Map<string, CheckGroup>();
  for (const issue of issues) {
    let g = groups.get(issue.checkKey);
    if (!g) {
      g = { checkKey: issue.checkKey, issues: [], bySeverity: { critical: 0, high: 0, medium: 0, low: 0 }, websites: 0, withCause: 0, analysed: 0 };
      groups.set(issue.checkKey, g);
    }
    g.issues.push(issue);
    g.bySeverity[issue.severity]++;
    if (issue.hasCause) g.withCause++;
    if (issue.analysisCount > 0) g.analysed++;
  }
  for (const g of groups.values()) g.websites = new Set(g.issues.map(i => i.websiteId)).size;
  // Worst first: most critical/high issues, then most issues.
  return [...groups.values()].sort((a, b) =>
    (b.bySeverity.critical - a.bySeverity.critical) || (b.bySeverity.high - a.bySeverity.high) || (b.issues.length - a.issues.length));
}

function IssueRows({ issues, onSelect }: { issues: IssueListItem[]; onSelect: (fingerprint: string) => void }) {
  const [limit, setLimit] = useState(PAGE);
  return (
    <>
      <table className="w-full">
        <thead>
          <tr className="border-y border-border dark:border-border-dark h-9 bg-ui-sidebar/50 dark:bg-ui-sidebar-dark/50">
            <th className={`${TH_TEXT} px-4 text-left w-24`}>Severity</th>
            <th className={`${TH_TEXT} px-4 text-left`}>Issue</th>
            <th className={`${TH_TEXT} px-4 text-left`}>Website</th>
            <th className={`${TH_TEXT} px-4 text-left`}>First seen</th>
            <th className={`${TH_TEXT} px-4 text-left`}>Status</th>
            <th className={`${TH_TEXT} px-4 text-left`}>Cause</th>
            <th className={`${TH_TEXT} px-4 text-left`}>Runs</th>
          </tr>
        </thead>
        <tbody>
          {issues.slice(0, limit).map(issue => (
            <tr
              key={issue.fingerprint}
              onClick={() => onSelect(issue.fingerprint)}
              className="h-11 hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark cursor-pointer border-b border-divider dark:border-divider-dark transition-colors duration-150 last:border-b-0"
            >
              <td className="px-4">
                <span className={`${BADGE} ${SEVERITY_STYLE[issue.severity]} capitalize`}>{issue.severity}</span>
              </td>
              <td className="px-4 py-2 max-w-[520px]">
                <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark truncate" title={issue.title}>{issue.title}</p>
                <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">
                  {issue.occurrenceCount} run{issue.occurrenceCount === 1 ? '' : 's'}
                  {issue.reopenCount > 0 ? ` · reopened ${issue.reopenCount}×` : ''}
                </p>
              </td>
              <td className="px-4">
                <p className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark whitespace-nowrap">{issue.websiteName ?? '—'}</p>
                <p className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap">{issue.clientName ?? ''}</p>
              </td>
              <td className="px-4">
                <span className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark whitespace-nowrap">{formatUtc(issue.firstSeen)}</span>
              </td>
              <td className="px-4">
                <span className={`${BADGE} ${STATUS_STYLE[issue.status]} capitalize`}>{issue.status}</span>
              </td>
              <td className="px-4">
                {issue.hasCause
                  ? <CheckCircle2 size={15} className="text-brand-success dark:text-brand-success-dark" aria-label="Cause recorded" />
                  : <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">—</span>}
              </td>
              <td className="px-4">
                {issue.analysisCount > 0 ? (
                  <span className="inline-flex items-center gap-1 text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
                    <Sparkles size={13} className="text-brand-primary" />
                    {issue.analysisCount}
                  </span>
                ) : (
                  <span className="text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {issues.length > limit && (
        <div className="py-3 flex justify-center border-t border-divider dark:border-divider-dark">
          <button type="button" onClick={() => setLimit(l => l + PAGE)} className="text-body-sm font-inter text-brand-primary hover:underline">
            Show {Math.min(PAGE, issues.length - limit)} more of {issues.length - limit}
          </button>
        </div>
      )}
    </>
  );
}

export function IssueList({ onSelect }: IssueListProps) {
  const [data, setData] = useState<IssueListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<IssueListFilters>({ status: 'open' });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async (next: IssueListFilters) => {
    setLoading(true);
    try {
      setData(await issueAnalysisApi.listIssues(next));
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(filters);
  }, [filters, load]);

  // Search runs on the server, a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters(prev => (prev.search === (search.trim() || undefined) ? prev : { ...prev, search: search.trim() || undefined }));
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  const groups = useMemo(() => groupByCheck(data?.issues ?? []), [data]);

  // A search or website filter usually targets one thing: open the groups it matches.
  useEffect(() => {
    if (filters.search || filters.websiteId) setExpanded(new Set(groups.map(g => g.checkKey)));
  }, [groups, filters.search, filters.websiteId]);

  function toggle(checkKey: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(checkKey)) next.delete(checkKey); else next.add(checkKey);
      return next;
    });
  }

  return (
    <div className="p-10">
      <h1 className="text-xl font-semibold text-text-primary dark:text-text-primary-dark font-inter">Issue Analysis</h1>
      <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1.5">
        Pick an issue to see the data a model gets, record its real cause, and compare how models explain it.
      </p>

      {error && (
        <div className="mt-4 px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 border border-brand-error/20 dark:border-brand-error-dark/20 rounded-lg flex items-center gap-2">
          <AlertCircle size={15} strokeWidth={2} className="text-brand-error dark:text-brand-error-dark flex-shrink-0" />
          <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mt-6 mb-4">
        <div className="relative">
          <Search size={16} strokeWidth={1.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search title, website or client..."
            className={`w-80 h-9 pl-9 pr-3 ${INPUT}`}
          />
        </div>

        <div className="relative">
          <select
            value={filters.websiteId ?? ''}
            onChange={e => setFilters(prev => ({ ...prev, websiteId: e.target.value ? Number(e.target.value) : undefined }))}
            className={`${SELECT} w-56`}
          >
            <option value="">All websites</option>
            {(data?.websites ?? []).map(site => (
              <option key={site.id} value={site.id}>{site.name}</option>
            ))}
          </select>
          <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
        </div>

        <div className="relative">
          <select
            value={filters.status ?? ''}
            onChange={e => setFilters(prev => ({ ...prev, status: (e.target.value || undefined) as IssueStatus | undefined }))}
            className={`${SELECT} w-36`}
          >
            <option value="">All status</option>
            <option value="open">Open</option>
            <option value="stale">Stale</option>
            <option value="closed">Closed</option>
          </select>
          <ChevronDown size={14} strokeWidth={2} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
        </div>

        {groups.length > 1 && (
          <button
            type="button"
            onClick={() => setExpanded(expanded.size === groups.length ? new Set() : new Set(groups.map(g => g.checkKey)))}
            className="ml-auto text-body-xs font-inter text-brand-primary hover:underline"
          >
            {expanded.size === groups.length ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {data?.truncated && (
        <p className="mb-3 text-body-xs font-inter text-brand-warning dark:text-brand-warning-dark">
          Only the first {data.issues.length.toLocaleString('en-US')} issues are shown — narrow the filters to see the rest.
        </p>
      )}

      <div className="flex flex-col gap-3">
        {groups.map(group => {
          const open = expanded.has(group.checkKey);
          return (
            <div key={group.checkKey} className={`${CARD} overflow-hidden`}>
              <button
                type="button"
                onClick={() => toggle(group.checkKey)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors"
              >
                {open
                  ? <ChevronDown size={16} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />
                  : <ChevronRight size={16} className="text-text-subtitle dark:text-text-subtitle-dark flex-shrink-0" />}
                <div className="flex-1 min-w-0">
                  <p className="text-body-sm font-semibold font-inter text-text-primary dark:text-text-primary-dark">{checkLabel(group.checkKey)}</p>
                  <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-mono">{group.checkKey}</p>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {SEVERITIES.filter(s => group.bySeverity[s] > 0).map(s => (
                    <span key={s} className={`${BADGE} ${SEVERITY_STYLE[s]} capitalize`}>{group.bySeverity[s]} {s}</span>
                  ))}
                </div>
                <div className="hidden lg:flex items-center gap-4 flex-shrink-0 text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark w-[340px] justify-end">
                  <span><b className="text-text-primary dark:text-text-primary-dark">{group.issues.length.toLocaleString('en-US')}</b> issues</span>
                  <span><b className="text-text-primary dark:text-text-primary-dark">{group.websites}</b> websites</span>
                  <span><b className="text-text-primary dark:text-text-primary-dark">{group.withCause}</b> with cause</span>
                  <span><b className="text-text-primary dark:text-text-primary-dark">{group.analysed}</b> analysed</span>
                </div>
              </button>
              {open && <IssueRows issues={group.issues} onSelect={onSelect} />}
            </div>
          );
        })}
      </div>

      {!loading && groups.length === 0 && (
        <div className={`${CARD} py-16 flex flex-col items-center justify-center`}>
          <Search className="w-8 h-8 text-text-subtitle dark:text-text-subtitle-dark mb-3 opacity-40" strokeWidth={1.5} />
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">No issues match your filters.</p>
        </div>
      )}
      {loading && (
        <div className="py-10 flex items-center justify-center">
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">Loading…</p>
        </div>
      )}
    </div>
  );
}
