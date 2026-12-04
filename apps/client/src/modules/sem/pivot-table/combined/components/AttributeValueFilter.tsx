// apps/client/src/modules/sem/pivot-table/combined/components/AttributeValueFilter.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Filter, X } from 'lucide-react';
import { COMBINED_NO_VALUE } from '@argos/types';

interface Props {
  /** Every value in the report, not only the ones currently visible. */
  allValues: string[];
  selected: string[];
  onChange: (values: string[]) => void;
  columnName: string;
}

/**
 * Pick a handful of attribute values to show.
 *
 * The search box narrows the list you choose from; it never filters rows on its own. Selection is
 * exact, which is the point of picking from a list rather than matching a substring.
 */
export const AttributeValueFilter: React.FC<Props> = ({
  allValues,
  selected,
  onChange,
  columnName,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const sorted = useMemo(() => {
    // The (no value) bucket is not a value someone looks for alphabetically, so it sits last.
    const real = allValues.filter((value) => value !== COMBINED_NO_VALUE);
    real.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return allValues.includes(COMBINED_NO_VALUE) ? [...real, COMBINED_NO_VALUE] : real;
  }, [allValues]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return sorted;
    return sorted.filter((value) => value.toLowerCase().includes(needle));
  }, [sorted, search]);

  const toggleValue = (value: string) => {
    onChange(
      selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value],
    );
  };

  const active = selected.length > 0;

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setIsOpen(false);
        }}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={`Filter ${columnName}${active ? `, ${selected.length} selected` : ''}`}
        title={`Filter ${columnName}`}
        className={`inline-flex items-center rounded p-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#346ED9] ${
          active
            ? 'text-[#346ED9]'
            : 'text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300'
        }`}
      >
        <Filter size={14} />
        {active && <span className="ml-0.5 text-xs font-semibold">{selected.length}</span>}
      </button>

      {isOpen && (
        <div
          className="absolute right-0 z-20 mt-1 w-64 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg p-2 text-left font-normal"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setIsOpen(false);
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
              {columnName}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close"
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              <X size={14} />
            </button>
          </div>

          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search values…"
            aria-label={`Search ${columnName} values`}
            className="w-full mb-2 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 px-2 py-1 text-sm"
          />

          <div className="flex items-center gap-3 mb-2 text-xs">
            <button
              type="button"
              onClick={() => onChange(shown)}
              className="text-[#346ED9] hover:underline"
            >
              {search.trim() ? 'Select shown' : 'Select all'}
            </button>
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[#346ED9] hover:underline"
            >
              Clear
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto">
            {shown.length === 0 && (
              <p className="px-1 py-2 text-xs text-gray-500 dark:text-gray-400">
                No values match that search.
              </p>
            )}
            {shown.map((value) => (
              <label
                key={value}
                className="flex items-center gap-2 px-1 py-1 text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700 rounded cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(value)}
                  onChange={() => toggleValue(value)}
                  className="accent-[#346ED9]"
                />
                <span className="truncate" title={value}>
                  {value}
                </span>
              </label>
            ))}
          </div>

          <p className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
            {active
              ? `${selected.length} selected`
              : 'Nothing selected — all values are shown.'}
          </p>
        </div>
      )}
    </div>
  );
};

export default AttributeValueFilter;
