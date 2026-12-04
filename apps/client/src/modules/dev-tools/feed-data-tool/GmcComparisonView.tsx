// apps/client/src/modules/dev-tools/feed-data-tool/GmcComparisonView.tsx
//
// Side-by-side comparison of an export's output against the live Merchant
// Center feed.
//
// The export pipeline's own "what will change" answer compares each row to a
// hash Argos stored at last push. That says nothing about drift inside GMC — an
// edit in the Merchant Center UI, a supplemental feed, or a half-failed push
// all leave the stored hash claiming "unchanged". This view is the check
// against reality, which is why it is worth running before going live.
//
// Paging, sorting and filtering are all server-side: the backend holds the
// whole diff as a compact index and answers a page from memory, so a 100k-item
// feed never reaches the browser at once.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, RefreshCw, Download, Columns3, AlertTriangle } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import DataViewColumnsPanel from './components/DataViewColumnsPanel';
import DataViewHeaderCell from './components/DataViewHeaderCell';
import DataViewFilterPopover from './components/DataViewFilterPopover';
import DataViewFilterChips from './components/DataViewFilterChips';
import GmcComparisonItemDrawer from './components/GmcComparisonItemDrawer';
import {
  resolveLayout,
  pinnedOffsets,
  columnWidth,
  emptyLayout,
  ROW_NUMBER_WIDTH,
} from './utils/dataViewLayout';
import {
  DataViewTableLayout,
  DataViewSort,
  DataViewColumnFilters,
  DataViewColumnFilter,
  DATA_VIEW_MAX_SORTS,
  ExportComparisonStatus,
  ExportComparisonPage,
  ExportComparisonRow,
  ExportComparisonItemStatus,
  ExportComparisonFieldState,
  ExportComparisonUnavailableReason,
  EXPORT_COMPARISON_STATUS_LABELS,
} from '@argos/types';

interface GmcComparisonViewProps {
  exportId: number;
  exportName: string;
  onBack: () => void;
}

const PAGE_SIZE = 100;
const POLL_INTERVAL_MS = 2000;

/**
 * How long to keep watching for a run we just started before calling it.
 *
 * Starting a run returns as soon as the task is queued, which is well before
 * the worker has anything to show: it still has to receive the dispatch, cold
 * start (the service runs one request per instance) and read the export before
 * it publishes a manifest. A single status read straight after the POST lands
 * inside that gap, sees the PREVIOUS completed run, and — since polling is
 * driven by the manifest saying "running" — nothing would ever poll again. The
 * view would sit on a stale result while the new run completed unseen.
 *
 * Generous on purpose: overshooting costs a few polls of an idle endpoint,
 * undershooting silently strands the view again.
 */
const START_WATCH_MS = 60_000;

/** Order the count pills read in — worst news first. */
const STATUS_ORDER: ExportComparisonItemStatus[] = [
  'changed',
  'new',
  'missing_in_export',
  'not_sendable',
  'unchanged',
];

const STATUS_PILL_STYLES: Record<ExportComparisonItemStatus, string> = {
  changed: 'border-brand-warning/50 text-brand-warning dark:text-brand-warning-dark',
  new: 'border-brand-success/50 text-brand-success dark:text-brand-success-dark',
  missing_in_export: 'border-brand-error/50 text-brand-error dark:text-brand-error-dark',
  not_sendable: 'border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark',
  unchanged: 'border-border dark:border-border-dark text-text-caption dark:text-text-caption-dark',
};

/**
 * Why a comparison cannot run, in the user's words. Typed as an exhaustive
 * Record so adding a reason server-side without a message here fails the
 * build. It replaced a ternary chain whose final `else` claimed a missing
 * Merchant Center account — which is what a decoding bug in the availability
 * check ended up reporting for every correctly configured export.
 */
const UNAVAILABLE_MESSAGES: Record<ExportComparisonUnavailableReason, string> = {
  not_gmc: 'This export does not send to Google Merchant Center.',
  no_attribute_mapping: 'This export has no attribute mapping yet, so there is nothing to compare.',
  incomplete_destination_config: 'This export is missing its Merchant Center account configuration.',
  export_not_found: 'This export no longer exists.',
};

/** Shown when the server withholds a reason — never used to guess at one. */
const GENERIC_UNAVAILABLE_MESSAGE = 'This comparison is not available for this export.';

