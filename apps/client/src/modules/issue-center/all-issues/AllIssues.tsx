// apps/client/src/modules/issue-center/all-issues/AllIssues.tsx
import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useIssueCenterScope } from '../IssueCenterScope';
import type { IssueCenterListResult } from '@argos/types';

import { Alert, Dropdown, EmptyState, Page, SearchInput, Section, StatTile } from '@/components/ui';
import { IssueCenterHeader } from '../components/IssueCenterHeader';
import { originOf } from '../components/issueOrigin';
import { FilterSummary } from '../components/FilterSummary';
import { IssueTable } from '../components/IssueTable';
import { DashboardError, fetchIssues } from '../api';

/** Filters combine: status × module × severity, then the search box. */
/** Same window control as the module screens: when an issue first appeared. */
const DATE_RANGES = [
  { value: 'all', label: 'All time' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

const STATUS_OPTIONS = [
  { value: 'all', label: 'Issues: All' },
  { value: 'new', label: 'Issues: New' },
  { value: 'changed', label: 'Issues: Changed' },
  { value: 'reopened', label: 'Issues: Reopened' },
  { value: 'stale', label: 'Issues: Stale' },
  { value: 'unchanged', label: 'Issues: Unchanged' },
  { value: 'data-trust', label: 'Issues: Data trust' },
];

const MODULE_OPTIONS = [
  { value: 'all', label: 'Module: All' },
  { value: 'storefront', label: 'Storefront' },
  { value: 'product_data', label: 'Product Data' },
  { value: 'paid_search', label: 'Paid Search' },
];

const SEVERITY_OPTIONS = [
  { value: 'all', label: 'Severity: All' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];


export const AllIssues: React.FC = () => {
  const navigate = useNavigate();
  // Arriving from a Dashboard card pre-applies its filter; arriving cold shows
  // everything rather than a narrowed view the reader didn't ask for.
  const { state } = useLocation() as {
    state?: { dimension?: string; severity?: string; status?: string };
  };

  const [status, setStatus] = useState(
    state?.dimension === 'reopened' ? 'reopened' : (state?.status ?? 'all'),
  );
  const [moduleFilter, setModuleFilter] = useState('all');
  const [severity, setSeverity] = useState(
    state?.dimension === 'critical' ? 'critical' : (state?.severity ?? 'all'),
  );
  const [search, setSearch] = useState('');
  const [range, setRange] = useState('all');
  // The selection scopes the list, the same way it scopes the Dashboard.
  const scope = useIssueCenterScope();
  const [result, setResult] = useState<IssueCenterListResult | null>(null);
  const [error, setError] = useState<DashboardError | null>(null);
  const [loading, setLoading] = useState(true);

  // Typing shouldn't fire a request per keystroke.
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchIssues(
      {
        websiteId: scope.websiteId,
        module: moduleFilter === 'all' ? undefined : (moduleFilter as never),
        severity: severity === 'all' ? undefined : (severity as never),
        status: status === 'all' ? undefined : (status as never),
        ...(range === 'all' ? {} : { firstSeenWithinDays: Number(range), days: Number(range) }),
        search: debounced || undefined,
      },
      controller.signal,
    )
      .then(setResult)
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof DashboardError ? e : new DashboardError('Failed to load the issues', 500));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [scope.websiteId, moduleFilter, severity, status, debounced, range]);

  const visible = result?.issues ?? [];

  return (
    <Page>
      <IssueCenterHeader
        title="All Issues"
        description="Every open issue, across all sources."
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
      <div className="max-w-[280px]">
        <StatTile
          label="All Issues"
          loading={loading}
          value={result?.total ?? 0}
          change={result?.newInWindow ?? 0}
          polarity="up-bad"
          changeLabel="in the last 7 days"
          formatChange={(n) => (n > 0 ? `+${n}` : '0')}
        />
      </div>

      {error?.unavailable && <EmptyState title="No issue data yet" description={error.message} />}
      {error && !error.unavailable && <Alert variant="error">{error.message}</Alert>}

      {!error?.unavailable && (
      <Section title="Issues">
        <div className="mb-md-2 flex flex-wrap items-center justify-between gap-md-2">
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
              <Dropdown
                options={MODULE_OPTIONS}
                value={moduleFilter}
                onChange={setModuleFilter}
                aria-label="Module"
              />
            </div>
            <div className="w-[170px]">
              <Dropdown
                options={SEVERITY_OPTIONS}
                value={severity}
                onChange={setSeverity}
                aria-label="Severity"
              />
            </div>
          </div>
        </div>

        <FilterSummary
          loading={loading}
          shown={visible.length}
          total={result?.total ?? visible.length}
          range={range}
          parts={[
            severity !== 'all' ? `severity ${severity}` : null,
            moduleFilter !== 'all' ? MODULE_OPTIONS.find((o) => o.value === moduleFilter)?.label : null,
            status !== 'all' ? STATUS_OPTIONS.find((o) => o.value === status)?.label : null,
          ]}
        />

        <IssueTable
          issues={visible}
          loading={loading}
          showClient={scope.allClients}
          showModule
          emptyMessage="No issues match these filters."
          onRowClick={(issue) =>
            navigate(`/issue-center/issues/${issue.fingerprint}`, {
              state: { from: originOf('/issue-center/all-issues') },
            })
          }
        />
      </Section>
      )}
    </Page>
  );
};

export default AllIssues;
