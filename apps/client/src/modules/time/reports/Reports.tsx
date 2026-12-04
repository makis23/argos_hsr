// apps/client/src/modules/time/reports/Reports.tsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ReportFilterOptions,
  ReportResponse,
  ReportView,
  TimeCapabilities,
  ReportFilterState,
} from '@argos/types';
import { AlertTriangle, Download, FileSpreadsheet } from 'lucide-react';
import { downloadCsv, getJson } from '../apiClient';
import ReportFilterBar from './ReportFilterBar';
import ReportTable from './ReportTable';
import ClientLaborSummaryTable from './ClientLaborSummaryTable';
import {
  cardClass,
  primaryButtonClass,
  secondaryButtonClass,
  selectClass,
} from '../shared/timeStyles';

/** Every view, with the capability that makes it visible.
 *
 *  This mirrors `exportColumnsFor`'s gate rather than replacing it: the server
 *  still refuses a view this caller may not run. Hiding it here means a member
 *  is never offered a button that 403s — enforce-by-omission carried into the
 *  UI (design §8). `payment-prep` is not listed: it lives on the Submissions &
 *  Payment screen, beside the batches it reports on. */
const VIEWS: { view: ReportView; label: string; needs?: keyof TimeCapabilities }[] = [
  { view: 'team-time', label: 'Team time' },
  { view: 'utilization', label: 'Utilization' },
  { view: 'client-labor', label: 'Client labor' },
  { view: 'paid-leave', label: 'Paid leave' },
  { view: 'submission-status', label: 'Submission status', needs: 'canViewSubmissions' },
  { view: 'client-forecast', label: 'Hours vs forecast', needs: 'canViewCost' },
];

/** The browser's own local calendar date. Same reasoning `SubmissionDashboard`
 *  gives for its own: it only seeds the initial range, and every later change
 *  goes through explicit picker input. */
function todayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The first of the current month, in the browser's own local calendar. Same
 *  reasoning as `todayLocalDate`: it only seeds the initial range. */
function firstOfThisMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * The query string for one view, mirroring `ReportFilterBar`'s own visibility
 * logic exactly: a field the bar does not show for this view is never sent,
 * even if it is still sitting in state from a previous view — and, just as
 * importantly, a field it DOES show is always sent, or the control is dead.
 * `profileId` and `role` are the two exceptions to "entry-scoped only":
 * utilization and submission-status are profile-and-week shaped, so a member
 * filter is meaningful there too (see `ReportFilterState.profileId`'s doc
 * comment), and utilization carries a role per week-row.
 * `client-forecast` takes neither: it aggregates per client over the whole
 * range, so it sends only `from`/`to` — a client, category, role, billable or
 * member filter would either be meaningless or reduce the report to a single
 * row.
 */
function buildQuery(view: ReportView, filters: ReportFilterState): string {
  const params = new URLSearchParams();
  params.set('from', filters.from);
  params.set('to', filters.to);
  if (filters.profileId !== null && view !== 'client-forecast') {
    params.set('profileId', String(filters.profileId));
  }

  // Role is NOT entry-scoped-only, which is why it sits outside the block
  // below. The bar offers it on utilization too (`showRole`) and
  // `runUtilizationReport` applies it per week-row, but it used to be trapped
  // inside the entry-scoped condition — so on that one view the control
  // rendered and changing it did nothing.
  if (filters.role !== '' && view !== 'submission-status' && view !== 'client-forecast') {
    params.set('role', filters.role);
  }

  if (view !== 'utilization' && view !== 'submission-status' && view !== 'client-forecast') {
    if (filters.billable !== '') params.set('billable', filters.billable);
    if (filters.clientRecordId !== null)
      params.set('clientRecordId', String(filters.clientRecordId));
    if (filters.categoryId !== null) params.set('categoryId', String(filters.categoryId));
  }
  if (view === 'paid-leave' && filters.includeCost) params.set('includeCost', '1');
  return params.toString();
}

