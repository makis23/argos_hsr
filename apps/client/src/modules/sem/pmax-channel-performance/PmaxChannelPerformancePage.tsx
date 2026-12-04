// apps/client/src/modules/sem/pmax-channel-performance/PmaxChannelPerformancePage.tsx
import React, { useCallback, useEffect, useRef } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import { PmaxChannelProvider, usePmaxChannel } from './contexts/PmaxChannelContext';
import { fetchPmaxChannelReport, fetchPmaxFilterOptions } from './lib/api';
import { PMAX_CHANNEL_DATA_START } from '@argos/types';
import PmaxFilterBar from './components/PmaxFilterBar';
import PmaxChannelChart from './components/PmaxChannelChart';
import PmaxChannelTable from './components/PmaxChannelTable';

const PmaxChannelContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state, dispatch } = usePmaxChannel();
  const userInteracted = useRef(false);
  const lastFetchParams = useRef<string>('');

  useEffect(() => {
    if (baseState.clientId || baseState.websiteId) userInteracted.current = true;
  }, [baseState.clientId, baseState.websiteId]);

  useEffect(() => {
    if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) return;
    fetchPmaxFilterOptions(baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate)
      .then(options => dispatch({ type: 'SET_FILTER_OPTIONS', payload: options }))
      .catch(err => console.error('Failed to load PMax filter options:', err));
  }, [dispatch, baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate]);

  const currentParams = JSON.stringify({
    clientId: baseState.clientId,
    websiteId: baseState.websiteId,
    startDate: baseState.startDate,
    endDate: baseState.endDate,
    comparison: baseState.comparison,
    filters: state.filters,
  });

  const fetchData = useCallback(async () => {
    if (!userInteracted.current || state.isLoading) return;
    if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) return;
    if (lastFetchParams.current === currentParams) return;
    lastFetchParams.current = currentParams;

    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    const request = {
      clientId: baseState.clientId,
      websiteId: baseState.websiteId,
      startDate: baseState.startDate,
      endDate: baseState.endDate,
      comparison: baseState.comparison,
      showComparison: true,
      ...state.filters,
    };
    try {
      const data = await fetchPmaxChannelReport(request);
      dispatch({ type: 'SET_DATA', payload: { data, request } });
    } catch (error) {
      lastFetchParams.current = '';
      dispatch({ type: 'SET_ERROR', payload: error instanceof Error ? error.message : 'Failed to load PMax channel data' });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [dispatch, state.isLoading, state.filters, baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate, baseState.comparison, currentParams]);

  const showDataStartBanner = baseState.startDate < PMAX_CHANNEL_DATA_START;

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="mb-md-2">
          <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            PMax Channel Performance
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Performance Max results by advertising channel. Google Ads only — Microsoft Ads is not included in this report. Chart shows the current period; comparisons appear in the table.
          </p>
        </div>
        <FilterPanel />
        <PmaxFilterBar onRun={fetchData} />
      </div>

      {showDataStartBanner && (
        <div className="rounded-lg border border-border dark:border-border-dark p-md-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          Channel-level data is only available from {PMAX_CHANNEL_DATA_START}. Dates before that return no channel breakdown.
        </div>
      )}
      {state.data?.notices.map(notice => (
        <div key={notice} className="rounded-lg border border-border dark:border-border-dark p-md-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          {notice}
        </div>
      ))}
      {state.error && (
        <div className="rounded-lg border border-border dark:border-border-dark p-md-2 text-body-sm text-red-600 dark:text-red-400 font-inter">
          {state.error}
        </div>
      )}

      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <PmaxChannelChart />
      </div>
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <PmaxChannelTable />
      </div>
    </div>
  );
};

const PmaxChannelPerformancePage: React.FC = () => (
  <BaseFiltersProvider>
    <PmaxChannelProvider>
      <PmaxChannelContent />
    </PmaxChannelProvider>
  </BaseFiltersProvider>
);

export default PmaxChannelPerformancePage;
