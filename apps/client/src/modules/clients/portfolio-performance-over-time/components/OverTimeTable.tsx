// apps/client/src/modules/clients/portfolio-performance-over-time/components/OverTimeTable.tsx
import React, { useMemo, useState } from 'react';
import { FixedSizeList as List, ListChildComponentProps } from 'react-window';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { PortfolioOverTimeFilters, PortfolioOverTimeRow, SortDirection } from '@argos/types';

const METRIC_LABELS: Record<string, string> = {
  impressions: 'Impressions',
  clicks: 'Clicks',
  conversions: 'Conversions',
  convValue: 'Conv. Value',
};

type SortKey = 'entity' | 'weekStart' | 'currentValue' | 'priorValue' | 'yoyPercent';

const ROW_HEIGHT = 40;
const LIST_HEIGHT = 520;

/** Six columns; entity name gets the flexible share. */
const GRID_TEMPLATE = 'minmax(160px, 2fr) 110px 110px 1fr 1fr 100px';

const formatCount = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

interface OverTimeTableProps {
  rows: PortfolioOverTimeRow[];
  filters: PortfolioOverTimeFilters;
}

const OverTimeTable: React.FC<OverTimeTableProps> = ({ rows, filters }) => {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('entity');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const entityLabel = filters.viewLevel === 'client' ? 'Client' : 'Website';
  const metricLabel = METRIC_LABELS[filters.metric] ?? filters.metric;

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = needle
      ? rows.filter((r) => r.entityName.toLowerCase().includes(needle))
      : rows;

    const factor = sortDirection === 'asc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case 'entity':
          return (
            factor *
            (a.entityName.localeCompare(b.entityName) ||
              a.weekStart.localeCompare(b.weekStart))
          );
        case 'weekStart':
          return (
            factor *
            (a.weekStart.localeCompare(b.weekStart) ||
              a.entityName.localeCompare(b.entityName))
          );
        case 'yoyPercent': {
          // Undefined YoY sorts to the bottom in either direction rather than
          // masquerading as the largest decline.
          if (a.yoyPercent === null && b.yoyPercent === null) return 0;
          if (a.yoyPercent === null) return 1;
          if (b.yoyPercent === null) return -1;
          return factor * (a.yoyPercent - b.yoyPercent);
        }
        default:
          return factor * (a[sortKey] - b[sortKey]);
      }
    });
  }, [rows, search, sortKey, sortDirection]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Names read naturally ascending; numbers are most useful largest-first.
      setSortDirection(key === 'entity' || key === 'weekStart' ? 'asc' : 'desc');
    }
  };

  const HeaderCell: React.FC<{
    label: string;
    sortKeyValue: SortKey;
    align?: 'left' | 'right';
  }> = ({ label, sortKeyValue, align = 'left' }) => (
    <button
      onClick={() => toggleSort(sortKeyValue)}
      className={`flex items-center gap-1 px-md py-2 text-body-sm font-medium font-inter
                  text-text-subtitle dark:text-text-subtitle-dark
                  hover:text-text-primary dark:hover:text-text-primary-dark
                  ${align === 'right' ? 'justify-end' : 'justify-start'}`}
    >
      <span>{label}</span>
      {sortKey === sortKeyValue &&
        (sortDirection === 'asc' ? (
          <ArrowUp className="h-3 w-3" strokeWidth={1.6} />
        ) : (
          <ArrowDown className="h-3 w-3" strokeWidth={1.6} />
        ))}
    </button>
  );

  const Row = ({ index, style }: ListChildComponentProps) => {
    const row = visibleRows[index]!;
    const positive = row.yoyPercent !== null && row.yoyPercent > 0;
    const negative = row.yoyPercent !== null && row.yoyPercent < 0;

    return (
      <div
        style={{ ...style, display: 'grid', gridTemplateColumns: GRID_TEMPLATE }}
        className="items-center border-b border-border dark:border-border-dark
                   odd:bg-ui-background dark:odd:bg-ui-background-dark
                   even:bg-ui-sidebar dark:even:bg-ui-sidebar-dark"
      >
        <div className="px-md text-body-sm text-text-primary dark:text-text-primary-dark font-inter truncate">
          {row.entityName}
        </div>
        <div className="px-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {row.weekStart}
        </div>
        <div className="px-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {row.priorWeekStart}
        </div>
        <div className="px-md text-body-sm text-text-primary dark:text-text-primary-dark font-inter text-right">
          {formatCount(row.currentValue)}
        </div>
        <div className="px-md text-body-sm text-text-primary dark:text-text-primary-dark font-inter text-right">
          {formatCount(row.priorValue)}
        </div>
        <div
          className={`px-md text-body-sm font-medium font-inter text-right ${
            positive
              ? 'text-brand-success dark:text-brand-success-dark'
              : negative
              ? 'text-brand-error dark:text-brand-error-dark'
              : 'text-text-subtitle dark:text-text-subtitle-dark'
          }`}
        >
          {formatPercent(row.yoyPercent)}
        </div>
      </div>
    );
  };

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark overflow-hidden">
      <div className="flex items-center justify-between gap-md p-md-2 border-b border-border dark:border-border-dark">
        <div>
          <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            {metricLabel} by {entityLabel.toLowerCase()} and week
          </h3>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mt-1">
            {visibleRows.length.toLocaleString()} of {rows.length.toLocaleString()} rows.
            An em dash means the prior-year week had no data, so the change is undefined.
          </p>
        </div>

        <div className="relative w-64 shrink-0">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-caption dark:text-text-subtitle-dark"
            strokeWidth={1.3}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Filter ${entityLabel.toLowerCase()}s`}
            className="w-full pl-9 pr-md py-2 border border-border dark:border-border-dark rounded-md
                     shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                     bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark
                     text-body-sm font-inter"
          />
        </div>
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: GRID_TEMPLATE }}
        className="border-b border-border dark:border-border-dark bg-ui-sidebar dark:bg-ui-sidebar-dark"
      >
        <HeaderCell label={entityLabel} sortKeyValue="entity" />
        <HeaderCell label="Week Start" sortKeyValue="weekStart" />
        <div className="px-md py-2 text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">
          Prior Week
        </div>
        <HeaderCell label="This Year" sortKeyValue="currentValue" align="right" />
        <HeaderCell label="Last Year" sortKeyValue="priorValue" align="right" />
        <HeaderCell label="YoY %" sortKeyValue="yoyPercent" align="right" />
      </div>

      {visibleRows.length === 0 ? (
        <div className="p-md-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          No rows match this filter.
        </div>
      ) : (
        <List
          height={Math.min(LIST_HEIGHT, visibleRows.length * ROW_HEIGHT)}
          itemCount={visibleRows.length}
          itemSize={ROW_HEIGHT}
          width="100%"
        >
          {Row}
        </List>
      )}
    </div>
  );
};

export default OverTimeTable;
