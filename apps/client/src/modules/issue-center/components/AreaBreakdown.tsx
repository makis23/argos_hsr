// apps/client/src/modules/issue-center/components/AreaBreakdown.tsx
import React from 'react';
import type { IssueRow } from '@argos/types';
import { ISSUE_AREA_LABELS } from '@argos/types';

import { Skeleton, WithTooltip } from '@/components/ui';
import { cn } from '@/lib/utils';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

const SEVERITY_DOT: Record<(typeof SEVERITIES)[number], string> = {
  critical: 'bg-brand-error',
  high: 'bg-brand-warning',
  medium: 'bg-brand-primary',
  low: 'bg-text-caption',
};

/** The catalog area an issue belongs under; unmapped values keep their own name. */
export const areaOf = (issue: IssueRow): string =>
  ISSUE_AREA_LABELS[issue.area.replace(/ /g, '_')] ?? issue.area;

const countsFor = (issues: IssueRow[]) =>
  SEVERITIES.reduce(
    (acc, s) => ({ ...acc, [s]: issues.filter((i) => i.severity === s).length }),
    {} as Record<(typeof SEVERITIES)[number], number>,
  );

/**
 * The four-tier breakdown behind every card, shown on hover.
 *
 * No text colours: the tooltip is a dark surface in both themes, so its own
 * foreground is the right one. Setting `text-text-primary` here painted
 * near-black text on it in light mode.
 */
const Tiers: React.FC<{ issues: IssueRow[] }> = ({ issues }) => {
  const counts = countsFor(issues);
  return (
    <div className="flex w-[160px] flex-col gap-xs">
      {SEVERITIES.map((s) => (
        <div key={s} className="flex items-center justify-between gap-md">
          <span className="flex items-center gap-xs">
            <span className={cn('h-[7px] w-[7px] rounded-full', SEVERITY_DOT[s])} />
            <span className="text-body-xs capitalize opacity-70">{s}</span>
          </span>
          <span className="text-body-xs font-medium tabular-nums">{counts[s]}</span>
        </div>
      ))}
    </div>
  );
};

const Card: React.FC<{ label: string; issues: IssueRow[] }> = ({ label, issues }) => {
  const counts = countsFor(issues);
  // The face is the area's own total. It used to be critical / high alone,
  // which reads 0 on an area that has issues — and most issues here are medium,
  // so nearly every card said zero while its list was full. Critical and high
  // keep their own line beneath, and all four tiers stay in the tooltip.
  const severe = counts.critical > 0 || counts.high > 0;

  return (
    <WithTooltip content={<Tiers issues={issues} />}>
      <div
        className={cn(
          'flex min-w-0 flex-1 cursor-default flex-col gap-xxs rounded-[10px] border border-border',
          'bg-container-white p-md-2 text-left',
        )}
      >
        <span className="truncate text-body-xs text-text-subtitle">{label}</span>
        <span
          className={cn(
            'text-heading-md font-medium',
            issues.length > 0 ? 'text-text-primary' : 'text-text-caption',
          )}
        >
          {issues.length}
        </span>
        <span className="h-4 text-body-xs">
          {severe ? (
            <>
              {counts.critical > 0 && (
                <span className="text-brand-error">{counts.critical} critical</span>
              )}
              {counts.critical > 0 && counts.high > 0 && (
                <span className="text-text-caption"> · </span>
              )}
              {counts.high > 0 && <span className="text-brand-warning">{counts.high} high</span>}
            </>
          ) : null}
        </span>
      </div>
    </WithTooltip>
  );
};

/**
 * One card per catalog area, with a leading total card.
 *
 * Trust-blocking issues are left out of the per-area cards — they are
 * cross-cutting rather than "in" an area — so the area columns sum to less than
 * the total card. The total card counts everything, which is why it is the one
 * that always matches the severity legend.
 */
export const AreaBreakdown: React.FC<{
  label: string;
  areas: string[];
  issues: IssueRow[];
  loading?: boolean;
}> = ({ label, areas, issues, loading = false }) => {
  const inAreas = issues.filter((i) => !i.blocksTrust);

  if (loading) {
    // The same number of cards at the same size: the strip holds its place
    // rather than collapsing and pushing the list up.
    return (
      <div className="flex flex-wrap gap-md-2">
        {[label, ...areas].map((key) => (
          <div
            key={key}
            className="flex min-w-0 flex-1 flex-col gap-xxs rounded-[10px] border border-border bg-container-white p-md-2"
          >
            <Skeleton variant="text" className="w-[70%]" />
            <Skeleton className="mt-xxs h-6 w-[40px]" />
            <span className="h-4" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-md-2">
      <Card label={label} issues={issues} />
      {areas.map((area) => (
        <Card key={area} label={area} issues={inAreas.filter((i) => areaOf(i) === area)} />
      ))}
    </div>
  );
};
