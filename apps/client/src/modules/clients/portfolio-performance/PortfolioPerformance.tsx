// apps/client/src/modules/clients/portfolio-performance/PortfolioPerformance.tsx
import React, { useEffect, useCallback, useState, useMemo } from 'react';
import { PortfolioPerformanceProvider, usePortfolioPerformance } from './contexts/PortfolioPerformanceContext';
import PortfolioFilters from './components/PortfolioFilters';
import PortfolioChart from './components/PortfolioChart';
import PortfolioTable from './components/PortfolioTable';
import { fetchPortfolioData, fetchLagByAccountIds } from './services/portfolioService';
import { AlertTriangle, Play, Calendar, ScanEye, Loader } from 'lucide-react';
import { BaseFiltersProvider } from '@/contexts/BaseFiltersContext';
import { Button } from '@/components/ui';

type LagMap = Record<string, { lag_days: number[]; search_lag: number[]; shopping_lag: number[] }>;

function computeAvgLagValue(accountIds: string[], lagMap: LagMap, startDate: string, endDate: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const days: Date[] = [];
  const cur = new Date(startDate + 'T00:00:00');
  const end = new Date(endDate + 'T00:00:00');
  while (cur <= end) {
    days.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
  }

  if (days.length === 0 || accountIds.length === 0) return 1;

  let total = 0;
  let count = 0;

  for (const day of days) {
    const daysDiff = Math.max(0, Math.floor((today.getTime() - day.getTime()) / (1000 * 60 * 60 * 24)));
    for (const accountId of accountIds) {
      const cleanId = accountId.replace(/-/g, '');
      const lagData = lagMap[cleanId];
      if (!lagData) continue;
      const idx = lagData.lag_days.indexOf(daysDiff);
      if (idx === -1) continue;
      const searchVal = lagData.search_lag[idx] ?? 1;
      const shoppingVal = lagData.shopping_lag[idx] ?? 1;
      total += (searchVal + shoppingVal) / 2;
      count++;
    }
  }

  return count > 0 ? total / count : 1;
}

