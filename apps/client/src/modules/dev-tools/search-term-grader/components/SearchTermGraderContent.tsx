// apps/client/src/modules/dev-tools/search-term-grader/components/SearchTermGraderContent.tsx
import React, { useCallback, useEffect, useRef } from 'react';
import { useBaseFilters } from '../../../../contexts/BaseFiltersContext';
import { useSearchTermGrader } from '../contexts/SearchTermGraderContext';
import ClientSelector from '../../../shared/ClientSelector';
import WebsiteSelector from '../../../shared/WebsiteSelector';
import CustomDateRangeSelector, { DATE_RANGE_OPTIONS } from './CustomDateRangeSelector';
import ConfigurationPanel from './ConfigurationPanel';
import NgramTable from './NgramTable';
import { Loader, RefreshCw, Download, AlertTriangle, Search } from 'lucide-react';
import env from '@/config/env';
import { Button } from '@/components/ui';
import { NgramData } from '@argos/types';

const SearchTermGraderContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const {
    state,
    dispatch,
    sortData,
    setPageSize,
    exportCsv
  } = useSearchTermGrader();

  const {
    isLoading,
    isExporting,
    error,
    filters,
    pagination,
    config,
    customDateRange,
    analysisId,
    totalServerRows,
    serverPage,
    serverTotalRows,
    serverPageRows,
    serverSortKey,
    serverSortDirection,
  } = state as any;

  const userInteracted = useRef(false);

  useEffect(() => {
    if (baseState.clientId || baseState.websiteId) {
      userInteracted.current = true;
    }
  }, [baseState.clientId, baseState.websiteId]);

  useEffect(() => {
    dispatch({ type: 'SET_NGRAM_DATA', payload: [] });
  }, [baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate, dispatch]);

  const handleCustomDateRangeChange = (value: string, _startDate: string, _endDate: string) => {
    dispatch({ type: 'SET_CUSTOM_DATE_RANGE', payload: value });
  };

  useEffect(() => {
    dispatch({ type: 'SET_NGRAM_DATA', payload: [] });
    dispatch({ type: 'SET_AGGREGATED_DATA', payload: [] });
    dispatch({ type: 'SET_PREVIEW_DATA', payload: { preview: [], totalCount: 0 } });
    dispatch({ type: 'RESET_SERVER_PAGINATION' });
    dispatch({ type: 'SET_EXPORT_INFO', payload: { url: null, totalRows: 0 } });
  }, [
    config.nGramSize,
    config.minCos,
    config.minClicks,
    config.blacklist,
    config.selectedCampaigns,
    customDateRange,
    dispatch
  ]);

  const fetchData = useCallback(async () => {
    if (!baseState.clientId || !baseState.websiteId || baseState.websiteId === 'ALL') {
      return;
    }

    if (state.campaigns.length > 0 && config.selectedCampaigns.length === 0) {
      dispatch({ type: 'SET_EXPORT_INFO', payload: { url: null, totalRows: 0 } });
      dispatch({ type: 'RESET_SERVER_PAGINATION' });
      return;
    }

    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    dispatch({ type: 'SET_ANALYSIS_DURATION', payload: null });
    dispatch({ type: 'RESET_SERVER_PAGINATION' });

    const startTime = performance.now();

    try {
      const selectedRange = DATE_RANGE_OPTIONS.find(opt => opt.value === customDateRange);
      if (!selectedRange) throw new Error('Invalid date range selected');

      const campaignFilter =
        state.campaigns.length > 0 &&
        config.selectedCampaigns.length > 0 &&
        config.selectedCampaigns.length < state.campaigns.length
          ? config.selectedCampaigns
          : null;

      const response = await fetch(`${env.API_URL}/api/dev-tools/search-term-grader/aggregate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          websiteId: baseState.websiteId,
          dateRangeLabel: customDateRange,
          nGramSize: config.nGramSize,
          config: {
            blacklist: config.blacklist,
            selectedCampaigns: campaignFilter,
            minClicks: config.minClicks,
            minCos: config.minCos,
          },
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(
          err.error ||
          'Analysis data not found. Please use "Upload Client" to generate the data first.'
        );
      }

      const result = await response.json();
      if (!result.success) {
        throw new Error(result.error || 'Aggregation failed');
      }

      // Hydrate JSON-safe COS (null) back to Infinity for table rendering.
      const firstPage: NgramData[] = (result.preview || []).map((r: any) => ({
        ...r,
        cos: r.cos === null || r.cos === undefined ? Infinity : r.cos,
        campaigns: r.campaigns || [],
      }));

      dispatch({
        type: 'SET_ANALYSIS_ID',
        payload: result.analysisId || null,
      });
      dispatch({
        type: 'SET_EXPORT_INFO',
        payload: { url: null, totalRows: result.totalRows || 0 },
      });
      dispatch({
        type: 'SET_SERVER_PAGE_ROWS',
        payload: { rows: firstPage, totalRows: result.totalRows || 0 },
      });

      const elapsed = performance.now() - startTime;
      dispatch({ type: 'SET_ANALYSIS_DURATION', payload: elapsed });
    } catch (err) {
      console.error('Error fetching search term data:', err);
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : 'Analysis data not found.',
      });
      dispatch({ type: 'SET_ANALYSIS_DURATION', payload: null });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [baseState, config, customDateRange, state.campaigns.length, dispatch]);

  const fetchPage = useCallback(async () => {
    // Nothing to page through until an Analyze call has built a destination
    // table and returned an analysisId. This also prevents the debounced
    // effect from firing before the user clicks Analyze.
    if (!analysisId) return;

    const numericFilters: Record<string, { min?: string; max?: string }> = {};
    const numericFields: Array<keyof typeof filters> = [
      'impressions', 'clicks', 'conversions', 'revenue', 'cost',
      'ctr', 'cpc', 'vpc', 'cos', 'grossProfit',
    ];
    for (const field of numericFields) {
      const range = filters[field] as { min: string; max: string };
      if (range && (range.min || range.max)) {
        numericFilters[field as string] = { min: range.min, max: range.max };
      }
    }

    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/search-term-grader/paginate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          analysisId,
          page: serverPage,
          pageSize: pagination.pageSize,
          sortKey: serverSortKey,
          sortDirection: serverSortDirection,
          ngramFilter: filters.ngram || '',
          numericFilters,
        }),
      });

      if (!response.ok) {
        // 404 here means the destination table has expired (TTL is 4h) or
        // the server was restarted and lost its ACTIVE_ANALYSES map. Prompt
        // the user to re-run Analyze rather than showing a stale table.
        if (response.status === 404) {
          dispatch({
            type: 'SET_ERROR',
            payload: 'Analysis expired — please click Analyze again.',
          });
          dispatch({ type: 'SET_ANALYSIS_ID', payload: null });
          dispatch({ type: 'RESET_SERVER_PAGINATION' });
        }
        return;
      }

      const result = await response.json();
      if (!result.success) return;

      const rows: NgramData[] = (result.rows || []).map((r: any) => ({
        ...r,
        cos: r.cos === null || r.cos === undefined ? Infinity : r.cos,
        campaigns: r.campaigns || [],
      }));

      dispatch({
        type: 'SET_SERVER_PAGE_ROWS',
        payload: { rows, totalRows: result.totalRows || 0 },
      });
    } catch (err) {
      console.error('[SearchTermGrader] Error fetching page:', err);
    }
  }, [
    analysisId,
    serverPage, pagination.pageSize,
    serverSortKey, serverSortDirection,
    filters,
    dispatch,
  ]);

  useEffect(() => {
    const handle = setTimeout(() => { void fetchPage(); }, 250);
    return () => clearTimeout(handle);
  }, [fetchPage]);

  const handleAnalyze = () => {
    fetchData();
  };

  const canRun = Boolean(baseState.clientId && baseState.websiteId && baseState.websiteId !== 'ALL');

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="mb-md-2">
          <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            Search Term Grader
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Analyze search term performance using n-gram analysis to identify profitable and unprofitable patterns.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-md-2">
          <ClientSelector />
          <WebsiteSelector disableAllOption={true} />
          <CustomDateRangeSelector
            value={customDateRange}
            onChange={handleCustomDateRangeChange}
          />
        </div>
      </div>

      <ConfigurationPanel />

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark flex justify-between items-center">
        <div className="flex space-x-2">
          <Button
            onClick={handleAnalyze}
            disabled={isLoading || !canRun}
            variant="primary"
            isLoading={isLoading}
            leftIcon={<RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />}
          >
            Analyze
          </Button>
        </div>

        <div className="flex space-x-2">
          {analysisId && totalServerRows > 0 && (
            <Button
              onClick={exportCsv}
              disabled={isExporting}
              variant="secondary"
              isLoading={isExporting}
              leftIcon={<Download className="h-4 w-4" />}
            >
              Export CSV ({totalServerRows.toLocaleString()} rows)
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg border border-border dark:border-border-dark p-8 flex flex-col items-center justify-center gap-4">
          <Loader className="h-8 w-8 text-brand-primary dark:text-brand-primary-dark animate-spin" />
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            Processing n-gram analysis...
          </p>
        </div>
      ) : error ? (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded flex items-start">
          <AlertTriangle className="h-5 w-5 text-brand-error dark:text-brand-error-dark mt-0.5 mr-2 flex-shrink-0" />
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      ) : serverTotalRows > 0 ? (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <NgramTable
            data={serverPageRows}
            filteredDataLength={serverTotalRows}
            paginatedData={serverPageRows}
            filters={filters}
            sortConfig={{ key: serverSortKey, direction: serverSortDirection }}
            onTextFilter={(field, value) =>
              dispatch({ type: 'SET_TEXT_FILTER', payload: { field, value } })
            }
            onNumericFilter={(field, min, max) =>
              dispatch({ type: 'SET_NUMERIC_FILTER', payload: { field, min, max } })
            }
            onSort={(key) => sortData(key as any)}
          />

          <div className="flex items-center justify-between px-md-2 py-md-1 border-t border-border dark:border-border-dark">
            <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Showing {((serverPage - 1) * pagination.pageSize) + 1}
              –{Math.min(serverPage * pagination.pageSize, serverTotalRows)}
              {' '}of {serverTotalRows.toLocaleString()} ngrams
            </div>
            <div className="flex items-center gap-2">
              <select
                value={pagination.pageSize}
                onChange={(e) => setPageSize(parseInt(e.target.value, 10))}
                className="px-2 py-1 text-body-sm bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md text-text-primary dark:text-text-primary-dark font-inter"
              >
                {[25, 50, 100, 200, 500].map(n => (
                  <option key={n} value={n}>{n} / page</option>
                ))}
              </select>
              <Button
                variant="secondary"
                onClick={() => dispatch({ type: 'SET_SERVER_PAGE', payload: serverPage - 1 })}
                disabled={serverPage <= 1}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                onClick={() => dispatch({ type: 'SET_SERVER_PAGE', payload: serverPage + 1 })}
                disabled={serverPage * pagination.pageSize >= serverTotalRows}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark flex flex-col items-center justify-center py-16 text-center">
          <div className="mb-4 bg-container-grey dark:bg-ui-sidebar-dark rounded-full p-6">
            <Search className="w-12 h-12 text-icon-inactive dark:text-icon-inactive" strokeWidth={1.3} />
          </div>
          <h3 className="text-heading-sm font-medium text-text-primary dark:text-text-primary-dark mb-2 font-inter">
            No n-gram data available
          </h3>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark max-w-md font-inter">
            {!baseState.clientId
              ? 'Select a client to analyze search terms.'
              : !baseState.websiteId || baseState.websiteId === 'ALL'
              ? 'Select a specific website to analyze search terms.'
              : 'Click "Analyze" to generate n-gram analysis for the selected website.'}
          </p>
        </div>
      )}
    </div>
  );
};

export default SearchTermGraderContent;