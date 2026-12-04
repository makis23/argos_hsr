// apps/client/src/modules/clients/portfolio-performance-over-time/PortfolioPerformanceOverTime.tsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Loader, Play } from 'lucide-react';
import { Button } from '@/components/ui';
import { BaseFiltersProvider } from '@/contexts/BaseFiltersContext';
import {
  PortfolioOverTimeProvider,
  usePortfolioOverTime,
} from './contexts/PortfolioOverTimeContext';
import OverTimeFilters from './components/OverTimeFilters';
import OverTimeChart from './components/OverTimeChart';
import OverTimeTable from './components/OverTimeTable';
import { applyConversionLag } from './lib/applyLag';
import { formatAccountId } from './lib/formatAccountId';
import { exportOverTimeCsv } from './lib/exportCsv';
import { fetchLagByAccountIds, fetchOverTimeData } from './services/overTimeService';
import type { LagMap } from '@argos/types';

/** Beyond this the panel crowds out the report; the rest go to the CSV. */
const FAILED_ACCOUNTS_SHOWN = 10;

const PortfolioPerformanceOverTimeContent: React.FC = () => {
  const { state, dispatch } = usePortfolioOverTime();
  const { filters, appliedFilters, data, isLoading, error, shouldFetch, conversionLagEnabled } =
    state;

  const [lagMap, setLagMap] = useState<LagMap | null>(null);

  const fetchData = useCallback(async () => {
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    dispatch({ type: 'SET_SHOULD_FETCH', payload: false });

    const filtersToApply = { ...filters };

    try {
      const response = await fetchOverTimeData(filtersToApply);
      dispatch({ type: 'SET_DATA', payload: response });
      dispatch({ type: 'SET_APPLIED_FILTERS', payload: filtersToApply });
    } catch (err) {
      console.error('Error fetching portfolio over time data:', err);
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : 'An error occurred while fetching data',
      });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [filters, dispatch]);

  useEffect(() => {
    if (shouldFetch) fetchData();
  }, [shouldFetch, fetchData]);

  useEffect(() => {
    if (!conversionLagEnabled || !data) {
      setLagMap(null);
      return;
    }

    const accountIds = [...new Set(data.rows.flatMap((r) => r.accountIds))];
    if (accountIds.length === 0) {
      setLagMap(null);
      return;
    }

    let cancelled = false;
    fetchLagByAccountIds(accountIds).then((map) => {
      if (!cancelled) setLagMap(map);
    });
    return () => {
      cancelled = true;
    };
  }, [conversionLagEnabled, data]);

  const displayData = useMemo(
    () => (data ? applyConversionLag(data, lagMap, conversionLagEnabled) : null),
    [data, lagMap, conversionLagEnabled]
  );

  const handleExport = () => {
    if (!displayData || !appliedFilters) return;
    exportOverTimeCsv(
      displayData.rows,
      displayData.weeks,
      displayData.meta,
      appliedFilters,
      conversionLagEnabled
    );
  };

  return (
    <div className="space-y-md-2">
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="mb-md-2">
          <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
            Portfolio Performance Over Time
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            Weekly year-over-year performance across the portfolio, each week compared
            against the same week one year earlier.
          </p>
        </div>

        <OverTimeFilters />

        <div className="flex justify-between items-end pt-md-2 border-t border-border dark:border-border-dark">
          <Button
            onClick={() => dispatch({ type: 'SET_SHOULD_FETCH', payload: true })}
            disabled={isLoading}
            variant="primary"
            leftIcon={<Play className="h-4 w-4" strokeWidth={1.3} />}
          >
            {isLoading ? 'Running…' : 'Run Report'}
          </Button>

          {displayData && !isLoading && (
            <Button
              onClick={handleExport}
              variant="secondary"
              leftIcon={<Download className="h-4 w-4" strokeWidth={1.3} />}
            >
              Export CSV
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <div className="flex">
            <AlertTriangle
              className="h-5 w-5 text-brand-error dark:text-brand-error-dark mr-2"
              strokeWidth={1.3}
            />
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
              {error}
            </p>
          </div>
        </div>
      )}

      {isLoading && (
        <div className="flex flex-col items-center justify-center h-96 bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <Loader
            className="h-10 w-10 text-brand-primary dark:text-brand-primary-dark animate-spin mb-md"
            strokeWidth={1.3}
          />
          <p className="text-text-subtitle dark:text-text-subtitle-dark font-medium text-body-sm font-inter">
            Pulling a year of weekly data for every account. This usually takes under a
            minute.
          </p>
        </div>
      )}

      {!isLoading && displayData && appliedFilters && (
        <>
          {displayData.meta.accountsFailed > 0 && (
            <div className="bg-container-warning-muted dark:bg-container-warning-muted-dark border-l-4 border-brand-warning dark:border-brand-warning-dark p-md rounded">
              <p className="text-body-sm text-text-primary dark:text-text-primary-dark font-inter">
                {displayData.meta.accountsFailed} of {displayData.meta.accountsQueried}{' '}
                Google Ads accounts failed to return data and are missing from these
                totals:
              </p>
              <ul className="mt-2 space-y-1">
                {displayData.meta.failedAccounts
                  .slice(0, FAILED_ACCOUNTS_SHOWN)
                  .map((account) => (
                    <li
                      key={account.accountId}
                      className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter"
                    >
                      <span className="text-text-primary dark:text-text-primary-dark">
                        {account.entityName}
                      </span>{' '}
                      — {formatAccountId(account.accountId)}
                    </li>
                  ))}
              </ul>
              {displayData.meta.failedAccounts.length > FAILED_ACCOUNTS_SHOWN && (
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  and {displayData.meta.failedAccounts.length - FAILED_ACCOUNTS_SHOWN}{' '}
                  more — the full list is in the CSV export.
                </p>
              )}
            </div>
          )}

          <OverTimeChart weeks={displayData.weeks} filters={appliedFilters} />

          {displayData.rows.length > 0 ? (
            <OverTimeTable rows={displayData.rows} filters={appliedFilters} />
          ) : (
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                No data returned for this range.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const PortfolioPerformanceOverTime: React.FC = () => (
  <BaseFiltersProvider>
    <PortfolioOverTimeProvider>
      <PortfolioPerformanceOverTimeContent />
    </PortfolioOverTimeProvider>
  </BaseFiltersProvider>
);

export default PortfolioPerformanceOverTime;