const PortfolioPerformanceContent: React.FC = () => {
  const { state, dispatch } = usePortfolioPerformance();
  const { filters, appliedFilters, chartData, comparisonDateRange, isLoading, error, shouldFetch, conversionLagEnabled } = state;
  
  const [isLensActive, setIsLensActive] = useState(false);
  const [lagData, setLagData] = useState<LagMap | null>(null);

  const displayData = useMemo(() => {
    if (!chartData?.data) return null;
    if (!conversionLagEnabled || !lagData || !appliedFilters) return chartData.data as any[];

    return (chartData.data as any[]).map((point: any) => {
      const accountIds: string[] = point.accountIds ?? [];
      if (accountIds.length === 0) return point;

      const avgLag = computeAvgLagValue(accountIds, lagData, appliedFilters.startDate, appliedFilters.endDate);
      const adjCurrentValue = (point.currentValue ?? 0) * avgLag;
      const compVal = point.comparisonValue ?? 0;

      let newValue: number;
      let newColor: string;

      if (point.status === 'no_previous_data') {
        newValue = adjCurrentValue > 0 ? 100 : 0;
        newColor = '#EAB308';
      } else if (compVal === 0) {
        newValue = adjCurrentValue > 0 ? 100 : 0;
        newColor = '#EAB308';
      } else {
        newValue = appliedFilters.calculation === 'percentChange'
          ? ((adjCurrentValue - compVal) / compVal) * 100
          : adjCurrentValue - compVal;
        newColor = newValue > 0 ? '#4CAF50' : (newValue < 0 ? '#E91E63' : '#808080');
      }

      return { ...point, currentValue: adjCurrentValue, value: newValue, color: newColor };
    });
  }, [chartData, conversionLagEnabled, lagData, appliedFilters]);

  const hasOutliers = useMemo(() => {
    if (!displayData) return false;
    return displayData.some((d: any) => {
      const val = d.value || 0;
      return val > 300 || val < -100;
    });
  }, [displayData]);

  const fetchData = useCallback(async () => {
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    dispatch({ type: 'SET_SHOULD_FETCH', payload: false });
    
    setIsLensActive(false);

    const filtersToApply = { ...filters };

    try {
      const response: any = await fetchPortfolioData(filtersToApply);
      
      dispatch({ type: 'SET_CHART_DATA', payload: response });
      
      if (response.comparisonStartDate && response.comparisonEndDate) {
        dispatch({ 
          type: 'SET_COMPARISON_DATE_RANGE', 
          payload: { 
            startDate: response.comparisonStartDate, 
            endDate: response.comparisonEndDate 
          } 
        });
      } else {
        dispatch({ type: 'SET_COMPARISON_DATE_RANGE', payload: null });
      }

      dispatch({ type: 'SET_APPLIED_FILTERS', payload: filtersToApply });
      
    } catch (error) {
      console.error('Error fetching portfolio data:', error);
      dispatch({ 
        type: 'SET_ERROR', 
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data' 
      });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [filters, dispatch]);

  useEffect(() => {
    if (shouldFetch) {
      fetchData();
    }
  }, [shouldFetch, fetchData]);

  useEffect(() => {
    if (!conversionLagEnabled || !chartData?.data) {
      setLagData(null);
      return;
    }

    const allAccountIds = [...new Set(
      (chartData.data as any[]).flatMap((p: any) => p.accountIds ?? [])
    )];

    if (allAccountIds.length === 0) {
      setLagData(null);
      return;
    }

    fetchLagByAccountIds(allAccountIds).then(data => setLagData(data));
  }, [conversionLagEnabled, chartData]);

  const handleRunClick = () => {
    dispatch({ type: 'SET_SHOULD_FETCH', payload: true });
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="flex items-center justify-between mb-md-2">
          <div>
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              Portfolio Performance S-Chart
            </h1>
            <div className="flex flex-col gap-1">
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
                View performance metrics across all clients or websites in a sorted chart format.
              </p>
              
              {appliedFilters && comparisonDateRange && !isLoading && (
                <div className="flex items-center text-body-sm font-medium text-brand-primary dark:text-brand-primary-dark mt-2 p-2 bg-container-info-muted dark:bg-container-info-muted-dark rounded border border-brand-primary dark:border-brand-primary-dark w-fit font-inter">
                  <Calendar className="h-4 w-4 mr-2" strokeWidth={1.3} />
                  <span>
                    Comparing <strong>{appliedFilters.startDate} - {appliedFilters.endDate}</strong> vs <strong>{comparisonDateRange.startDate} - {comparisonDateRange.endDate}</strong>
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <PortfolioFilters />

        <div className="flex justify-between items-end pt-md-2 border-t border-border dark:border-border-dark">
          <Button
            onClick={handleRunClick}
            disabled={isLoading}
            variant="primary"
            leftIcon={<Play className="h-4 w-4" strokeWidth={1.3} />}
          >
            Run
          </Button>

          {appliedFilters && hasOutliers && !isLoading && (
             <Button
              onClick={() => setIsLensActive(!isLensActive)}
              variant="secondary"
              leftIcon={<ScanEye className="h-4 w-4" strokeWidth={1.3} />}
            >
              {isLensActive ? "Show Original" : "Zoom In"}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <div className="flex">
            <AlertTriangle className="h-5 w-5 text-brand-error dark:text-brand-error-dark mr-2" strokeWidth={1.3} />
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
              {error}
            </p>
          </div>
        </div>
      )}

      {isLoading && !appliedFilters && (
        <div className="flex flex-col items-center justify-center h-96 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <Loader className="h-10 w-10 text-brand-primary dark:text-brand-primary-dark animate-spin mb-md" strokeWidth={1.3} />
          <p className="text-text-subtitle dark:text-text-subtitle-dark font-medium text-body-sm font-inter">Loading data...</p>
        </div>
      )}

      {appliedFilters && (
        <>
          <PortfolioChart
            data={displayData || []}
            filters={appliedFilters}
            isLoading={isLoading}
            domain={isLensActive ? [-100, 300] : ['auto', 'auto']}
          />

          {displayData && displayData.length > 0 && (
              <PortfolioTable
                  data={displayData as any}
                  filters={appliedFilters}
                  conversionLagEnabled={conversionLagEnabled}
              />
          )}
        </>
      )}
    </div>
  );
};

const PortfolioPerformance: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <PortfolioPerformanceProvider>
        <PortfolioPerformanceContent />
      </PortfolioPerformanceProvider>
    </BaseFiltersProvider>
  );
};

export default PortfolioPerformance;