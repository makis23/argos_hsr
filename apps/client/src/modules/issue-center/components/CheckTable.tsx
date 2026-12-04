// apps/client/src/modules/issue-center/components/CheckTable.tsx
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import type { IssueCheckRow } from '@argos/types';

import {
  Badge,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { originOf } from './issueOrigin';
import { CheckStatusBadge } from './CheckStatusBadge';
import { cn } from '@/lib/utils';
import { formatDate as asDate } from '../formatDate';

/** Catalog order: what is wrong, then what is missing, then the account-wide ones. */
const GROUPS: IssueCheckRow['group'][] = ['Condition', 'Absence', 'Universal'];


/**
 * What the check's last run said. Whether the check is switched on at all is a
 * separate fact, reported by the Status badge beside it.
 */
const Status: React.FC<{ check: IssueCheckRow }> = ({ check }) => {
  const Icon = check.stale ? AlertTriangle : CheckCircle2;
  const tone = check.stale ? 'text-icon-warning' : 'text-icon-success';
  const found =
    check.issueCount === 0
      ? 'No issues found'
      : `${check.issueCount} issue${check.issueCount === 1 ? '' : 's'} found`;
  return (
    <span className="flex items-start gap-xs">
      <Icon className={cn('mt-[2px] h-3.5 w-3.5 shrink-0', tone)} strokeWidth={2} aria-hidden="true" />
      <span className="flex min-w-0 flex-col">
        <span className="text-body-sm text-text-primary">
          {check.lastRunAt
            ? check.stale
              ? `Not confirmed since ${asDate(check.lastRunAt)}`
              : asDate(check.lastRunAt)
            : 'Never run'}
        </span>
        <span className="text-body-xs text-text-caption">{found}</span>
      </span>
    </span>
  );
};

const Section: React.FC<{
  group: string;
  checks: IssueCheckRow[];
}> = ({ group, checks }) => {
  const navigate = useNavigate();
  return (
    <div className="flex flex-col gap-md">
      <span className="flex items-baseline gap-sm">
        <span className="text-body-md font-medium text-text-primary">{group}</span>
        <span className="text-body-xs text-text-caption">
          {checks.length} check{checks.length === 1 ? '' : 's'}
        </span>
      </span>

      <div className="overflow-hidden rounded-[10px] border border-border">
        <Table className="w-full border-collapse">
          <TableHeader>
            <TableRow className="bg-container-grey">
              {['Check', 'Area', 'Last run', 'Status', ''].map((h) => (
                <TableHead
                  key={h}
                  className="px-lg py-md text-left text-body-xs font-medium uppercase tracking-wide text-text-subtitle"
                >
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {checks.map((check) => (
              <TableRow
                key={check.id}
                onClick={() =>
                  navigate(`/issue-center/checks/${check.id}`, {
                    state: { from: originOf(window.location.pathname) },
                  })
                }
                className="cursor-pointer border-t border-border transition-colors hover:bg-ui-hover"
              >
                <TableCell className="px-lg py-md-2 align-top text-body-sm font-medium text-text-primary">
                  {check.name}
                </TableCell>
                <TableCell className="px-lg py-md-2 align-top">
                  <Badge size="sm" appearance="soft" icon={null}>
                    {check.area}
                  </Badge>
                </TableCell>
                <TableCell className="px-lg py-md-2 align-top">
                  <Status check={check} />
                </TableCell>
                {/* The check's global setting, reported not set. The badge
                    carries its own tooltip, so the cell keeps the row's click. */}
                <TableCell className="px-lg py-md-2 align-top">
                  <CheckStatusBadge enabled={check.enabled} />
                </TableCell>
                <TableCell className="px-lg py-md-2 text-right align-top">
                  <ChevronRight className="inline h-4 w-4 text-text-caption" strokeWidth={2} aria-hidden="true" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export const CheckTable: React.FC<{
  checks: IssueCheckRow[];
  loading?: boolean;
  moduleLabel: string;
}> = ({ checks, loading = false, moduleLabel }) => {
  if (loading) {
    // The section heading and a few rows, so the tab holds its shape while the
    // inventory loads rather than collapsing to a spinner.
    return (
      <div className="flex flex-col gap-md">
        <Skeleton variant="text" className="w-[120px]" />
        <div className="overflow-hidden rounded-[10px] border border-border">
          <div className="flex items-center gap-lg bg-container-grey px-lg py-md">
            {['w-[90px]', 'w-[60px]', 'w-[70px]', 'w-[60px]'].map((w) => (
              <Skeleton key={w} variant="text" className={w} />
            ))}
          </div>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-start gap-lg border-t border-border px-lg py-md-2">
              <Skeleton variant="text" className="w-[200px]" />
              <Skeleton className="h-5 w-[90px]" />
              <div className="flex flex-col gap-xs">
                <Skeleton variant="text" className="w-[100px]" />
                <Skeleton variant="text" className="w-[70px]" />
              </div>
              <Skeleton className="h-5 w-[36px] rounded-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!checks.length) {
    return (
      <EmptyState
        title="No checks defined yet"
        description={`No ${moduleLabel} checks are registered on the platform. When one is added it appears here with its own run history.`}
      />
    );
  }

  return (
    <div className="flex flex-col gap-xl">
      {GROUPS.filter((g) => checks.some((c) => c.group === g)).map((group) => (
        <Section
          key={group}
          group={group}
          checks={checks.filter((c) => c.group === group)}
        />
      ))}
    </div>
  );
};
