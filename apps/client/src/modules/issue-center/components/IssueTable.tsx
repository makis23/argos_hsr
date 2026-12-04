// apps/client/src/modules/issue-center/components/IssueTable.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Clock, Wrench } from 'lucide-react';

import { VariableSizeList, type ListChildComponentProps } from 'react-window';
import {
  Badge,
  Skeleton,
  Table,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  WithTooltip,
  type DataTableColumn,
} from '@/components/ui';
import { cn } from '@/lib/utils';
import { formatDate } from '../formatDate';
import { ISSUE_MODULE_LABELS, type IssueRow } from '@argos/types';

/** Severity drives the chip's colour; the word is always shown beside it. */
const SEVERITY_VARIANT = {
  critical: 'error',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
} as const;

/** Why Reopened is a judgement rather than a fact. */
const REOPENED_NOTE =
  "Approximate: reopen dates aren't recorded, so this marks issues that have reopened before and were seen in the latest run.";

const SEVERITY_RANK: Record<IssueRow['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const CHANGE_LABEL: Record<NonNullable<IssueRow['change']>, string> = {
  new: 'New',
  changed: 'Changed',
  reopened: 'Reopened',
  stale: 'Stale',
};

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * How far the figure moved since the issue was last seen. The arrow and the sign
 * both carry the direction, so colour is never the only signal.
 */
const DeltaFigure: React.FC<{ delta: number; improving?: boolean }> = ({ delta, improving }) => {
  const Arrow = improving ? ArrowDown : ArrowUp;
  return (
    <span
      className={cn(
        'flex items-center gap-0.5 text-body-xs font-medium tabular-nums',
        improving ? 'text-text-success-strong' : 'text-text-error-strong',
      )}
    >
      <Arrow className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
      {delta}%
    </span>
  );
};

/**
 * Rows measure themselves. A fixed height clipped the real rows — several
 * checks emit six chips, which no single line holds — so each row reports its
 * own height and the list re-measures from there.
 */
const ESTIMATED_ROW = 96;
/** Leaves room for the chrome above the table before the list starts scrolling. */
const VIEWPORT_RESERVE = 320;

