// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewFilterChips.tsx
//
// The active-filter bar above the Data View table.
//
// Filters live in the column headers, which in a sixty-column feed means an
// active filter can sit far off the right edge of the screen — invisible, while
// quietly explaining why the row count looks wrong. Every filter that is
// actually narrowing the view gets a chip here, removable on the spot.

import React from 'react';
import { Search, X } from 'lucide-react';
import {
  DATA_VIEW_LIST_OPERATORS,
  DATA_VIEW_OPERATOR_LABELS,
  DATA_VIEW_UNARY_OPERATORS,
  type DataViewColumnFilter,
  type DataViewColumnFilters,
} from '@argos/types';

interface DataViewFilterChipsProps {
  filters: DataViewColumnFilters;
  globalSearch: string;
  onRemoveFilter: (column: string) => void;
  onClearSearch: () => void;
  onClearAll: () => void;
  formatColumn: (column: string) => string;
  /**
   * Opens an editor for this chip's filter. Optional — without it the chip
   * label stays plain text, which is what consumers that have no filter
   * builder of their own want.
   */
  onEditFilter?: (column: string) => void;
}

/** The operand as it should read inside a chip — short, and never misleading. */
const describeOperand = (filter: DataViewColumnFilter): string => {
  if (DATA_VIEW_UNARY_OPERATORS.includes(filter.op)) return '';
  if (filter.op === 'between') return `${filter.value ?? ''} – ${filter.value2 ?? ''}`;
  if (DATA_VIEW_LIST_OPERATORS.includes(filter.op)) {
    const items = (filter.value ?? '').split(/[\r\n,]+/).map(v => v.trim()).filter(Boolean);
    // A pasted list of 400 SKUs must not be spelled out in the bar.
    if (items.length > 2) return `${items.slice(0, 2).join(', ')} +${items.length - 2} more`;
    return items.join(', ');
  }
  return filter.value ?? '';
};

const DataViewFilterChips: React.FC<DataViewFilterChipsProps> = ({
  filters,
  globalSearch,
  onRemoveFilter,
  onClearSearch,
  onClearAll,
  formatColumn,
  onEditFilter,
}) => {
  const entries = Object.entries(filters);
  if (entries.length === 0 && !globalSearch.trim()) return null;

  const chipClass = `flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-full border
    border-border-primary dark:border-border-primary-dark
    bg-container-info-muted dark:bg-container-info-muted-dark`;

  return (
    <div className="flex items-center flex-wrap gap-2 rounded-lg px-3 py-2
      bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark">
      <span className="text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
        Filtered by
      </span>

      {globalSearch.trim() && (
        <span className={chipClass}>
          <Search className="w-3 h-3 text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.8} />
          <span className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark max-w-[220px] truncate">
            &quot;{globalSearch.trim()}&quot;
          </span>
          <button
            onClick={onClearSearch}
            className="p-0.5 rounded-full hover:bg-ui-background dark:hover:bg-ui-background-dark
              text-text-caption dark:text-text-caption-dark"
            title="Clear search"
          >
            <X className="w-3 h-3" strokeWidth={2} />
          </button>
        </span>
      )}

      {entries.map(([column, filter]) => {
        const operand = describeOperand(filter);
        const label = (
          <>
            <span className="font-medium">{formatColumn(column)}</span>
            <span className="text-text-subtitle dark:text-text-subtitle-dark"> {DATA_VIEW_OPERATOR_LABELS[filter.op]}</span>
            {operand && <span> {operand}</span>}
          </>
        );

        return (
          <span key={column} className={chipClass}>
            {onEditFilter ? (
              <button
                onClick={() => onEditFilter(column)}
                className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark max-w-[300px] truncate
                  text-left hover:underline"
                title="Edit filter"
              >
                {label}
              </button>
            ) : (
              <span className="text-body-xs font-inter text-text-primary dark:text-text-primary-dark max-w-[300px] truncate">
                {label}
              </span>
            )}
            <button
              onClick={() => onRemoveFilter(column)}
              className="p-0.5 rounded-full hover:bg-ui-background dark:hover:bg-ui-background-dark
                text-text-caption dark:text-text-caption-dark"
              title="Remove filter"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </button>
          </span>
        );
      })}

      <button
        onClick={onClearAll}
        className="ml-auto text-body-xs font-inter text-brand-primary dark:text-brand-primary-dark hover:underline"
      >
        Clear all
      </button>
    </div>
  );
};

export default DataViewFilterChips;
