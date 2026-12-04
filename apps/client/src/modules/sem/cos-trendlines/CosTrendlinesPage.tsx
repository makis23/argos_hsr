// apps/client/src/modules/sem/cos-trendlines/CosTrendlinesPage.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import { CosTrendlinesProvider, useCosTrendlines } from './contexts/CosTrendlinesContext';
import FilterPanel from '../../shared/FilterPanel';
import CosTrendlinesPanel from './CosTrendlinesPanel';
import env from '@/config/env';

const CosTrendlinesContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state: cosState, dispatch } = useCosTrendlines();
  const { isLoading } = cosState;

  // Track if user has clicked "Run Analysis" at least once
  const [hasRunAnalysis, setHasRunAnalysis] = useState(false);

  // Track the last filters that were used to make an API call
  const lastFetchedParams = useRef<string>("");

  // Reset run state and clear data when base filters change
  useEffect(() => {
    setHasRunAnalysis(false);
    dispatch({ type: 'SET_LABEL_DATA', payload: {} });
    lastFetchedParams.current = "";
  }, [baseState.clientId, baseState.websiteId, dispatch]);

  // Create a stable version of the current filters for comparison
  const currentParams = JSON.stringify({
    ...baseState,
    adFormats: cosState.adFormats,
    platform: cosState.platform,
    rollingAverage: cosState.rollingAverage
  });

  // Function to fetch data for all labels
  const fetchData = useCallback(async () => {
    // Set that an analysis has been attempted
    setHasRunAnalysis(true);

    // Don't fetch if we're already loading
    if (isLoading) {
      return;
    }

    // Don't fetch if client or website is not selected
    if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) {
      // This case is handled by the `canRun` prop, but as a safeguard:
      dispatch({ type: 'SET_ERROR', payload: 'Please select a Client and Website.' });
      setHasRunAnalysis(false); // Allow re-run after selection
      return;
    }

    // Don't fetch if no ad formats selected
    if (!cosState.adFormats || cosState.adFormats.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one ad format.' });
      setHasRunAnalysis(false); // Allow re-run after fixing
      return;
    }

    // Don't fetch if we've already fetched with these exact params
    if (lastFetchedParams.current === currentParams) {
      return;
    }

    console.log('[COS Trendlines] Fetching data with params:', currentParams);

    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });

    try {
      const filters = {
        clientId: baseState.clientId,
        websiteId: baseState.websiteId,
        startDate: baseState.startDate,
        endDate: baseState.endDate,
        adFormats: cosState.adFormats,
        platform: cosState.platform,
        metrics: ['cos'],
        rollingAverage: cosState.rollingAverage
      };

      const response = await fetch(`${env.API_URL}/api/sem/cos-trendlines/data-by-labels`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(filters),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();

      if (data.success) {
        dispatch({ type: 'SET_LABEL_DATA', payload: data.data });
        lastFetchedParams.current = currentParams; // Store params only on success
      } else {
        throw new Error(data.error || 'Failed to fetch COS trendline data');
      }
    } catch (error) {
      console.error('Error fetching COS trendline data:', error);
      dispatch({
        type: 'SET_ERROR',
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [
    baseState.clientId,
    baseState.websiteId,
    baseState.startDate,
    baseState.endDate,
    cosState.adFormats,
    cosState.platform,
    cosState.rollingAverage,
    isLoading,
    currentParams,
    dispatch
  ]);

  // Check if user can run analysis
  const canRun = Boolean(baseState.clientId && (baseState.websiteId || baseState.websiteId === 'ALL'));

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              COS Trendlines
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Cost of Sale trends by campaign labels
            </p>
          </div>
        </div>

        <FilterPanel showComparison={false} />
      </div>

      <CosTrendlinesPanel
        onRunAnalysis={fetchData}
        canRun={canRun}
        hasRunAnalysis={hasRunAnalysis}
      />
    </div>
  );
};

const CosTrendlinesPage: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <CosTrendlinesProvider>
        <CosTrendlinesContent />
      </CosTrendlinesProvider>
    </BaseFiltersProvider>
  );
};

export default CosTrendlinesPage;