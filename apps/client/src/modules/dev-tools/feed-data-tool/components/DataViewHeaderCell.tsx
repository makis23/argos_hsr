// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewHeaderCell.tsx
//
// One column header in the Data View preview.
//
// The header does more than name the column: it carries the sort (with its
// position, when several are stacked), the filter, the pin, the resize handle,
// and a fill-rate bar profiling the whole collection rather than the visible
// page. That last part is the point — an analyst should be able to see that
// `gtin` is 40% empty without running anything.

import React from 'react';
import { ArrowDown, ArrowUp, BarChart3, Filter, Pin } from 'lucide-react';
import type { DataViewColumnFilter, DataViewColumnStats, DataViewSort } from '@argos/types';

interface DataViewHeaderCellProps {
  column: string;
  label: string;
  importLabel?: string;
  colorDotClass?: string;

  sort: DataViewSort | undefined;
  /** 1-based position when more than one sort is active; null when single. */
  sortRank: number | null;
  /** Shift-click adds this column as an extra sort key rather than replacing. */
  onSort: (column: string, additive: boolean) => void;

  filter: DataViewColumnFilter | undefined;
  isFilterOpen: boolean;
  /** `anchor` is the filter button's viewport rect, for popover placement. */
  onFilterToggle: (column: string | null, anchor?: DOMRect) => void;

  /**
   * Column profiling. Optional: a consumer whose columns are not free-form
   * values (the Merchant Center comparison, whose cells hold one state
   * character) has no fill rate or distinct count worth showing, and omitting
   * `onShowValues` hides the profiling strip and the distinct-values button
   * rather than rendering affordances that lead nowhere.
   */
  stats?: DataViewColumnStats | undefined;
  statsLoading?: boolean;
  onShowValues?: (column: string) => void;

  isPinned: boolean;
  onTogglePin: (column: string) => void;

  width?: number;
  onResizeStart: (column: string, startX: number) => void;

  /**
   * Distance from the top of the scroll container. Non-zero when the import
   * source legend occupies the first header row, so the two rows stack instead
   * of the column names landing underneath the source names.
   */
  stickyTop: number;
  /** Sticky left offset for a frozen column. Undefined when not pinned. */
  stickyLeft?: number;
}