/** How long since it was first seen: 3d, 2w, 4mo. */
function ageOf(firstSeen: string): string {
  const days = Math.max(0, Math.floor((Date.now() - new Date(firstSeen).getTime()) / 86_400_000));
  if (days < 1) return 'today';
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

/**
 * The issue row format, shared by every Issue Center screen.
 *
 * `showModule` is off everywhere except All Issues: on a screen that is already
 * scoped to one module, the column repeats the page title on every row.
 */
export const IssueTable: React.FC<{
  issues: IssueRow[];
  showModule?: boolean;
  /**
   * Shown only under All Clients, where a row could belong to any of them —
   * with one website selected every row is the same client, so the column
   * would repeat the header.
   */
  showClient?: boolean;
  loading?: boolean;
  /** Caps the rows shown; the list scrolls rather than paginating. */
  maxRows?: number;
  emptyMessage?: React.ReactNode;
  /** A last row inside the table, spanning every column. */
  footerRow?: React.ReactNode;
  onRowClick?: (issue: IssueRow) => void;
  className?: string;
}> = ({ issues, showModule = false, showClient = false, loading = false, maxRows, emptyMessage, footerRow, onRowClick, className }) => {
  const columns: DataTableColumn<IssueRow>[] = [
    {
      header: 'Issue',
      className: 'flex-[3] min-w-[320px]',
      accessor: (row) => (
        <div className="flex flex-col gap-sm">
          {/* Real titles run to a full sentence. Two lines, then the rest on
              hover — the same treatment as the Next step column. */}
          <WithTooltip content={row.title}>
            <span className="line-clamp-2 text-body-sm text-text-primary">{row.title}</span>
          </WithTooltip>
          {/* Wraps rather than clips. Each chip still never breaks in half. */}
          <div className="flex min-w-0 flex-wrap gap-xs">
            <Badge size="sm" appearance="soft" icon={null} className="whitespace-nowrap">
              {row.area}
            </Badge>
            {row.measures.map((m) => (
              <Badge key={m} size="sm" appearance="soft" icon={null} className="whitespace-nowrap">
                {m}
              </Badge>
            ))}
          </div>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.title,
    },
    {
      header: 'Severity',
      className: 'w-[110px] shrink-0',
      accessor: (row) => (
        // Wrapped: a bare inline-flex badge sits on a line box, which starts it
        // a few pixels below the block-level cells beside it.
        <span className="flex">
          <Badge size="sm" variant={SEVERITY_VARIANT[row.severity]} appearance="soft" icon={null}>
            {sentence(row.severity)}
          </Badge>
        </span>
      ),
      sortable: true,
      sortValue: (row) => SEVERITY_RANK[row.severity],
    },
    {
      header: 'Status',
      className: 'w-[130px] shrink-0',
      accessor: (row) => (
        <div className="flex flex-col items-start gap-xs">
          <span className="inline-flex items-center gap-1">
            {row.change === 'reopened' ? (
              <WithTooltip content={REOPENED_NOTE}>
                {/* tabIndex so the note is reachable by keyboard, not hover
                    alone — Radix opens the tooltip on focus. */}
                <span tabIndex={0} className="rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary">
                  <Badge size="sm" appearance="soft" icon={null}>
                    {CHANGE_LABEL.reopened}
                  </Badge>
                </span>
              </WithTooltip>
            ) : row.change ? (
              <Badge size="sm" appearance="soft" icon={null}>
                {CHANGE_LABEL[row.change]}
              </Badge>
            ) : (
              /* None of the four labels applies. Said plainly and muted, rather
                 than left blank, which reads as a row that failed to load. */
              <Badge size="sm" appearance="soft" icon={null} className="text-text-caption">
                Unchanged
              </Badge>
            )}
            {row.change === 'stale' && (
              <WithTooltip content="The check hasn't confirmed this recently — the last known result is shown, but not verified.">
                <Clock className="h-3 w-3 shrink-0 text-text-caption" strokeWidth={2} aria-hidden="true" />
              </WithTooltip>
            )}
          </span>
          {row.delta !== undefined && <DeltaFigure delta={row.delta} improving={row.improving} />}
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.change ?? '',
    },
    ...(showClient
      ? ([
          {
            header: 'Client / Website',
            className: 'w-[170px] shrink-0',
            accessor: (row) => (
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body-sm text-text-primary">{row.clientName}</span>
                <span className="truncate text-body-xs text-text-caption">
                  {row.websiteName ?? '–'}
                </span>
              </span>
            ),
            sortable: true,
            sortValue: (row) => `${row.clientName} ${row.websiteName ?? ''}`,
          },
        ] as DataTableColumn<IssueRow>[])
      : []),
    ...(showModule
      ? ([
          {
            header: 'Module',
            className: 'w-[130px] shrink-0',
            accessor: (row) => (
              <span className="flex">
                <Badge size="sm" appearance="soft" icon={null} className="whitespace-nowrap">
                  {ISSUE_MODULE_LABELS[row.module]}
                </Badge>
              </span>
            ),
            sortable: true,
            sortValue: (row) => row.module,
          },
        ] as DataTableColumn<IssueRow>[])
      : []),
    {
      header: 'Age',
      className: 'w-[80px] whitespace-nowrap',
      accessor: (row) => (
        <WithTooltip content={`Found ${formatDate(row.firstSeen)} · Last confirmed ${formatDate(row.lastSeen)}`}>
          {/* A chip like Status and Module: the row's labels all read the same
              way, and the dates stay on the tooltip. */}
          <span className="flex">
            <Badge size="sm" appearance="soft" icon={null} className="tabular-nums">
              {ageOf(row.firstSeen)}
            </Badge>
          </span>
        </WithTooltip>
      ),
      sortable: true,
      sortValue: (row) => row.firstSeen,
    },
    {
      header: 'Next step',
      className: 'flex-[2] min-w-[200px]',
      // Not every check defines advice yet, and a lone icon beside an empty
      // cell reads as a rendering fault rather than as "none".
      accessor: (row) =>
        !row.nextStep && row.change !== 'stale' ? null : (
        <WithTooltip content={row.nextStep}>
          <span className="flex min-w-0 max-w-[280px] items-center gap-xs">
            {row.change === 'stale' ? (
              <Clock className="h-3.5 w-3.5 shrink-0 text-text-warning-strong" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Wrench className="h-3.5 w-3.5 shrink-0 text-icon-control" strokeWidth={2} aria-hidden="true" />
            )}
            <span
              className={cn(
                'truncate text-body-sm',
                row.change === 'stale' ? 'text-text-warning-strong' : 'text-text-subtitle',
              )}
            >
              {row.nextStep}
            </span>
          </span>
        </WithTooltip>
      ),
    },
  ];

  const [sort, setSort] = useState<{ index: number; dir: 'asc' | 'desc' } | null>(null);

  const rows = useMemo(() => {
    const list = maxRows ? issues.slice(0, maxRows) : issues;
    if (!sort) return list;
    const col = columns[sort.index];
    if (!col?.sortValue) return list;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = col.sortValue!(a) ?? '';
      const y = col.sortValue!(b) ?? '';
      return x === y ? 0 : (x > y ? 1 : -1) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issues, maxRows, sort]);

  const toggleSort = (index: number) =>
    setSort((prev) =>
      prev?.index !== index ? { index, dir: 'asc' } : prev.dir === 'asc' ? { index, dir: 'desc' } : null,
    );

  const listRef = useRef<VariableSizeList>(null);
  const heights = useRef<Record<number, number>>({});

  const reportHeight = useCallback((index: number, height: number) => {
    if (heights.current[index] === height) return;
    heights.current[index] = height;
    listRef.current?.resetAfterIndex(index);
  }, []);

  // Rows change height when the data does, so cached measurements are dropped.
  useEffect(() => {
    heights.current = {};
    listRef.current?.resetAfterIndex(0);
  }, [rows]);

  const Row = ({ index, style }: ListChildComponentProps) => {
    const row = rows[index]!;
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
      const el = ref.current;
      if (!el) return undefined;
      const observer = new ResizeObserver(() => reportHeight(index, el.offsetHeight));
      observer.observe(el);
      reportHeight(index, el.offsetHeight);
      return () => observer.disconnect();
    }, [index]);

    return (
      // react-window owns the positioned wrapper; the row's rule and hover live
      // on the inner element, which is also what reports its height.
      <div style={style}>
        <div
          ref={ref}
          onClick={onRowClick ? () => onRowClick(row) : undefined}
          // A clickable row has to answer the keyboard too. Only the rows
          // react-window has mounted are reachable, which is the same set the
          // reader can see — tabbing past the viewport scrolls it into view.
          role={onRowClick ? 'button' : undefined}
          tabIndex={onRowClick ? 0 : undefined}
          onKeyDown={
            onRowClick
              ? (event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  // Space scrolls the list otherwise.
                  event.preventDefault();
                  onRowClick(row);
                }
              : undefined
          }
          className={cn(
            'flex w-full border-b border-divider transition-colors hover:bg-container-grey/60',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-primary',
            onRowClick && 'cursor-pointer',
          )}
        >
          <div role="row" className="flex w-full">
            {columns.map((col, i) => (
              <div
                key={i}
                role="cell"
                className={cn(
                  // TableCell's own classes, on a div.
                  'px-md-2 py-md-2 align-top text-body-sm text-text-primary',
                  col.align === 'right' && 'text-right',
                  col.align === 'center' && 'text-center',
                  col.className ?? 'flex-1 min-w-0',
                )}
              >
                {typeof col.accessor === 'function' ? col.accessor(row) : String(row[col.accessor])}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    // Shaped like the rows it stands in for — a title line, a chip row, and a
    // block in each of the short columns — so the table doesn't jump when the
    // real rows arrive.
    return (
      <TableContainer className={className}>
        <div className="flex items-center gap-md-2 border-b border-border bg-container-grey px-md-2 py-md">
          {columns.map((col, i) => (
            <div key={i} className={cn(col.className ?? 'flex-1 min-w-0')}>
              <Skeleton variant="text" className="w-[60px]" />
            </div>
          ))}
        </div>
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-start gap-md-2 border-b border-divider px-md-2 py-md-2">
            {columns.map((col, i) => (
              <div key={i} className={cn('flex flex-col gap-sm', col.className ?? 'flex-1 min-w-0')}>
                <Skeleton variant="text" className={i === 0 ? 'w-[80%]' : 'w-[60%]'} />
                {i === 0 && <Skeleton variant="text" className="w-[45%]" />}
              </div>
            ))}
          </div>
        ))}
      </TableContainer>
    );
  }

  if (!rows.length) {
    return (
      <TableContainer className={className}>
        <p className="px-lg py-xl text-center text-body-sm text-text-caption">{emptyMessage}</p>
      </TableContainer>
    );
  }

  // One continuous scroll rather than pages. The list takes what is left of the
  // viewport, so a long list scrolls in place instead of adding a second
  // scrollbar beside the page's own.
  const viewport = typeof window === 'undefined' ? 900 : window.innerHeight;
  const height = Math.min(
    rows.reduce((sum, _, i) => sum + (heights.current[i] ?? ESTIMATED_ROW), 0),
    Math.max(viewport - VIEWPORT_RESERVE, 360),
  );

  return (
    <TableContainer className={className}>
      <Table className="block">
        <TableHeader className="block">
          <TableRow className="flex w-full">
            {columns.map((col, i) => (
              <TableHead
                key={i}
                align={col.align ?? 'left'}
                sortable={col.sortable}
                sortDirection={sort?.index === i ? sort.dir : false}
                onSort={col.sortable ? () => toggleSort(i) : undefined}
                className={cn(col.className ?? 'flex-1 min-w-0')}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      </Table>

      {/* Outside the <table>: react-window renders <div>s, and a <div> inside a
          <table>/<tbody> — or a <tr> inside a <div> — is invalid nesting that
          React warns about and browsers silently re-parent. The header keeps its
          table semantics and its sort affordance; the virtualized rows lay out
          with flex and carry ARIA roles instead. */}
      <div role="rowgroup">
        <VariableSizeList
          ref={listRef}
          height={height}
          itemCount={rows.length}
          itemSize={(i) => heights.current[i] ?? ESTIMATED_ROW}
          estimatedItemSize={ESTIMATED_ROW}
          width="100%"
          itemKey={(i) => rows[i]!.fingerprint}
        >
          {Row}
        </VariableSizeList>
      </div>
      {footerRow}
    </TableContainer>
  );
};
