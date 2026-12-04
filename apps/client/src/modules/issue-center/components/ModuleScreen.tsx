// apps/client/src/modules/issue-center/components/ModuleScreen.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ListChecks } from 'lucide-react';
import type { IssueCheckRow, IssueModule, IssueRow } from '@argos/types';
import { ISSUE_MODULE_AREAS, ISSUE_MODULE_LABELS } from '@argos/types';

import {
  Alert,
  Dropdown,
  EmptyState,
  Page,
  SearchInput,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { useIssueCenterScope } from '../IssueCenterScope';
import { DashboardError, fetchIssues, fetchModuleChecks } from '../api';
import { AreaBreakdown } from './AreaBreakdown';
import { CheckTable } from './CheckTable';
import { FilterSummary } from './FilterSummary';
import { IssueCenterHeader } from './IssueCenterHeader';
import { IssueTable } from './IssueTable';
import { originOf } from './issueOrigin';

const STATUS_OPTIONS = [
  { value: 'all', label: 'Issues: All' },
  { value: 'new', label: 'Issues: New' },
  { value: 'changed', label: 'Issues: Changed' },
  { value: 'reopened', label: 'Issues: Reopened' },
  { value: 'stale', label: 'Issues: Stale' },
  { value: 'unchanged', label: 'Issues: Unchanged' },
  { value: 'data-trust', label: 'Issues: Data trust' },
];

const SEVERITY_OPTIONS = [
  { value: 'all', label: 'Severity: All' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

/**
 * The window the list covers, by when an issue first appeared. "All time" is the
 * default so nothing is hidden until the reader narrows it themselves.
 */
const DATE_RANGES = [
  { value: 'all', label: 'All time' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const DOT: Record<(typeof SEVERITIES)[number], string> = {
  critical: 'bg-brand-error',
  high: 'bg-brand-warning',
  medium: 'bg-brand-primary',
  low: 'bg-text-caption',
};

/** The light severity row beside the tabs. Describes issues, so Checks never shows it. */
const SeverityCounts: React.FC<{ issues: IssueRow[] }> = ({ issues }) => (
  <span className="flex flex-wrap items-center gap-sm">
    {SEVERITIES.map((s, i) => (
      <React.Fragment key={s}>
        {i > 0 && <span className="text-text-caption">·</span>}
        <span className="flex items-center gap-xs">
          <span className={`h-[7px] w-[7px] rounded-full ${DOT[s]}`} />
          <span className="text-body-xs capitalize text-text-subtitle">{s}</span>
          <span className="text-body-xs text-text-primary">
            {issues.filter((x) => x.severity === s).length}
          </span>
        </span>
      </React.Fragment>
    ))}
  </span>
);

/**
 * One module's screen: an Issues tab and a Checks tab over the same module.
 *
 * All three module screens are this component with a different `module` — they
 * differ only in which issues and checks they read, never in structure. The
 * active tab lives in the URL (`?tab=checks`), so a tab is linkable and a
 * detail page's back link returns to the tab it was opened from.
 */
export const ModuleScreen: React.FC<{ module: IssueModule; title: string; description: string }> = ({
  module,
  title,
  description,
}) => {
  const navigate = useNavigate();
  const scope = useIssueCenterScope();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'checks' ? 'checks' : 'issues';

  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [checks, setChecks] = useState<IssueCheckRow[]>([]);
  const [error, setError] = useState<DashboardError | null>(null);
  const [loading, setLoading] = useState(true);
  const [checksLoading, setChecksLoading] = useState(true);

  const [status, setStatus] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [search, setSearch] = useState('');
  const [range, setRange] = useState('all');

  const websiteId = scope.websiteId;
  const moduleLabel = ISSUE_MODULE_LABELS[module];

  // The whole module's issues; the area strip and severity legend describe all
  // of them, so the filters below are applied in the browser rather than re-read.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchIssues(
      {
        websiteId,
        module,
        // Narrows the list to what appeared in the window, and labels New
        // against the same window so the chips agree with it.
        ...(range === 'all' ? {} : { firstSeenWithinDays: Number(range), days: Number(range) }),
      },
      controller.signal,
    )
      .then((r) => setIssues(r.issues))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof DashboardError ? e : new DashboardError('Failed to load the issues', 500));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [websiteId, module, range]);

  useEffect(() => {
    const controller = new AbortController();
    setChecksLoading(true);
    fetchModuleChecks(module, websiteId, controller.signal)
      .then((r) => setChecks(r.checks))
      .catch(() => setChecks([]))
      .finally(() => {
        if (!controller.signal.aborted) setChecksLoading(false);
      });
    return () => controller.abort();
  }, [websiteId, module]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter(
      (i) =>
        (severity === 'all' || i.severity === severity) &&
        (status === 'all'
          ? true
          : status === 'data-trust'
            ? i.blocksTrust
            : status === 'unchanged'
              ? i.change === null
              : i.change === status) &&
        (q === '' || i.title.toLowerCase().includes(q)),
    );
  }, [issues, severity, status, search]);

  const setTab = (next: string) => {
    const copy = new URLSearchParams(params);
    if (next === 'checks') copy.set('tab', 'checks');
    else copy.delete('tab');
    setParams(copy, { replace: true });
  };

  // Toggling is local for now: there is no endpoint to persist a check's
  // enabled state from here, and the Checks tab is read-only until there is.

  return (
    <Page>
      <IssueCenterHeader
        title={title}
        description={description}
        actionsLeading={
          <div className="w-[150px]">
            <Dropdown
              options={DATE_RANGES}
              value={range}
              onChange={setRange}
              aria-label="First seen within"
            />
          </div>
        }
      />
        {error?.unavailable && <EmptyState title="No issue data yet" description={error.message} />}
        {error && !error.unavailable && <Alert variant="error">{error.message}</Alert>}

        {!error?.unavailable && (
          <>
            {/* The severity legend sits on the tab rail, but describes issues —
                so it is absent while the check tables are showing. */}
            <Tabs value={tab} onValueChange={setTab}>
              <div className="flex flex-wrap items-center justify-between gap-md-2 border-b border-border">
                <TabsList className="border-b-0">
                  <TabsTrigger value="issues">
                    <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    Issues
                  </TabsTrigger>
                  <TabsTrigger value="checks">
                    <ListChecks className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    Checks
                  </TabsTrigger>
                </TabsList>
                {tab === 'issues' &&
                  (loading ? (
                    <Skeleton variant="text" className="w-[220px]" />
                  ) : (
                    <SeverityCounts issues={issues} />
                  ))}
              </div>
            </Tabs>

            {tab === 'issues' ? (
              <>
                {/* Padding, not margin: Page's `space-y-md-2` sets
                    margin-bottom: 0 on every child, so a margin here is
                    overridden. The cards are a summary of the list below, and a
                    little air stops the two reading as one block. */}
                <div className="pb-lg-2">
                  <AreaBreakdown
                    label={`All ${moduleLabel} Issues`}
                    areas={ISSUE_MODULE_AREAS[module]}
                    issues={issues}
                    loading={loading}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-md-2">
                  <div className="w-[240px]">
                    <SearchInput
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search issues"
                      aria-label="Search issues"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-sm">
                    <div className="w-[170px]">
                      <Dropdown options={STATUS_OPTIONS} value={status} onChange={setStatus} aria-label="Status" />
                    </div>
                    <div className="w-[170px]">
                      <Dropdown options={SEVERITY_OPTIONS} value={severity} onChange={setSeverity} aria-label="Severity" />
                    </div>
                  </div>
                </div>

                <FilterSummary
                  loading={loading}
                  shown={visible.length}
                  total={issues.length}
                  range={range}
                  parts={[
                    severity !== 'all' ? `severity ${severity}` : null,
                    status !== 'all' ? STATUS_OPTIONS.find((o) => o.value === status)?.label : null,
                    moduleLabel,
                  ]}
                />

                <IssueTable
                  issues={visible}
                  showClient={scope.allClients}
                  loading={loading}
                  emptyMessage="No issues match these filters."
                  onRowClick={(issue) =>
                    navigate(`/issue-center/issues/${issue.fingerprint}`, {
                      state: { from: originOf(window.location.pathname) },
                    })
                  }
                />
              </>
            ) : (
              <CheckTable
                checks={checks}
                loading={checksLoading}
                moduleLabel={moduleLabel}
              />
            )}
          </>
        )}
    </Page>
  );
};
