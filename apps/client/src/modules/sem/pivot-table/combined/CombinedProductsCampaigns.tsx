// apps/client/src/modules/sem/pivot-table/combined/CombinedProductsCampaigns.tsx
import React, { useEffect, useMemo } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../../shared/FilterPanel';
import { CombinedProvider, useCombined } from './contexts/CombinedContext';
import { CombinedControls } from './components/CombinedControls';
import { CombinedTable } from './components/CombinedTable';
import { ResidualSection } from './components/ResidualSection';
import { exportCombinedCsv } from './components/exportCombinedCsv';
import { formatCurrency } from './components/formatCurrency';
import { applyColumnFilters, hasActiveFilters, sortRows } from './lib/tableView';

const CombinedContent: React.FC = () => {
  const { state } = useBaseFilters();
  const { clientId, websiteId, startDate, endDate } = state;
  const { report, loading, error, mode, attribute, run, clear, sort, filters, clearFilters } =
    useCombined();

  // Computed once here rather than inside the table, because the export ships exactly what is
  // on screen and would otherwise have to redo this and risk drifting from it.
  const visibleRows = useMemo(() => {
    if (!report) return [];
    return sortRows(applyColumnFilters(report.rows, filters, mode), sort, mode);
  }, [report, filters, sort, mode]);

  const filtering = hasActiveFilters(filters);

  useEffect(() => {
    if (clientId && websiteId) {
      void run(clientId, websiteId, startDate, endDate);
      return;
    }
    // Without this the previous client's report stays on screen under the new, empty filters,
    // reading as though it belongs to them.
    clear();
  }, [clientId, websiteId, startDate, endDate, attribute, run, clear]);

  return (
    <div className="p-4">
      <FilterPanel showComparison={false} />
      <CombinedControls />

      {loading && <p className="text-gray-600 dark:text-gray-300">Loading…</p>}
      {error && <p className="text-red-600 dark:text-red-400">{error}</p>}

      {report && !loading && report.failedAccounts > 0 && (
        <div
          role="alert"
          className="mb-4 rounded border border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <span className="font-semibold">These figures are incomplete.</span>{' '}
          {report.failedAccounts} of {report.accountsQueried} Google Ads account
          {report.accountsQueried === 1 ? '' : 's'} failed to return data, so that spend is
          missing from every figure below and the totals will not reconcile. Re-run the report
          before acting on these numbers.
        </div>
      )}

      {/*
        Three empty states, because "there is nothing to show" has three different causes and
        only one of them is reassuring. Saying "the report found no product performance" when an
        account's query failed states something false directly beneath the band that says the
        figures are incomplete, and a reader who skims takes the reassuring one.
      */}
      {report && !loading && report.rows.length === 0 && !error && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {report.failedAccounts > 0
            ? 'No rows can be shown, and this report cannot tell you whether there is no data for these filters or whether the data could not be retrieved. Re-run it before drawing any conclusion from the emptiness.'
            : report.accountsQueried === 0
              ? 'No Google Ads accounts are in scope for this client and website, so nothing was queried. This is not the same as an account that ran no product activity.'
              : 'No product rows were returned for these filters and this date range. Nothing is being hidden — the report found no product performance to group.'}
        </p>
      )}

      {report && !loading && report.rows.length > 0 && (
        <>
          <div className="flex items-center justify-between mb-2">
            <div className="text-sm text-gray-600 dark:text-gray-300" aria-live="polite">
              {filtering ? (
                <>
                  <span>
                    Showing {visibleRows.length} of {report.rows.length} values
                  </span>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="ml-3 underline text-[#346ED9] hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#346ED9] rounded"
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <span>
                  {report.rows.length} {report.rows.length === 1 ? 'value' : 'values'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => exportCombinedCsv(report, mode, visibleRows, filters, sort)}
              className="px-3 py-1 text-sm rounded bg-[#346ED9] text-white"
            >
              {filtering ? 'Export CSV (filtered)' : 'Export CSV'}
            </button>
          </div>

          <CombinedTable report={report} mode={mode} rows={visibleRows} />

          <ResidualSection
            title="Ambiguous campaigns"
            explanation="These campaign names match two or more unrelated attribute values, so their non-product spend genuinely spans segments and cannot be assigned to a single row. Where one matched value simply contains another — a line and its variant, such as vigor and vigor lt — the campaign is assigned to the more complete value instead and appears in that row, not here. Only the residual is shown here; their product spend is already counted in the rows above."
            section={report.ambiguous}
          />

          <ResidualSection
            title="Unmatched campaigns"
            explanation="These campaign names match no attribute value. Only their non-product residual is shown here — their product spend is already counted in the rows above."
            section={report.unmatched}
          />

          {report.totals.unattributedProduct.cost > 0 && (
            <p className="mt-6 text-xs text-gray-500 dark:text-gray-400 max-w-2xl">
              {formatCurrency(report.totals.unattributedProduct.cost)} of product spend ran in
              campaigns not present in this report's campaign data — most often campaigns with
              product activity but no cost in the period, though a campaign can be absent for any
              other reason too. It is counted in the rows above and has no campaign figures to sit
              beside.
            </p>
          )}
        </>
      )}
    </div>
  );
};

const CombinedProductsCampaigns: React.FC = () => (
  <BaseFiltersProvider>
    <CombinedProvider>
      <CombinedContent />
    </CombinedProvider>
  </BaseFiltersProvider>
);

export default CombinedProductsCampaigns;
