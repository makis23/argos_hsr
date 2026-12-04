// apps/client/src/modules/sem/MetricsVitalsPage.tsx
import React, { useCallback, useEffect, useRef } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import { MetricsVitalsProvider, useMetricsVitals } from './contexts/MetricsVitalsContext';
import FilterPanel from '../../shared/FilterPanel';
import MetricsVitalsPanel from './MetricsVitalsPanel';
import env from '@/config/env';
import { ChartData, SeriesData } from '@argos/types';


const MetricsVitalsContent: React.FC = () => {
  const { state: baseState, dispatch: baseDispatch, getLabels } = useBaseFilters();
  const { state: metricsState, dispatch } = useMetricsVitals();
  const { isLoading } = metricsState;

  const lastFetchedParams = useRef<string>("");

  useEffect(() => {
    dispatch({
      type: 'SET_METRICS',
      payload: ['clicks', 'cost', 'convRate', 'cpc']
    });
  }, [dispatch]);

  useEffect(() => {
    if (baseState.clientId || baseState.websiteId) {
      dispatch({ type: 'SET_PLATFORM', payload: 'google' });
    }
  }, [baseState.clientId, baseState.websiteId, dispatch]);

  useEffect(() => {
    if (!baseState.clientId || !baseState.websiteId) {
      dispatch({
        type: 'SET_AVAILABLE_LABELS',
        payload: { google: [], microsoft: [], both: [] }
      });
      dispatch({ type: 'SET_LABELS', payload: [] });
      dispatch({ type: 'SET_AD_FORMATS', payload: [] });
      return;
    }

    if (baseState.isLoadingLabels) return;

    const cached = getLabels(baseState.clientId, baseState.websiteId);

    if (cached) {
      dispatch({ type: 'SET_AVAILABLE_LABELS', payload: cached });

      const initialLabels =
        metricsState.platform === 'google' ? cached.google :
        metricsState.platform === 'microsoft' ? cached.microsoft :
        cached.both;

      dispatch({ type: 'SET_LABELS', payload: initialLabels });

      const initialFormats =
        metricsState.platform === 'google'
          ? ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX']
          : metricsState.platform === 'microsoft'
          ? ['SHOPPING', 'TEXT/OTHER']
          : ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX', 'TEXT/OTHER'];

      dispatch({ type: 'SET_AD_FORMATS', payload: initialFormats });
    } else {
      // Labels not in cache — fetch them directly. This handles the case where Metrics & Vitals
      // is loaded with a client already selected (e.g. coming from SEM Summary which has its own
      // BaseFiltersProvider, so the shared LabelsPrefetcher never ran for this local context).
      const cacheKey = `${baseState.clientId}-${baseState.websiteId}`;
      baseDispatch({ type: 'SET_LOADING_LABELS', payload: true });

      Promise.all([
        fetch(`${env.API_URL}/api/sem/available-labels`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ clientId: baseState.clientId, websiteId: baseState.websiteId, platform: 'google' })
        }).then(r => r.json()),
        fetch(`${env.API_URL}/api/sem/available-labels`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ clientId: baseState.clientId, websiteId: baseState.websiteId, platform: 'microsoft' })
        }).then(r => r.json())
      ]).then(([googleData, microsoftData]) => {
        const googleLabels: string[] = googleData.success ? googleData.labels : [];
        const microsoftLabels: string[] = microsoftData.success ? microsoftData.labels : [];
        const bothLabels = [
          ...googleLabels.map(l => `${l} (Google Ads)`),
          ...microsoftLabels.map(l => `${l} (Microsoft Ads)`)
        ];
        baseDispatch({
          type: 'SET_LABELS_CACHE',
          payload: { key: cacheKey, labels: { google: googleLabels, microsoft: microsoftLabels, both: bothLabels } }
        });
      }).catch(err => {
        console.error('[MetricsVitals] Error fetching labels:', err);
      }).finally(() => {
        baseDispatch({ type: 'SET_LOADING_LABELS', payload: false });
      });
    }
  }, [baseState.clientId, baseState.websiteId, metricsState.platform, dispatch, baseDispatch, getLabels, baseState.isLoadingLabels]);

  const currentParams = JSON.stringify({
    ...baseState,
    metrics: metricsState.metrics,
    labels: metricsState.labels,
    adFormats: metricsState.adFormats,
    platform: metricsState.platform,
    rollingAverage: metricsState.rollingAverage,
    viewMode: metricsState.viewMode,
    useLag: metricsState.useLag
  });

  const isBrandLabel = (label: string): boolean => {
    const baseName = label.replace(' (Google Ads)', '').replace(' (Microsoft Ads)', '');
    return baseName.toLowerCase().startsWith('brand');
  };

  const fetchData = useCallback(() => {
    if (isLoading) return;

    if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) return;

    if (!metricsState.metrics || metricsState.metrics.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one metric.' });
      return;
    }

    if (!metricsState.labels || metricsState.labels.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one label.' });
      return;
    }

    if (!metricsState.adFormats || metricsState.adFormats.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one ad format.' });
      return;
    }

    if (lastFetchedParams.current === currentParams) return;
    lastFetchedParams.current = currentParams;

    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });

    const { viewMode, labels, platform, metrics, adFormats, rollingAverage, useLag } = metricsState;

    const makeApiCall = (labelSubset: string[]): Promise<ChartData> =>
      fetch(`${env.API_URL}/api/sem/metrics-vitals/data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: baseState.clientId,
          websiteId: baseState.websiteId,
          startDate: baseState.startDate,
          endDate: baseState.endDate,
          comparison: baseState.comparison,
          platform,
          metrics,
          labels: labelSubset,
          adFormats,
          rollingAverage,
          useLag
        }),
      })
        .then(response => {
          if (!response.ok) throw new Error(`Failed to fetch data: ${response.status} ${response.statusText}`);
          return response.json();
        })
        .then(data => {
          if (!data.success) throw new Error(data.error || 'Failed to fetch data');
          return data.data as ChartData;
        });

    const onError = (error: unknown) => {
      dispatch({
        type: 'SET_ERROR',
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
      console.error('Error fetching metrics data:', error);
    };

    if (viewMode === 'aggregate') {
      makeApiCall(labels)
        .then(data => {
          dispatch({ type: 'SET_CHART_DATA', payload: data });
          dispatch({ type: 'SET_MULTI_SERIES_DATA', payload: null });
        })
        .catch(onError)
        .finally(() => dispatch({ type: 'SET_LOADING', payload: false }));

    } else if (viewMode === 'brand-nonbrand') {
      const brandLabels = labels.filter(isBrandLabel);
      const nonBrandLabels = labels.filter(l => !isBrandLabel(l));
      const groups = [
        { name: 'Brand', labels: brandLabels },
        { name: 'Non-Brand', labels: nonBrandLabels }
      ].filter(g => g.labels.length > 0);

      Promise.all(
        groups.map(g => makeApiCall(g.labels).then(data => ({ name: g.name, ...data } as SeriesData)))
      )
        .then(results => {
          dispatch({ type: 'SET_MULTI_SERIES_DATA', payload: results });
          dispatch({ type: 'SET_CHART_DATA', payload: null });
        })
        .catch(onError)
        .finally(() => dispatch({ type: 'SET_LOADING', payload: false }));

    } else {
      // per-label: one call per selected label
      Promise.all(
        labels.map(label => makeApiCall([label]).then(data => ({ name: label, ...data } as SeriesData)))
      )
        .then(results => {
          dispatch({ type: 'SET_MULTI_SERIES_DATA', payload: results });
          dispatch({ type: 'SET_CHART_DATA', payload: null });
        })
        .catch(onError)
        .finally(() => dispatch({ type: 'SET_LOADING', payload: false }));
    }
  }, [
    dispatch,
    isLoading,
    baseState,
    metricsState,
    currentParams
  ]);

  // Keep a live handle on the latest fetchData so the lag effect below can call it
  // without re-firing every time an unrelated filter changes.
  const fetchDataRef = useRef(fetchData);
  useEffect(() => {
    fetchDataRef.current = fetchData;
  });

  const hasResults = Boolean(metricsState.chartData || metricsState.multiSeriesData);
  const hasResultsRef = useRef(hasResults);
  hasResultsRef.current = hasResults;

  // Flipping the conversion lag switch re-queries straight away — the adjustment is
  // applied server-side, so the toggle would otherwise look inert until the next
  // Run Analysis click. Skipped on first render and while the report is empty.
  const isFirstLagRender = useRef(true);
  useEffect(() => {
    if (isFirstLagRender.current) {
      isFirstLagRender.current = false;
      return;
    }
    if (!hasResultsRef.current) return;
    fetchDataRef.current();
  }, [metricsState.useLag]);

  const canRun = Boolean(baseState.clientId && (baseState.websiteId || baseState.websiteId === 'ALL'));

  const isWaitingForLabels = Boolean(
    canRun &&
    metricsState.availableLabels.google.length === 0 &&
    metricsState.availableLabels.microsoft.length === 0
  );

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Metrics & Vitals
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              View and compare advertising performance metrics across different periods.
            </p>
          </div>
        </div>

        <FilterPanel />
      </div>

      <MetricsVitalsPanel onRunAnalysis={fetchData} canRun={canRun} isLoadingLabels={isWaitingForLabels} />
    </div>
  );
};


const MetricsVitalsPage: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <MetricsVitalsProvider>
        <MetricsVitalsContent />
      </MetricsVitalsProvider>
    </BaseFiltersProvider>
  );
};

export default MetricsVitalsPage;
