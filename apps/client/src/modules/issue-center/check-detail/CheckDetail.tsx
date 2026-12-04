// apps/client/src/modules/issue-center/check-detail/CheckDetail.tsx
import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, Wrench } from 'lucide-react';
import type {
  IssueCheckDefinition,
  IssueCheckRow,
  IssueCheckRunRow,
  IssueRow,
} from '@argos/types';

import {
  Badge,
  Button,
  EmptyState,
  Modal,
  Page,
  Section,
  Skeleton,
} from '@/components/ui';
import type { BadgeVariant } from '@/components/ui';
import { useIssueCenterScope } from '../IssueCenterScope';
import { DashboardError, fetchCheck } from '../api';
import { IssueCenterHeader } from '../components/IssueCenterHeader';
import { IssueTable } from '../components/IssueTable';
import { CheckStatusBadge, INACTIVE_NOTE } from '../components/CheckStatusBadge';
import { ALL_ISSUES_ORIGIN, type IssueOrigin } from '../components/issueOrigin';
import { originOf } from '../components/issueOrigin';
import { formatDate as asDate, formatDateTime as asDateTime } from '../formatDate';


/** "Storefront Issues / Check" — the trail under the title, as on Issue Detail. */
const Breadcrumb: React.FC<{ origin: IssueOrigin }> = ({ origin }) => (
  <span className="flex min-w-0 items-center gap-xs">
    <Link
      to={origin.path}
      className="shrink-0 transition-colors hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
    >
      {origin.label}
    </Link>
    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-caption" strokeWidth={2} aria-hidden="true" />
    <span className="truncate text-text-primary">Check</span>
  </span>
);

/**
 * The four outcomes the writer records in `issue_check_runs.status`. Nothing
 * else is mapped: a run only ever carries one of these.
 */
const RUN_STATUS: Record<IssueCheckRunRow['status'], { label: string; variant: BadgeVariant }> = {
  success: { label: 'Success', variant: 'success' },
  partial: { label: 'Partial', variant: 'warning' },
  failed: { label: 'Failed', variant: 'error' },
  skipped: { label: 'Skipped', variant: 'neutral' },
};

/**
 * What the run found. A failed or skipped run never counted anything, so it
 * reads back the reason the writer stored rather than "0 issues found".
 */
function runCaption(run: IssueCheckRunRow): string {
  if (run.status === 'failed' || run.status === 'skipped') {
    return run.failureReason ?? (run.status === 'failed' ? 'Run could not complete' : 'Run was skipped');
  }
  if (run.issuesFound === 0) return 'No issues found';
  return `${run.issuesFound} ${run.issuesFound === 1 ? 'issue' : 'issues'} found`;
}

/** The check's last 20 runs, newest first. */
const RunHistoryModal: React.FC<{
  open: boolean;
  onClose: () => void;
  runs: IssueCheckRunRow[];
  measure: string;
}> = ({ open, onClose, runs, measure }) => (
  <Modal open={open} onClose={onClose} title={`Run history (${runs.length})`} size="md">
    {runs.length === 0 ? (
      <p className="text-body-sm text-text-caption">This check hasn&apos;t run yet.</p>
    ) : (
      <div className="-mx-lg-2 -my-md flex flex-col">
        {runs.map((run, i) => (
          <div
            key={run.runId}
            className={`flex flex-col gap-xs px-lg-2 py-md ${i > 0 ? 'border-t border-border' : ''}`}
          >
            <span className="text-body-sm font-medium text-text-primary">{asDateTime(run.ranAt)}</span>
            <span className="line-clamp-2 text-body-xs text-text-subtitle" title={runCaption(run)}>
              {runCaption(run)}
            </span>
            <div className="flex flex-wrap gap-xs pt-xxs">
              <Badge size="sm" appearance="soft" icon={null} variant={RUN_STATUS[run.status].variant}>
                {RUN_STATUS[run.status].label}
              </Badge>
              {/* Only where the run itself reported the check's measure. */}
              {run.measureTotal !== null && (
                <Badge size="sm" appearance="soft" icon={null} className="whitespace-nowrap">
                  {run.measureTotal.toLocaleString('en-US')} {measure}
                </Badge>
              )}
            </div>
          </div>
        ))}
      </div>
    )}
  </Modal>
);

/** The check's own facts, from its definition in code. */
const Definition: React.FC<{
  check: IssueCheckRow;
  definition: IssueCheckDefinition;
  runs: IssueCheckRunRow[];
}> = ({ check, definition, runs }) => {
  const [runsOpen, setRunsOpen] = useState(false);
  const measure = definition.primaryMeasureKey.replace(/_/g, ' ');
  const items: { label: string; value: React.ReactNode }[] = [
    { label: 'Area', value: check.area },
    { label: 'Grain', value: definition.grain.replace(/_/g, ' ') },
    { label: 'Measure', value: measure },
    { label: 'Source', value: definition.sourceSystem.replace(/_/g, ' ') },
    { label: 'Goes stale after', value: `${definition.staleAfterDays} days` },
  ];
  return (
    <div className="flex flex-col gap-lg-2">
      <div className="flex flex-wrap divide-x divide-border overflow-hidden rounded-[10px] border border-border">
        {items.map((item) => (
          <div key={item.label} className="flex min-w-[150px] flex-1 flex-col gap-xxs px-lg py-md-2">
            <span className="text-body-xs font-medium text-text-subtitle">{item.label}</span>
            <span className="text-body-sm capitalize text-text-primary">{item.value || '–'}</span>
          </div>
        ))}
      </div>
      {definition.nextStep && (
        <div className="flex items-start gap-sm px-md-2">
          <Wrench className="mt-[2px] h-3.5 w-3.5 shrink-0 text-icon-control" strokeWidth={2} aria-hidden="true" />
          <span className="text-body-sm leading-relaxed text-text-subtitle">{definition.nextStep}</span>
        </div>
      )}
      {/* Its own line under the next step: the runs are the check's record, not
          one more fact about its definition. */}
      <div className="flex items-center gap-sm px-md-2">
        <span className="text-body-xs font-medium text-text-subtitle">Run history</span>
        {/* The dotted underline is the whole affordance — no fill, no border.
            `overflow-visible` because the button is shrunk to its line box, and
            Button clips by default: the underline sits below the baseline. */}
        <Button
          variant="link"
          size="sm"
          onClick={() => setRunsOpen(true)}
          className="min-h-0 overflow-visible py-0 text-body-xs font-medium text-text-primary underline decoration-text-caption decoration-dotted underline-offset-[3px] hover:decoration-text-primary"
        >
          View
        </Button>
      </div>
      <RunHistoryModal
        open={runsOpen}
        onClose={() => setRunsOpen(false)}
        runs={runs}
        measure={measure}
      />
    </div>
  );
};