/** Compact count: 12,400 reads as 12.4k in a header that has no room. */
const compact = (n: number): string => {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}m`;
};

/** Numeric range, trimmed to something that fits under a column name. */
const compactNumber = (n: number): string => {
  if (Number.isInteger(n) && Math.abs(n) < 1_000_000) return String(n);
  if (Math.abs(n) >= 1_000_000) return n.toExponential(1);
  return n.toFixed(2);
};

const DataViewHeaderCell: React.FC<DataViewHeaderCellProps> = ({
  column,
  label,
  importLabel,
  colorDotClass,
  sort,
  sortRank,
  onSort,
  filter,
  isFilterOpen,
  onFilterToggle,
  stats,
  statsLoading,
  onShowValues,
  isPinned,
  onTogglePin,
  width,
  onResizeStart,
  stickyTop,
  stickyLeft,
}) => {
  const sizing = width
    ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` }
    : { minWidth: '120px' };

  const fillPct = stats && stats.total > 0 ? (stats.filled / stats.total) * 100 : null;

  // The bar is a health signal, so it is colour-coded rather than uniform: a
  // fully-populated column should read as fine at a glance, a mostly-empty one
  // as a problem, without anyone reading the number.
  const fillTone =
    fillPct === null ? ''
    : fillPct >= 99.5 ? 'bg-brand-success dark:bg-brand-success-dark'
    : fillPct >= 75 ? 'bg-brand-primary dark:bg-brand-primary-dark'
    : fillPct >= 25 ? 'bg-brand-warning dark:bg-brand-warning-dark'
    : 'bg-brand-error dark:bg-brand-error-dark';

  const statsTitle = stats
    ? [
        `${stats.filled.toLocaleString()} of ${stats.total.toLocaleString()} rows populated`,
        `${stats.distinct.toLocaleString()}${stats.distinctCapped ? '+' : ''} distinct values`,
        stats.numeric
          ? `min ${stats.numeric.min} · max ${stats.numeric.max} · avg ${stats.numeric.avg.toFixed(2)}`
          : null,
        'Click to list every value',
      ].filter(Boolean).join('\n')
    : 'Column statistics';

  return (
    <th
      className={`px-3 py-2 font-medium text-xs uppercase tracking-wide align-top group
        bg-container-grey dark:bg-container-grey-dark
        ${isPinned ? 'z-40 border-r border-border dark:border-border-dark' : 'z-30'}`}
      style={{
        ...sizing,
        position: 'sticky',
        top: `${stickyTop}px`,
        ...(stickyLeft !== undefined ? { left: `${stickyLeft}px` } : {}),
      }}
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          {colorDotClass && (
            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${colorDotClass}`} title={importLabel} />
          )}

          <button
            onClick={(e) => onSort(column, e.shiftKey)}
            className="flex items-center gap-1 min-w-0 hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors"
            title={`${importLabel ? `${label} (${importLabel})` : label}\nClick to sort · Shift+click to add a sort key`}
          >
            <span className="truncate">{label}</span>
            {sort && (
              <span className="flex items-center flex-shrink-0 text-brand-primary dark:text-brand-primary-dark">
                {sort.direction === 'asc'
                  ? <ArrowUp className="w-3 h-3" strokeWidth={2} />
                  : <ArrowDown className="w-3 h-3" strokeWidth={2} />}
                {sortRank !== null && (
                  <span className="text-[9px] font-semibold leading-none">{sortRank}</span>
                )}
              </span>
            )}
          </button>

          <div className="flex items-center gap-0.5 ml-auto flex-shrink-0">
            {onShowValues && (
            <button
              onClick={() => onShowValues(column)}
              className="p-0.5 rounded transition-colors text-text-caption dark:text-text-caption-dark
                hover:bg-ui-background dark:hover:bg-ui-background-dark
                hover:text-brand-primary dark:hover:text-brand-primary-dark"
              title="Show distinct values"
            >
              <BarChart3 className="w-3 h-3" strokeWidth={1.8} />
            </button>
            )}

            <button
              onClick={() => onTogglePin(column)}
              className={`p-0.5 rounded transition-colors hover:bg-ui-background dark:hover:bg-ui-background-dark ${
                isPinned
                  ? 'text-brand-primary dark:text-brand-primary-dark'
                  : 'text-text-caption dark:text-text-caption-dark opacity-0 group-hover:opacity-100'
              }`}
              title={isPinned ? 'Unfreeze column' : 'Freeze to the left'}
            >
              <Pin className="w-3 h-3" strokeWidth={1.8} />
            </button>

            <button
              onClick={(e) => onFilterToggle(
                isFilterOpen ? null : column,
                e.currentTarget.getBoundingClientRect()
              )}
              className={`p-0.5 rounded transition-colors hover:bg-ui-background dark:hover:bg-ui-background-dark ${
                filter
                  ? 'text-brand-primary dark:text-brand-primary-dark'
                  : 'text-text-caption dark:text-text-caption-dark'
              }`}
              title="Filter column"
            >
              <Filter className="w-3 h-3" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Fill rate + cardinality, profiled over the whole collection. */}
        {onShowValues && (
        <button
          onClick={() => onShowValues(column)}
          className="flex flex-col gap-0.5 text-left"
          title={statsTitle}
        >
          <div className="h-1 w-full rounded-full overflow-hidden bg-border dark:bg-border-dark">
            {fillPct !== null && (
              <div className={`h-full rounded-full ${fillTone}`} style={{ width: `${fillPct}%` }} />
            )}
          </div>
          <span className="text-[9px] font-normal normal-case tracking-normal font-inter truncate
            text-text-caption dark:text-text-caption-dark">
            {statsLoading && !stats && 'profiling...'}
            {stats && fillPct !== null && (
              <>
                {fillPct.toFixed(fillPct === 100 || fillPct === 0 ? 0 : 1)}% filled
                {' · '}
                {compact(stats.distinct)}{stats.distinctCapped ? '+' : ''} distinct
                {stats.numeric && ` · ${compactNumber(stats.numeric.min)}–${compactNumber(stats.numeric.max)}`}
              </>
            )}
          </span>
        </button>
        )}
      </div>

      {/* Resize handle */}
      <div
        className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize opacity-0 group-hover:opacity-100
          hover:bg-brand-primary/20 transition-opacity"
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onResizeStart(column, e.clientX);
        }}
      />
    </th>
  );
};

export default DataViewHeaderCell;
