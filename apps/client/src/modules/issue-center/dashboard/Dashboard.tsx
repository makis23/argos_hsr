// apps/client/src/modules/issue-center/dashboard/Dashboard.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { IssueCenterDashboard } from '@argos/types';
import { ChevronRight } from 'lucide-react';

import { Alert, Button, Dropdown, EmptyState, Page, Section, Skeleton, StatTile } from '@/components/ui';
import { useIssueCenterScope } from '../IssueCenterScope';
import { IssueCenterHeader } from '../components/IssueCenterHeader';
import { originOf } from '../components/issueOrigin';
import { IssueTable } from '../components/IssueTable';
import { DashboardError, fetchDashboard } from '../api';

/**
 * The window every figure on this page is measured over — the single source of
 * truth for it. Nothing else here carries its own range.
 */
const DATE_RANGES = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];
const DEFAULT_RANGE = '7';

/**
 * Sparkline colours. A chart needs a colour value rather than a class, so these
 * come from the design tokens as CSS variables and switch with the theme.
 */
const SERIES = {
  open: 'rgb(var(--ds-brand-primary))',
  closed: 'rgb(var(--ds-brand-success))',
  reopened: 'rgb(var(--ds-brand-error))',
  critical: 'rgb(var(--ds-brand-error))',
};

type Dimension = keyof typeof SERIES;

/** "Sep 30" — the sparkline readout's label. */
const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const scope = useIssueCenterScope();
  const [range, setRange] = useState(DEFAULT_RANGE);
  // Lifted so hovering one sparkline moves the readout on all four.
  const [activeDay, setActiveDay] = useState<number | null>(null);
  const days = Number(range);

  const [data, setData] = useState<IssueCenterDashboard | null>(null);
  const [error, setError] = useState<DashboardError | null>(null);
  const [loading, setLoading] = useState(true);

  const websiteId = scope.websiteId;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchDashboard(days, websiteId, controller.signal)
      .then(setData)
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof DashboardError ? e : new DashboardError('Failed to load the dashboard', 500));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [days, websiteId]);

  const summary = data?.summary;
  const trend = useMemo(() => data?.trend ?? [], [data]);
  const recent = data?.recent ?? [];

  /** A sparkline click opens All Issues narrowed to that card's own dimension. */
  const openIssues = (dimension?: Dimension) => () =>
    navigate('/issue-center/all-issues', { state: dimension ? { dimension } : undefined });

  /** What the Closed figure counts, since the number alone doesn't say. */
  const closedCaption = range === 'all' ? 'closed, all time' : `closed in the last ${days} days`;

  const tile = (
    key: Dimension,
    label: string,
    value: number | string,
    /** Omitted on a card whose value is already scoped by the range. */
    change: number | undefined,
    onClick?: () => void,
    valueCaption?: string,
  ) => (
    <StatTile
      label={label}
      loading={loading}
      value={value}
      change={change}
      valueCaption={valueCaption}
      polarity={key === 'closed' ? 'up-good' : 'up-bad'}
      changeLabel={`in the last ${days} days`}
      formatChange={(n) => (n > 0 ? `+${n}` : '0')}
      trend={trend.map((p) => ({ label: dayLabel(p.date), value: p[key] }))}
      trendColor={SERIES[key]}
      onTrendClick={onClick}
      trendSync={{ id: 'issue-stats', activeIndex: activeDay, onActiveChange: setActiveDay }}
    />
  );

  return (
    <Page>
      <IssueCenterHeader
        title="Dashboard"
        description="Open issues across every module, from the latest check."
      />

      {/* Names the site every figure below belongs to, with the window those
          figures are measured over on the far right. */}
      <div className="flex flex-wrap items-center justify-between gap-md-2">
        {/* Raw text, so it is inset to start on the same vertical as the
            header's title; the control beside it stays flush. */}
        {loading ? (
          <Skeleton variant="text" className="ml-md-2 w-[180px]" />
        ) : (
          <span className="px-md-2 text-body-md font-medium text-text-primary">
            {scope.allClients ? 'All clients' : (scope.websiteLabel ?? 'Selected website')}
          </span>
        )}
        <div className="w-[160px]">
          <Dropdown options={DATE_RANGES} value={range} onChange={setRange} aria-label="Date range" />
        </div>
      </div>
      {/* An environment with no issue tables isn't a failure — it reads
          differently to someone looking at the screen, so it says so plainly. */}
      {error?.unavailable && <EmptyState title="No issue data yet" description={error.message} />}
      {error && !error.unavailable && <Alert variant="error">{error.message}</Alert>}

      {!error?.unavailable && (
        <div className="grid grid-cols-1 gap-md-2 sm:grid-cols-2 xl:grid-cols-4">
          {tile('open', 'Open Issues', summary?.open ?? 0, summary?.openNew ?? 0, openIssues())}
          {tile('closed', 'Closed Issues', summary?.closed ?? 0, undefined, undefined, closedCaption)}
          {tile(
            'reopened',
            'Reopened Issues',
            summary && summary.reopened > 0 ? summary.reopened : '–',
            summary?.reopenedNew ?? 0,
            openIssues('reopened'),
          )}
          {tile('critical', 'Open Critical', summary?.critical ?? 0, summary?.criticalNew ?? 0, openIssues('critical'))}
        </div>
      )}

      {!loading && !error?.unavailable && (
        <p className="px-md-2 text-body-xs text-text-caption">
          Open Issues, Reopened Issues and Open Critical are always today&apos;s totals, whatever
          range is selected.
        </p>
      )}

      {!error?.unavailable && (
      <Section title="Recent issues">
        <IssueTable
          issues={recent}
          showClient={scope.allClients}
          loading={loading}
          emptyMessage="Nothing new, reopened or changed on the latest runs."
          onRowClick={(issue) =>
            navigate(`/issue-center/issues/${issue.fingerprint}`, {
              state: { from: originOf('/issue-center/dashboard') },
            })
          }
          footerRow={
            <Button
              variant="ghost"
              size="sm"
              onClick={openIssues()}
              rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
              className="w-full justify-start rounded-none px-lg-2 py-md-2"
            >
              View all issues
            </Button>
          }
        />
      </Section>
      )}
    </Page>
  );
};

export default Dashboard;
