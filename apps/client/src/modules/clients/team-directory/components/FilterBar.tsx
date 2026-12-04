// apps/client/src/modules/clients/team-directory/components/FilterBar.tsx
import { X } from 'lucide-react';
import { FilterState, FilterKey, FILTER_LABELS, DEFAULT_FILTERS, UNASSIGNED, optionsFor, countActiveFilters } from '../filters';
import type { FlatSite } from '@argos/types';

/** Human label for a raw option value. */
function optionLabel(key: FilterKey, value: string, statusLabels: Record<string, string>): string {
  if (value === UNASSIGNED) return 'Unassigned';
  return statusLabels[value] ?? value;
}

function FilterSelect({
  filterKey,
  rows,
  filters,
  onChange,
  statusLabels,
}: {
  filterKey: FilterKey;
  rows: FlatSite[];
  filters: FilterState;
  onChange: (key: FilterKey, value: string) => void;
  statusLabels: Record<string, string>;
}) {
  const options = optionsFor(rows, filters, filterKey);
  const value = filters[filterKey];
  const isDefault = value === DEFAULT_FILTERS[filterKey];

  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
        {FILTER_LABELS[filterKey]}
      </span>
      <select
        value={value}
        onChange={e => onChange(filterKey, e.target.value)}
        className={`w-full rounded-md border px-2 py-1.5 text-xs bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-primary/40 focus:border-brand-primary ${
          isDefault
            ? 'border-gray-200 dark:border-gray-700'
            : 'border-brand-primary text-brand-primary dark:text-brand-primary font-medium'
        }`}
      >
        <option value="">All</option>
        {options.map(option => (
          <option key={option} value={option}>
            {optionLabel(filterKey, option, statusLabels)}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function FilterBar({
  rows,
  filters,
  onChange,
  onReset,
  statusLabels,
  visibleCount,
  totalCount,
}: {
  rows: FlatSite[];
  filters: FilterState;
  onChange: (key: FilterKey, value: string) => void;
  onReset: () => void;
  statusLabels: Record<string, string>;
  visibleCount: number;
  totalCount: number;
}) {
  const activeCount = countActiveFilters(filters);

  const select = (key: FilterKey) => (
    <FilterSelect
      key={key}
      filterKey={key}
      rows={rows}
      filters={filters}
      onChange={onChange}
      statusLabels={statusLabels}
    />
  );

  return (
    <div className="rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40 p-3 space-y-3">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 xl:grid-cols-11">
        {select('clientStatus')}
        {select('clientName')}
        {select('siteName')}
        {select('csm')}
        {select('seoAnalyst')}
        {select('seoSpecialist')}
        {select('semAnalyst')}
        {select('semSpecialist')}
        {select('productDataAnalyst')}
        {select('seoStatus')}
        {select('semGoogleStatus')}
        {select('semMicrosoftStatus')}
        {select('productDataStatus')}
      </div>

      <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>
          Showing <span className="font-semibold text-gray-700 dark:text-gray-200">{visibleCount}</span>
          {' of '}
          {totalCount} {totalCount === 1 ? 'site' : 'sites'}
        </span>
        {activeCount > 0 && (
          <button
            className="flex items-center gap-1 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
            onClick={onReset}
          >
            <X className="w-3 h-3" />
            Clear filters ({activeCount})
          </button>
        )}
      </div>
    </div>
  );
}