export default function Reports() {
  const [options, setOptions] = useState<ReportFilterOptions | null>(null);
  const [view, setView] = useState<ReportView>('team-time');
  const [filters, setFilters] = useState<ReportFilterState>(() => ({
    // This Month by default. With two years of imported history a rolling
    // 28-day window buried most of it; a calendar month is the range people
    // actually ask questions about, and it matches one of the shared
    // DateRangeSelector's own presets so the control opens on a familiar value.
    from: firstOfThisMonth(),
    to: todayLocalDate(),
    role: '',
    billable: '',
    includeCost: false,
    clientRecordId: null,
    categoryId: null,
    profileId: null,
  }));
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  /** Mobile only. Above md the filter bar is always shown and this is ignored,
   *  so it deliberately does not reset on a breakpoint change — there is no
   *  breakpoint listener here, and none is needed. */
  const [filtersOpen, setFiltersOpen] = useState(false);

  /**
   * Collapse the filter bar whenever the view changes.
   *
   * Each view offers a different set of controls — `ReportFilterBar` shows or
   * hides the member/role/client/category group depending on which one is
   * showing — so leaving the panel open across
   * a switch drops the member into a differently-shaped form they did not ask
   * to see, with the results pushed off a 375px screen behind it.
   *
   * Runs once on mount too, setting `false` over `false`. React bails out of a
   * re-render when the state is unchanged, so that first pass costs nothing.
   */
  useEffect(() => {
    setFiltersOpen(false);
  }, [view]);

  // Only the most recent request may write state. `load` re-creates on every
  // view and filter change, so a slow response for one view can otherwise
  // arrive after a fast response for another and render real rows under the
  // wrong tab's columns — internally consistent, and wrong. Compared against
  // the ref rather than cancelled, because a superseded response is harmless
  // as long as it cannot win.
  const requestSeq = useRef(0);

  const capabilities = options?.capabilities ?? null;

  // ONE request for everything the filter bar needs: capabilities, the roles
  // that exist on entries, the clients that have time, the taxonomy, and the
  // roster. This screen used to make three — `/setup` and
  // `/admin/profiles` and nothing at all for roles — and at roughly 556ms of
  // fixed middleware each, collapsing requests is what the user actually
  // feels.
  useEffect(() => {
    getJson<ReportFilterOptions>('/reports/filter-options')
      .then(setOptions)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Failed to load time module access'),
      );
  }, []);

  const availableViews = useMemo(
    () =>
      capabilities === null
        ? []
        : VIEWS.filter((entry) => entry.needs === undefined || capabilities[entry.needs]),
    [capabilities],
  );

  const load = useCallback(async () => {
    // Bumped unconditionally, before any early return, so even a request that
    // never reaches `fetch` (capabilities not resolved yet) still supersedes
    // whatever came before it.
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;

    if (capabilities === null) return;
    setLoading(true);
    setError(null);
    try {
      const result = await getJson<ReportResponse>(`/reports/${view}?${buildQuery(view, filters)}`);
      if (seq !== requestSeq.current) return; // superseded by a later request
      setReport(result);
    } catch (cause: unknown) {
      if (seq !== requestSeq.current) return; // a stale error must not clobber a fresh success
      setReport(null);
      setError(cause instanceof Error ? cause.message : 'Failed to run the report');
    } finally {
      // A stale `finally` must not clear the loading state of a request that
      // is still in flight.
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [capabilities, view, filters]);

  // Clears the previous view's rows the moment the view changes, so the
  // interval before the next response lands shows the loading state rather
  // than the old view's columns rendered under the new view's heading. Same
  // user and permissions throughout, so nothing leaks — this is purely about
  // not showing stale columns for a moment. Does not touch `requestSeq`: that
  // guard is unrelated to this and stays exactly as it is.
  useEffect(() => {
    setReport(null);
  }, [view]);

  useEffect(() => {
    void load();
  }, [load]);

  const onExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const query = buildQuery(view, filters);
      const name = `${view}-${filters.from}-to-${filters.to}.csv`;
      await downloadCsv(`/reports/${view}/export.csv?${query}`, name);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Failed to export the report');
    } finally {
      setExporting(false);
    }
  };

  // CSV uses higher caps than the on-screen table (#832 / follow-up): keep Export
  // available even when the screen report refused, so a Harvest-sized range can
  // still download.
  const canExport = capabilities !== null && !exporting && !loading;

  return (
    <div className="space-y-4 p-4">
      <header className="flex items-center gap-2">
        <FileSpreadsheet className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
        <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Reports</h1>
      </header>

      {error !== null && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2
                     text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className={cardClass}>
        {/* Six tabs at the module's button height stack to roughly four rows on
            a 375px screen, consuming the viewport before any data appears — so
            below md the same choice becomes one select. Both are driven by
            `availableViews`, which already has the capability filter applied,
            so neither can offer a view the caller would be refused. */}
        <div
          className="hidden md:flex flex-wrap gap-1 border-b border-gray-200 px-3 py-2
                        dark:border-gray-700"
        >
          {availableViews.map((entry) => (
            <button
              key={entry.view}
              type="button"
              onClick={() => setView(entry.view)}
              className={entry.view === view ? primaryButtonClass : secondaryButtonClass}
              aria-current={entry.view === view ? 'page' : undefined}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div
          className="flex items-center gap-2 border-b border-gray-200 px-3 py-2
                        dark:border-gray-700 md:hidden"
        >
          {/* `selectClass`, not `inputClass`: this one sizes to its widest
              option rather than stretching across the card. */}
          <select
            aria-label="Report view"
            value={view}
            onChange={(event) => setView(event.target.value as ReportView)}
            className={selectClass}
          >
            {availableViews.map((entry) => (
              <option key={entry.view} value={entry.view}>
                {entry.label}
              </option>
            ))}
          </select>
          {/* Filled while the filter bar is open, matching how the desktop tab
              row marks its current view — the button reports a state, so it
              has to look different in each one. */}
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            className={`${filtersOpen ? primaryButtonClass : secondaryButtonClass} shrink-0`}
          >
            Filters
          </button>
        </div>

        {/* Every control is now a discrete choice — a date preset, a
            searchable list, a select — so each commits immediately. The role
            debounce that used to live here went away with the free-text
            field it existed to tame.

            Collapsed by default below md, where seven stacked controls would
            otherwise push the results off-screen. `md:block` overrides the
            hidden state outright, so desktop never sees the toggle's effect. */}
        <div className={`${filtersOpen ? 'block' : 'hidden'} md:block`}>
          <ReportFilterBar
            view={view}
            filters={filters}
            onChange={setFilters}
            options={options}
          />
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t
                        border-gray-200 px-3 py-2 dark:border-gray-700"
        >
          <div
            className="flex flex-wrap items-center gap-3 text-sm text-gray-600
                          dark:text-gray-400"
          >
            <span>{loading ? 'Running…' : `${report?.rows.length ?? 0} rows`}</span>
            {report?.summary && (
              <>
                <span>{`${report.summary.totalHours.toFixed(2)} h total`}</span>
                <span>{`${report.summary.billableHours.toFixed(2)} h billable`}</span>
                {/* `billable_amount`, never "revenue" (§6.4 decision 3). Null
                    means the caller may not see cost — not that it is zero. */}
                {report.summary.totalLaborCost !== null && (
                  <span>{`$${report.summary.totalLaborCost.toFixed(2)} labor cost`}</span>
                )}
                {report.summary.totalBillableAmount !== null && (
                  <span>{`$${report.summary.totalBillableAmount.toFixed(2)} billable amount`}</span>
                )}
              </>
            )}
          </div>
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => {
                void onExport();
              }}
              disabled={!canExport}
              title="CSV allows larger ranges than the on-screen table"
            >
              <Download className="h-4 w-4" />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
            <p className="max-w-[16rem] text-right text-xs text-gray-500 dark:text-gray-400">
              Screen max 25k rows / 371 days · CSV max 100k rows / 800 days
            </p>
          </div>
        </div>
      </div>

      {/* Client labor's per-client roll-up (Fix 4, design §2). Computed
          server-side from the rows already read. Money columns appear only
          when the caller was granted cost columns. */}
      {view === 'client-labor' &&
        report?.summary !== null &&
        report?.summary !== undefined &&
        report.summary.byClient.length > 0 && (
          <ClientLaborSummaryTable
            rows={report.summary.byClient}
            showLaborCost={report.columns.includes('labor_cost')}
            showBillableAmount={report.columns.includes('billable_amount')}
          />
        )}

      {report !== null && (
        <div className={cardClass}>
          <ReportTable columns={report.columns} rows={report.rows} totals={report.totals} />
        </div>
      )}
    </div>
  );
}
