// apps/client/src/modules/sem/pivot-table/SemPivotTable.tsx
import React, { useEffect, useCallback, useRef, useState } from 'react';
import { PivotTableProvider, usePivotTable } from './contexts/PivotTableContext';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import PivotTableFields from './components/PivotTableFields';
import PivotTableResults from './components/PivotTableResults';
import env from '@/config/env';

const SemPivotTableContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state: pivotState, dispatch } = usePivotTable();
  const { dimensions, metrics, settings, isLoading } = pivotState;
  
  const userInteracted = useRef(false);
  const lastFetchParams = useRef<string>("");
  const [conversionLagEnabled, setConversionLagEnabled] = useState(false);

  useEffect(() => {
    if (baseState.clientId || baseState.websiteId) {
      userInteracted.current = true;
    }
  }, [baseState.clientId, baseState.websiteId]);

  useEffect(() => {
    dispatch({ type: 'SET_ROWS', payload: [] });
  }, [dispatch, baseState.clientId]); 

  const currentParams = JSON.stringify({
    websiteId: baseState.websiteId,
    startDate: baseState.startDate,
    endDate: baseState.endDate,
    comparison: baseState.comparison,
    dimensions: dimensions.filter(d => d.included).map(d => d.id),
    metrics: metrics.filter(m => m.included).map(m => m.id),
    showComparison: settings.showComparison,
    weekStartDay: settings.weekStartDay
  });

  const fetchPivotData = useCallback(async () => {
    if (!userInteracted.current) {
      return;
    }
    
    if (isLoading) {
      return;
    }

    if (!baseState.clientId || (!baseState.websiteId && baseState.websiteId !== 'ALL')) {
      return;
    }

    const includedDimensions = dimensions.filter(d => d.included).map(d => d.id);
    const includedMetrics = metrics.filter(m => m.included).map(m => m.id);

    if (includedDimensions.length === 0 || includedMetrics.length === 0) {
      dispatch({ type: 'SET_ROWS', payload: [] });
      return;
    }

    if (lastFetchParams.current === currentParams) {
      return;
    }

    lastFetchParams.current = currentParams;

    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });

    try {
      const queryParams = new URLSearchParams({
        website: baseState.websiteId,
        startDate: baseState.startDate,
        endDate: baseState.endDate,
        comparison: baseState.comparison
      });

      const response = await fetch(`${env.API_URL}/api/sem/pivot-table?${queryParams}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          dimensions: includedDimensions,
          metrics: includedMetrics,
          showComparison: settings.showComparison,
          weekStartDay: settings.weekStartDay,
          clientId: baseState.clientId
        }),
      });

      if (!response.ok) {
        throw new Error(`Error fetching pivot data: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      if (data.success) {
        dispatch({ type: 'SET_ROWS', payload: data.data.rows || [] });
      } else {
        throw new Error(data.error || 'Failed to fetch pivot data (API indicated failure)');
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred while fetching data';
      dispatch({ type: 'SET_ERROR', payload: errorMessage });
      console.error('Error fetching pivot data:', error);
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [
    dispatch, 
    isLoading,
    baseState.clientId,
    baseState.websiteId,
    baseState.startDate,
    baseState.endDate,
    baseState.comparison,
    dimensions,
    metrics,
    settings.showComparison,
    currentParams
  ]);

  const runAnalysis = () => {
    fetchPivotData();
  };

  return (
    <div className="space-y-md-2">
      {/* Header & Filter Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
              Pivot Table
            </h1>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
              Analyze and pivot your SEM data across multiple dimensions and metrics.
            </p>
          </div>
        </div>

        <FilterPanel />
      </div>
      
      {/* Configuration Fields Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <PivotTableFields />
      </div>

      {/* Results Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <PivotTableResults 
          onRunAnalysis={runAnalysis} 
          conversionLagEnabled={conversionLagEnabled}
          onToggleLag={setConversionLagEnabled}
        />
      </div>
    </div>
  );
};

const SemPivotTable: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <PivotTableProvider>
        <SemPivotTableContent />
      </PivotTableProvider>
    </BaseFiltersProvider>
  );
};

export default SemPivotTable;