/**
 * One check, and the open issues that trace back to it.
 *
 * Shared by every module, the same way Issue Detail is — a check is identified
 * by its id, so the screen never needs to know which module it came from.
 */
export const CheckDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { state } = useLocation() as { state?: { from?: IssueOrigin } };
  const scope = useIssueCenterScope();
  const [data, setData] = useState<{
    check: IssueCheckRow;
    definition: IssueCheckDefinition;
    issues: IssueRow[];
    runHistory: IssueCheckRunRow[];
  } | null>(null);
  const [error, setError] = useState<DashboardError | null>(null);
  const [loading, setLoading] = useState(true);

  const origin = state?.from ?? ALL_ISSUES_ORIGIN;
  const websiteId = scope.websiteId;

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchCheck(id, websiteId, controller.signal)
      .then((d) => {
        setData(d);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof DashboardError ? e : new DashboardError('Failed to load the check', 500));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, websiteId]);

  if (loading) {
    // The page's own shape: meta line, name and toggle, the definition strip,
    // then the issues table — so nothing jumps when the check lands.
    return (
      <Page>
        <IssueCenterHeader title={origin.label} description={<Breadcrumb origin={origin} />} />
        <div className="flex flex-wrap items-start justify-between gap-md-2">
          <div className="flex min-w-0 flex-col gap-xs">
            <Skeleton variant="text" className="w-[180px]" />
            <Skeleton className="h-6 w-[320px] max-w-full" />
            <Skeleton variant="text" className="w-[140px]" />
          </div>
          <Skeleton className="h-6 w-[90px] rounded-full" />
        </div>
        <div className="flex flex-wrap divide-x divide-border overflow-hidden rounded-[10px] border border-border">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex min-w-[150px] flex-1 flex-col gap-xxs px-lg py-md-2">
              <Skeleton variant="text" className="w-[60px]" />
              <Skeleton variant="text" className="w-[90px]" />
            </div>
          ))}
        </div>
        <IssueTable issues={[]} loading emptyMessage="" />
      </Page>
    );
  }

  if (!data) {
    return (
      <Page>
        <IssueCenterHeader title={origin.label} description={<Breadcrumb origin={origin} />} />
        <EmptyState
          title={error && !error.notFound ? 'Could not load this check' : 'Check not found'}
          description={
            error && !error.notFound
              ? error.message
              : "This check couldn't be found. It may have been removed from the catalog."
          }
        />
      </Page>
    );
  }

  const { check, definition, issues, runHistory } = data;

  return (
    <Page>
      <IssueCenterHeader title={origin.label} description={<Breadcrumb origin={origin} />} />

      {/* Raw text, so it is inset to start on the same vertical as the header's
          title above it — the same treatment as Issue Detail. */}
      <div className="flex flex-wrap items-start justify-between gap-md-2 px-md-2 pt-md">
        <div className="flex min-w-0 flex-col gap-sm">
          <span className="flex flex-wrap items-center gap-xs text-body-xs uppercase tracking-wide text-text-caption">
            <span>{check.area}</span>
            <span>·</span>
            <span className="text-text-subtitle">{check.group}</span>
            {definition.blocksTrust && (
              <>
                <span>·</span>
                <span className="text-text-warning-strong">Blocks trust</span>
              </>
            )}
            {/* Normal case first, then whether the check runs at all. */}
            <CheckStatusBadge enabled={check.enabled} />
          </span>
          <h1 className="text-heading-md font-medium leading-snug text-text-primary">{check.name}</h1>
          {check.description && (
            <p className="max-w-[760px] text-body-sm leading-relaxed text-text-subtitle">
              {check.description}
            </p>
          )}
          {check.lastRunAt && (
            <span className="text-body-xs text-text-caption">Last run {asDate(check.lastRunAt)}</span>
          )}
          {!check.enabled && (
            <span className="text-body-sm leading-relaxed text-text-subtitle">{INACTIVE_NOTE}</span>
          )}
        </div>
      </div>

      <div className="pt-md-2">
        <Definition check={check} definition={definition} runs={runHistory} />
      </div>

      <div className="pt-md-2">
      <Section title={`Current issues (${issues.length})`}>
        <IssueTable
          issues={issues}
          showClient={scope.allClients}
          emptyMessage="No open issues trace back to this check."
          onRowClick={(issue) =>
            navigate(`/issue-center/issues/${issue.fingerprint}`, {
              state: { from: originOf(window.location.pathname) },
            })
          }
        />
      </Section>
      </div>
    </Page>
  );
};

export default CheckDetail;
