// apps/client/src/modules/dev-tools/feed-data-tool/components/DataViewColumnValuesPanel.tsx
//
// The distinct-values panel for one Data View column.
//
// "What does availability actually contain?" is the question that starts most
// feed investigations, and paging through a table is a bad way to answer it.
// This lists every value the column holds with its row count, most frequent
// first, and turns a click into a filter — so the answer and the next step are
// the same gesture.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Ban, Loader2, Search, X } from 'lucide-react';
import env from '@/config/env';
import type { DataViewColumnValuesResult, DataViewFilterOperator } from '@argos/types';

interface DataViewColumnValuesPanelProps {
  collectionId: number;
  /** Prefixed column key, as the table and the filters use it. */
  column: string;
  columnLabel: string;
  /** Export whose transformer chain is being previewed, if any. */
  previewExportId: number | null;
  onClose: () => void;
  /** Applies a filter for the clicked value. */
  onApplyFilter: (column: string, op: DataViewFilterOperator, value: string) => void;
}

const DataViewColumnValuesPanel: React.FC<DataViewColumnValuesPanelProps> = ({
  collectionId,
  column,
  columnLabel,
  previewExportId,
  onClose,
  onApplyFilter,
}) => {
  const [result, setResult] = useState<DataViewColumnValuesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // The server holds the tally in a short-lived cache, so typing narrows the
  // cached list rather than rescanning — but debounce anyway so a fast typist
  // does not queue a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchValues = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ column, limit: '300' });
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      if (previewExportId) params.set('exportId', String(previewExportId));

      const res = await fetch(
        `${env.API_URL}/api/dev-tools/feed-data-tool/collections/${collectionId}/data-view/column-values?${params.toString()}`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to load values');
      setResult(json.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load values');
    } finally {
      setLoading(false);
    }
  }, [collectionId, column, debouncedSearch, previewExportId]);

  useEffect(() => { void fetchValues(); }, [fetchValues]);

  const maxCount = useMemo(
    () => result?.values.reduce((max, v) => Math.max(max, v.count), 0) ?? 0,
    [result]
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-md h-full flex flex-col shadow-xl
        bg-ui-background dark:bg-ui-background-dark border-l border-border dark:border-border-dark
        animate-in slide-in-from-right duration-200">

        {/* Header */}
        <div className="flex items-start justify-between px-5 py-4 border-b border-border dark:border-border-dark flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-heading-md font-medium font-inter text-text-primary dark:text-text-primary-dark truncate"
                title={columnLabel}>
              {columnLabel}
            </h2>
            <p className="text-body-sm font-inter text-text-subtitle dark:text-text-subtitle-dark mt-0.5">
              {result
                ? `${result.distinctTotal.toLocaleString()}${result.capped ? '+' : ''} distinct value${result.distinctTotal === 1 ? '' : 's'} across ${result.total.toLocaleString()} rows`
                : 'Counting values...'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-container-grey dark:hover:bg-container-grey-dark
              text-text-caption dark:text-text-caption-dark flex-shrink-0"
          >
            <X className="w-5 h-5" strokeWidth={1.3} />
          </button>
        </div>

        {/* Search */}
        <div className="px-5 py-3 border-b border-border dark:border-border-dark flex-shrink-0">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-caption dark:text-text-caption-dark" strokeWidth={1.5} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search values..."
              className="w-full pl-8 pr-2 py-1.5 text-body-sm font-inter rounded
                bg-container-grey dark:bg-container-grey-dark border border-border dark:border-border-dark
                text-text-primary dark:text-text-primary-dark focus:outline-none focus:ring-1 focus:ring-brand-primary"
            />
          </div>
        </div>

        {/* Values */}
        <div className="flex-1 overflow-y-auto">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-12">
              <Loader2 className="w-5 h-5 animate-spin text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
              <span className="text-body-sm font-inter text-text-caption dark:text-text-caption-dark">
                Scanning the collection...
              </span>
            </div>
          )}

          {!loading && error && (
            <div className="text-center py-12 px-5">
              <AlertTriangle className="w-8 h-8 mx-auto mb-3 text-brand-error dark:text-brand-error-dark" strokeWidth={1.3} />
              <p className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</p>
            </div>
          )}

          {!loading && !error && result && result.values.length === 0 && (
            <p className="text-center py-12 px-5 text-body-sm font-inter text-text-caption dark:text-text-caption-dark">
              No value matches &quot;{search}&quot;.
            </p>
          )}

          {!loading && !error && result?.values.map((entry, idx) => {
            const isBlank = entry.value === '';
            const share = result.total > 0 ? (entry.count / result.total) * 100 : 0;

            return (
              <button
                key={`${entry.value}-${idx}`}
                onClick={() => onApplyFilter(
                  column,
                  // A blank has no operand to match on, so clicking it means
                  // "show me the rows missing this field".
                  isBlank ? 'is_empty' : 'equals',
                  isBlank ? '' : entry.value
                )}
                className="w-full text-left px-5 py-2 border-b border-border dark:border-border-dark
                  hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors group"
                title={isBlank ? 'Filter to rows where this field is empty' : `Filter to "${entry.value}"`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  {isBlank ? (
                    <span className="flex items-center gap-1.5 text-body-sm font-inter italic
                      text-text-caption dark:text-text-caption-dark">
                      <Ban className="w-3.5 h-3.5" strokeWidth={1.5} />
                      (empty)
                    </span>
                  ) : (
                    <span className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark
                      truncate group-hover:text-brand-primary dark:group-hover:text-brand-primary-dark">
                      {entry.value}
                    </span>
                  )}
                  <span className="text-body-xs font-inter tabular-nums flex-shrink-0
                    text-text-subtitle dark:text-text-subtitle-dark">
                    {entry.count.toLocaleString()}
                    <span className="text-text-caption dark:text-text-caption-dark"> · {share.toFixed(share < 1 ? 2 : 1)}%</span>
                  </span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-border dark:bg-border-dark overflow-hidden">
                  <div
                    className="h-full rounded-full bg-brand-primary dark:bg-brand-primary-dark"
                    style={{ width: `${maxCount > 0 ? (entry.count / maxCount) * 100 : 0}%` }}
                  />
                </div>
              </button>
            );
          })}

          {!loading && !error && result?.capped && (
            <p className="px-5 py-3 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
              This column has more distinct values than the panel counts. The list above is the most
              frequent — treat the total as a floor.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default DataViewColumnValuesPanel;