const STATE_CELL_STYLES: Record<ExportComparisonFieldState, string> = {
  '=': 'text-text-caption/60 dark:text-text-caption-dark/60',
  '~': 'text-brand-warning dark:text-brand-warning-dark font-medium',
  '+': 'text-brand-success dark:text-brand-success-dark font-medium',
  '-': 'text-brand-error dark:text-brand-error-dark font-medium',
  '.': 'text-text-caption/30 dark:text-text-caption-dark/30',
};

const countFor = (
  counts: ExportComparisonPage['counts'] | undefined,
  status: ExportComparisonItemStatus
): number => {
  if (!counts) return 0;
  switch (status) {
    case 'changed': return counts.changed;
    case 'new': return counts.new;
    case 'missing_in_export': return counts.missingInExport;
    case 'not_sendable': return counts.notSendable;
    case 'unchanged': return counts.unchanged;
  }
};

const GmcComparisonView: React.FC<GmcComparisonViewProps> = ({ exportId, exportName, onBack }) => {
  const base = `${env.API_URL}/api/dev-tools/feed-data-tool/exports/${exportId}/gmc-comparison`;

  const [status, setStatus] = useState<ExportComparisonStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [sorts, setSorts] = useState<DataViewSort[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ExportComparisonItemStatus[]>([]);
  const [excludeMinorOnly, setExcludeMinorOnly] = useState(false);

  const [data, setData] = useState<ExportComparisonPage | null>(null);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [layout, setLayout] = useState<DataViewTableLayout>(emptyLayout());
  // Per-column widths. No resize handle yet, so this stays empty and every
  // column falls back to DEFAULT_COLUMN_WIDTH — but the layout helpers take a
  // widths map, and pinned offsets have to be computed from the same numbers
  // the cells are rendered at or the frozen columns drift.
  const [widths] = useState<Record<string, number>>({});
  const [columnFilters, setColumnFilters] = useState<DataViewColumnFilters>({});
  const [filterAnchor, setFilterAnchor] = useState<{ column: string; rect: DOMRect } | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);

  /**
   * A run we started that has not surfaced in the status yet. Holds the id the
   * server minted so we can tell OUR run from the one already on screen, and a
   * deadline so a run that never starts stops the polling instead of looping
   * forever.
   */
  const [pendingRun, setPendingRun] = useState<{ comparisonId: string | null; until: number } | null>(null);

  /**
   * Whether a status read has ever succeeded. A ref, not state, because
   * fetchStatus must keep a stable identity — it is a dependency of the poll
   * interval, and re-creating it on every response would tear down and rebuild
   * the interval each tick.
   */
  const hasStatusRef = useRef(false);

  const manifest = status?.manifest ?? null;
  const comparisonId = manifest?.comparisonId ?? null;
  const isRunning = manifest?.status === 'running';

  // ─── Status polling ────────────────────────────────────────────────────────

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(base, { credentials: 'include' });
      const json = await res.json();
      if (json.success) {
        setStatus(json.data as ExportComparisonStatus);
        hasStatusRef.current = true;
        // A good read clears an older complaint. Without this a single failed
        // poll left its banner up for the rest of the session — including
        // beside a finished, correct table, which reads as the run having
        // failed when it did not.
        setError(null);
      } else {
        setError(json.error || 'Could not load comparison status.');
      }
    } catch {
      // A poll that fails while a result is already on screen is a blip, not a
      // state worth reporting: polling continues and the next tick corrects it.
      // Worth saying only when there is nothing to show instead.
      if (!hasStatusRef.current) setError('Could not load comparison status.');
    } finally {
      setStatusLoading(false);
    }
  }, [base]);

  useEffect(() => { fetchStatus(); }, [fetchStatus]);

  // Poll while a run is in flight, and also while one we just started has yet
  // to appear — the gap between "queued" and "the worker published something"
  // is exactly where a single status read used to strand this view.
  //
  // A fixed interval rather than a timeout re-armed by each response: chaining
  // it off the response meant one failed fetch ended the polling for good, with
  // the view left on whatever it last saw. Stops on unmount so a closed view
  // does not keep hitting the API.
  useEffect(() => {
    if (!isRunning && !pendingRun) return;
    const id = setInterval(fetchStatus, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [isRunning, pendingRun, fetchStatus]);

  // A pending run has arrived once the status names it — or, if the server did
  // not hand back an id, once anything is running.
  useEffect(() => {
    if (!pendingRun) return;
    const arrived = pendingRun.comparisonId
      ? comparisonId === pendingRun.comparisonId
      : isRunning;
    if (arrived) setPendingRun(null);
  }, [pendingRun, comparisonId, isRunning]);

  // Give up on a run that never appears, and say so. On its own timer rather
  // than piggybacking on status updates, because the case worth catching is
  // precisely the one where those stop arriving. Silence is the one outcome
  // this watch exists to rule out.
  useEffect(() => {
    if (!pendingRun) return;
    const id = setTimeout(() => {
      setPendingRun(null);
      setError(
        'The comparison was queued but never started. The worker may not be running — check its logs, then try again.'
      );
    }, Math.max(pendingRun.until - Date.now(), 0));
    return () => clearTimeout(id);
  }, [pendingRun]);

  const startRun = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch(`${base}/run`, { method: 'POST', credentials: 'include' });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'Could not start the comparison.');
      } else {
        // Registered BEFORE the first read, so the watch is already armed if
        // that read lands in the gap before the worker publishes anything.
        setPendingRun({
          comparisonId: (json.data?.comparisonId as string | undefined) ?? null,
          until: Date.now() + START_WATCH_MS,
        });
        await fetchStatus();
      }
    } catch {
      setError('Could not start the comparison.');
    } finally {
      setStarting(false);
    }
  };

  // ─── Rows ──────────────────────────────────────────────────────────────────

  const fetchRows = useCallback(async () => {
    if (!comparisonId || manifest?.status !== 'completed') return;
    setRowsLoading(true);
    try {
      const params = new URLSearchParams({
        comparisonId,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (sorts.length > 0) params.set('sorts', JSON.stringify(sorts));
      if (search.trim() !== '') params.set('search', search.trim());
      if (statusFilter.length > 0) params.set('statuses', statusFilter.join(','));
      if (excludeMinorOnly) params.set('excludeMinorOnly', 'true');
      if (Object.keys(columnFilters).length > 0) params.set('filters', JSON.stringify(columnFilters));

      const res = await fetch(`${base}/rows?${params.toString()}`, { credentials: 'include' });
      const json = await res.json();
      if (json.success) setData(json.data as ExportComparisonPage);
      else setError(json.error || 'Could not load comparison rows.');
    } catch {
      setError('Could not load comparison rows.');
    } finally {
      setRowsLoading(false);
    }
  }, [base, comparisonId, manifest?.status, page, sorts, search, statusFilter, excludeMinorOnly, columnFilters]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // A changed filter invalidates the current page number.
  useEffect(() => { setPage(1); }, [search, statusFilter, excludeMinorOnly, sorts, columnFilters]);

  // ─── Table layout ──────────────────────────────────────────────────────────

  const fields = data?.fields ?? manifest?.fields ?? [];
  const resolved = useMemo(() => resolveLayout(fields, layout), [fields, layout]);
  const offsets = useMemo(
    () => pinnedOffsets(resolved.pinned, widths, ROW_NUMBER_WIDTH),
    [resolved.pinned, widths]
  );

  /** Frozen columns need both the width and a sticky left offset. */
  const stickyStyle = (field: string): React.CSSProperties => {
    const width = columnWidth(field, widths);
    if (!resolved.pinnedSet.has(field)) return { width };
    return { width, position: 'sticky', left: offsets[field], zIndex: 10 };
  };

  const toggleSort = (column: string, additive: boolean) => {
    setSorts(prev => {
      const existing = prev.find(s => s.column === column);
      const next: DataViewSort = {
        column,
        direction: existing?.direction === 'asc' ? 'desc' : 'asc',
      };
      if (!additive) return [next];
      const without = prev.filter(s => s.column !== column);
      return [...without, next].slice(-DATA_VIEW_MAX_SORTS);
    });
  };

  const togglePin = (column: string) => {
    setLayout(prev => ({
      ...prev,
      pinned: prev.pinned.includes(column)
        ? prev.pinned.filter(c => c !== column)
        : [...prev.pinned, column],
    }));
  };

  const applyFilter = (column: string, filter: DataViewColumnFilter | undefined) => {
    setColumnFilters(prev => {
      const next = { ...prev };
      if (!filter) delete next[column];
      else next[column] = filter;
      return next;
    });
  };

  const toggleStatus = (s: ExportComparisonItemStatus) => {
    setStatusFilter(prev => (prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]));
  };

  // ─── Render ────────────────────────────────────────────────────────────────

  const renderHeaderCell = (column: string, label: string, sortable = true) => {
    const sort = sorts.find(s => s.column === column);
    const rank = sorts.length > 1 ? sorts.findIndex(s => s.column === column) + 1 : 0;
    return (
      <button
        type="button"
        onClick={e => sortable && toggleSort(column, e.shiftKey)}
        title={sortable ? `${label} — click to sort, shift-click to add a sort key` : label}
        className={`w-full text-left truncate ${sortable ? 'cursor-pointer hover:text-brand-primary' : ''}`}
      >
        {label}
        {sort && <span className="ml-1">{sort.direction === 'asc' ? '▲' : '▼'}</span>}
        {rank > 0 && <span className="ml-0.5 text-body-xs opacity-60">{rank}</span>}
      </button>
    );
  };

  if (statusLoading) {
    return (
      <div className="flex items-center gap-2 p-6 text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </div>
    );
  }

  if (status && !status.available) {
    const reason = status.unavailableReason
      ? UNAVAILABLE_MESSAGES[status.unavailableReason]
      : GENERIC_UNAVAILABLE_MESSAGE;
    return (
      <div className="p-6 font-inter">
        <button onClick={onBack} className="flex items-center gap-1.5 text-body-sm text-text-caption dark:text-text-caption-dark hover:text-brand-primary mb-4">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.3} /> Back
        </button>
        <p className="text-body-sm text-text-primary dark:text-text-primary-dark">{reason}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full font-inter">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="px-4 py-3 border-b border-border dark:border-border-dark">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onBack}
              className="flex items-center gap-1.5 text-body-sm text-text-caption dark:text-text-caption-dark hover:text-brand-primary flex-shrink-0"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.3} /> Back
            </button>
            <div className="min-w-0">
              <h2 className="text-heading-sm text-text-primary dark:text-text-primary-dark truncate">
                {exportName} — compared to Merchant Center
              </h2>
              {manifest && (
                <p className="text-body-xs text-text-caption dark:text-text-caption-dark truncate">
                  {manifest.scope.merchantId} · {manifest.scope.channel} · {manifest.scope.contentLanguage} · {manifest.scope.feedLabel}
                  {manifest.finishedAt && ` · ran ${new Date(manifest.finishedAt).toLocaleString()}`}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {fields.length > 0 && (
              <Button variant="secondary" onClick={() => setColumnsOpen(true)}>
                <Columns3 className="w-4 h-4 mr-1.5" strokeWidth={1.3} /> Fields
              </Button>
            )}
            {manifest?.status === 'completed' && comparisonId && (
              <a
                href={`${base}/download?comparisonId=${encodeURIComponent(comparisonId)}&format=csv`}
                className="inline-flex items-center px-3 py-2 text-body-sm rounded-md border border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark hover:border-brand-primary"
              >
                <Download className="w-4 h-4 mr-1.5" strokeWidth={1.3} /> Download diff
              </a>
            )}
            <Button onClick={startRun} disabled={starting || isRunning || pendingRun !== null}>
              <RefreshCw
                className={`w-4 h-4 mr-1.5 ${isRunning || pendingRun ? 'animate-spin' : ''}`}
                strokeWidth={1.3}
              />
              {isRunning ? 'Running…' : pendingRun ? 'Starting…' : manifest ? 'Re-run' : 'Run comparison'}
            </Button>
          </div>
        </div>

        {/* Processed-product caveat — a difference may be Merchant Center's
            doing rather than this export's, and hiding that would overstate
            what the numbers mean. */}
        {manifest?.scope.processedProducts && manifest.status === 'completed' && (
          <p className="mt-2 text-body-xs text-text-caption dark:text-text-caption-dark">
            Compared against the product as Merchant Center currently serves it, including
            supplemental feeds and Merchant Center rules — so some differences may come from there
            rather than from this export.
          </p>
        )}

        {status?.stale && (
          <div className="mt-2 flex items-start gap-2 px-3 py-2 rounded border border-brand-warning/40 bg-brand-warning/10 text-body-xs text-text-primary dark:text-text-primary-dark">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-brand-warning" strokeWidth={1.3} />
            <span>{status.staleReasons.join('; ')} since this comparison ran — re-run for current results.</span>
          </div>
        )}

        {error && (
          <p className="mt-2 text-body-xs text-brand-error dark:text-brand-error-dark">{error}</p>
        )}
      </div>

      {/* ── Running / empty states ───────────────────────────────────────── */}
      {/* Queued, but the worker has not published a manifest yet. Shown so the
          wait reads as progress rather than as a button that did nothing. */}
      {!isRunning && pendingRun && (
        <div className="px-4 py-6 flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark">
          <Loader2 className="w-4 h-4 animate-spin" />
          Starting the comparison…
        </div>
      )}

      {isRunning && (
        <div className="px-4 py-6 flex items-center gap-2 text-body-sm text-text-caption dark:text-text-caption-dark">
          <Loader2 className="w-4 h-4 animate-spin" />
          {manifest?.phase === 'fetching_live'
            ? `Reading Merchant Center… ${manifest.counts.liveScanned.toLocaleString()} products so far`
            : manifest?.phase === 'rendering'
              ? `Comparing… ${manifest.counts.totalItems.toLocaleString()} items so far`
              : 'Writing results…'}
        </div>
      )}

      {manifest?.status === 'failed' && (
        <div className="px-4 py-6 text-body-sm text-brand-error dark:text-brand-error-dark">
          The comparison failed: {manifest.error}
        </div>
      )}

      {!manifest && !isRunning && !pendingRun && (
        <div className="px-4 py-10 text-center">
          <p className="text-body-sm text-text-caption dark:text-text-caption-dark">
            No comparison has been run for this export yet.
          </p>
        </div>
      )}

      {/* ── Results ──────────────────────────────────────────────────────── */}
      {manifest?.status === 'completed' && (
        <>
          <div className="px-4 py-2 flex items-center gap-2 flex-wrap border-b border-border dark:border-border-dark">
            {STATUS_ORDER.map(s => (
              <button
                key={s}
                type="button"
                onClick={() => toggleStatus(s)}
                className={`px-2.5 py-1 rounded-full border text-body-xs transition-colors ${STATUS_PILL_STYLES[s]} ${
                  statusFilter.includes(s) ? 'bg-container-grey dark:bg-container-grey-dark' : ''
                }`}
              >
                {EXPORT_COMPARISON_STATUS_LABELS[s]}: {countFor(data?.counts ?? manifest.counts, s).toLocaleString()}
              </button>
            ))}

            <label className="flex items-center gap-1.5 text-body-xs text-text-caption dark:text-text-caption-dark ml-2">
              <input
                type="checkbox"
                checked={excludeMinorOnly}
                onChange={e => setExcludeMinorOnly(e.target.checked)}
              />
              Hide cosmetic-only differences
            </label>

            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search item ID…"
              className="ml-auto px-2 py-1 text-body-xs bg-container-grey dark:bg-container-grey-dark border-none rounded focus:outline-none focus:ring-1 focus:ring-brand-primary text-text-primary dark:text-text-primary-dark"
            />
          </div>

          {(Object.keys(columnFilters).length > 0 || search.trim() !== '') && (
            <div className="px-4 py-2 border-b border-border dark:border-border-dark">
              <DataViewFilterChips
                filters={columnFilters}
                globalSearch={search}
                onRemoveFilter={(column) => applyFilter(column, undefined)}
                onClearSearch={() => setSearch('')}
                onClearAll={() => { setColumnFilters({}); setSearch(''); }}
                formatColumn={(c) => c}
              />
            </div>
          )}

          <div className="flex-1 overflow-auto max-h-[600px]">
            <table className="w-full border-collapse" style={{ tableLayout: 'fixed' }}>
              <thead className="sticky top-0 z-20 bg-ui-background dark:bg-ui-background-dark">
                <tr className="text-body-xs text-text-caption dark:text-text-caption-dark border-b border-border dark:border-border-dark">
                  <th
                    className="sticky left-0 z-30 bg-ui-background dark:bg-ui-background-dark px-2 py-2 text-left font-medium"
                    style={{ width: ROW_NUMBER_WIDTH }}
                  >
                    #
                  </th>
                  <th className="px-2 py-2 text-left font-medium" style={{ width: 240 }}>
                    {renderHeaderCell('itemId', 'Item ID')}
                  </th>
                  <th className="px-2 py-2 text-left font-medium" style={{ width: 130 }}>
                    {renderHeaderCell('status', 'Status')}
                  </th>
                  <th className="px-2 py-2 text-left font-medium" style={{ width: 90 }}>
                    {renderHeaderCell('changedCount', 'Changes')}
                  </th>
                  {resolved.visible.map(field => (
                    /* Same header as the data view — it renders its own <th>
                       and owns sticky positioning. No stats callbacks: these
                       cells hold one state character, so a fill rate and a
                       distinct-value count would be noise. */
                    <DataViewHeaderCell
                      key={field}
                      column={field}
                      label={field}
                      sort={sorts.find(s => s.column === field)}
                      sortRank={sorts.length > 1 ? sorts.findIndex(s => s.column === field) + 1 : null}
                      onSort={toggleSort}
                      filter={columnFilters[field]}
                      isFilterOpen={filterAnchor?.column === field}
                      onFilterToggle={(column, anchor) =>
                        setFilterAnchor(column && anchor ? { column, rect: anchor } : null)
                      }
                      isPinned={resolved.pinnedSet.has(field)}
                      onTogglePin={togglePin}
                      width={columnWidth(field, widths)}
                      onResizeStart={() => { /* no resize handle in this view yet */ }}
                      stickyTop={0}
                      stickyLeft={resolved.pinnedSet.has(field) ? offsets[field] : undefined}
                    />
                  ))}
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((row: ExportComparisonRow, i: number) => (
                  <tr
                    key={row.itemId}
                    className="border-b border-border/50 dark:border-border-dark/50 hover:bg-container-grey/50 dark:hover:bg-container-grey-dark/50"
                  >
                    <td
                      className="sticky left-0 z-10 bg-ui-background dark:bg-ui-background-dark px-2 py-1.5 text-body-xs text-text-caption dark:text-text-caption-dark"
                      style={{ width: ROW_NUMBER_WIDTH }}
                    >
                      {(data!.page - 1) * data!.pageSize + i + 1}
                    </td>
                    <td className="px-2 py-1.5 text-body-sm">
                      <button
                        type="button"
                        onClick={() => setOpenItem(row.itemId)}
                        className="text-brand-primary dark:text-brand-primary-dark hover:underline truncate block w-full text-left"
                        title={row.itemId}
                      >
                        {row.itemId}
                      </button>
                    </td>
                    <td className="px-2 py-1.5 text-body-xs text-text-primary dark:text-text-primary-dark truncate">
                      {EXPORT_COMPARISON_STATUS_LABELS[row.status]}
                    </td>
                    <td className="px-2 py-1.5 text-body-xs text-text-primary dark:text-text-primary-dark">
                      {row.changedCount > 0 ? row.changedCount : ''}
                    </td>
                    {resolved.visible.map(field => {
                      const state = row.fieldStates[field] ?? '.';
                      return (
                        <td
                          key={field}
                          className={`px-2 py-1.5 text-body-xs text-center ${
                            resolved.pinnedSet.has(field)
                              ? 'bg-ui-background dark:bg-ui-background-dark'
                              : ''
                          } ${STATE_CELL_STYLES[state]}`}
                          style={stickyStyle(field)}
                          title={`${field}: ${state}`}
                        >
                          {state}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {!rowsLoading && (data?.rows.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={4 + resolved.visible.length} className="px-2 py-6 text-center text-body-sm text-text-caption dark:text-text-caption-dark">
                      No items match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-2 flex items-center justify-between border-t border-border dark:border-border-dark text-body-xs text-text-caption dark:text-text-caption-dark">
            <span>
              {rowsLoading ? 'Loading…' : `${(data?.total ?? 0).toLocaleString()} items`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={(data?.page ?? 1) <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="px-2 py-1 rounded border border-border dark:border-border-dark disabled:opacity-40"
              >
                Previous
              </button>
              <span>
                Page {data?.page ?? 1} of {data?.totalPages ?? 1}
              </span>
              <button
                type="button"
                disabled={(data?.page ?? 1) >= (data?.totalPages ?? 1)}
                onClick={() => setPage(p => p + 1)}
                className="px-2 py-1 rounded border border-border dark:border-border-dark disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}

      {columnsOpen && (
        <DataViewColumnsPanel
          open={columnsOpen}
          onClose={() => setColumnsOpen(false)}
          available={fields}
          ordered={resolved.ordered}
          layout={layout}
          onLayoutChange={setLayout}
          formatColumn={c => c}
          importLabel={() => undefined}
          importColorIndex={() => null}
        />
      )}

      {filterAnchor && (
        <DataViewFilterPopover
          column={filterAnchor.column}
          columnLabel={filterAnchor.column}
          anchorRect={filterAnchor.rect}
          value={columnFilters[filterAnchor.column]}
          onChange={(filter) => applyFilter(filterAnchor.column, filter)}
          onApply={() => setFilterAnchor(null)}
          onClose={() => setFilterAnchor(null)}
        />
      )}

      {openItem && comparisonId && (
        <GmcComparisonItemDrawer
          exportId={exportId}
          comparisonId={comparisonId}
          itemId={openItem}
          onClose={() => setOpenItem(null)}
        />
      )}
    </div>
  );
};

export default GmcComparisonView;
