// apps/client/src/modules/sem/sem-forecast/SemForecast.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import SemForecastChart from './components/SemForecastChart';
import ProgressBar from '../../seo/exec-summary/components/ProgressBar';
import { ProgressBarProps } from '@argos/types';
import { SemForecastProvider, useSemForecast } from './contexts/SemForecastContext';
import { Info, Play } from 'lucide-react';
import ForecastDateRangeSelector from '../../shared/ForecastDateRangeSelector';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import { Button } from '@/components/ui';

interface InternalProgressData {
    qtdCurrentValue: number;
    qtdTargetValue: number;
    fullQuarterTargetValue: number;
    forecastStatus: 'on-forecast' | 'above-forecast' | 'below-forecast';
    statusText: string;
}

const SemForecastContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state: forecastState, fetchSemForecastData } = useSemForecast();
  const { forecastData, isLoading, error } = forecastState;

  const [forecastMode, setForecastMode] = useState<'qtd' | 'full'>('qtd');
  const [progressBarDisplayData, setProgressBarDisplayData] = useState<ProgressBarProps>({
      currentValue: 0,
      qtdTargetValue: 0,
      fullQuarterTargetValue: 0,
      statusText: "Select Website"
  });
  
  const [hasRunAnalysis, setHasRunAnalysis] = useState(false);
  const [historicalRange, setHistoricalRange] = useState<string>('2years');
  const [forecastRange, setForecastRange] = useState<string>('next_quarter');
  const [modelVersion, setModelVersion] = useState<string>('v1');

  const runAnalysis = () => {
    if (baseState.clientId && baseState.websiteId && baseState.websiteId !== 'ALL') {
      setHasRunAnalysis(true);
      fetchSemForecastData(baseState.clientId, baseState.websiteId, {
        historicalRange,
        forecastRange
      }, modelVersion);
    }
  };
  
  const internalProgressData = useMemo((): InternalProgressData | null => {
    if (isLoading || forecastData.length === 0 || !hasRunAnalysis) return null;

    const currentDate = new Date();
    const currentQuarter = Math.floor(currentDate.getMonth() / 3);
    const currentYear = currentDate.getFullYear();
    const quarterStartDate = new Date(currentYear, currentQuarter * 3, 1);

    const observedData = forecastData.filter(d => d.type === 'Observed' && new Date(d.week) >= quarterStartDate);
    const forecastForObservedPeriod = forecastData.filter(d => new Date(d.week) >= quarterStartDate && new Date(d.week) <= currentDate);
    const fullQuarterForecastData = forecastData.filter(d => {
        const d_date = new Date(d.week);
        return d_date.getFullYear() === currentYear && Math.floor(d_date.getMonth() / 3) === currentQuarter;
    });

    const qtdCurrentValue = observedData.reduce((sum, item) => sum + (item.revenue || 0), 0);
    const qtdTargetValue = forecastForObservedPeriod.reduce((sum, item) => sum + (item.revenue_fc || 0), 0);
    const fullQuarterTargetValue = fullQuarterForecastData.reduce((sum, item) => sum + (item.revenue_fc || 0), 0);
    
    const ratio = qtdTargetValue > 0 ? qtdCurrentValue / qtdTargetValue : 1;
    let forecastStatus: 'on-forecast' | 'above-forecast' | 'below-forecast' = 'on-forecast';
    let statusText = "On Forecast";
    if (ratio > 1.1) {
        forecastStatus = 'above-forecast';
        statusText = "Above Forecast";
    } else if (ratio < 0.9) {
        forecastStatus = 'below-forecast';
        statusText = "Below Forecast";
    }

    return {
      qtdCurrentValue,
      qtdTargetValue,
      fullQuarterTargetValue,
      forecastStatus,
      statusText
    };
  }, [isLoading, forecastData, hasRunAnalysis]);

  useEffect(() => {
    if (!internalProgressData) {
        setProgressBarDisplayData({ currentValue: 0, qtdTargetValue: 0, fullQuarterTargetValue: 0, statusText: "Select Website" });
        return;
    }
    if (forecastMode === 'qtd') {
      setProgressBarDisplayData({
        currentValue: internalProgressData.qtdCurrentValue,
        qtdTargetValue: internalProgressData.qtdTargetValue,
        fullQuarterTargetValue: internalProgressData.fullQuarterTargetValue,
        maxValue: internalProgressData.qtdTargetValue,
        statusText: `${internalProgressData.statusText} (QTD)`,
        status: internalProgressData.forecastStatus
      });
    } else {
      setProgressBarDisplayData({
        currentValue: internalProgressData.qtdCurrentValue,
        qtdTargetValue: internalProgressData.qtdTargetValue,
        fullQuarterTargetValue: internalProgressData.fullQuarterTargetValue,
        maxValue: internalProgressData.fullQuarterTargetValue,
        statusText: `${internalProgressData.statusText} (Full)`,
        status: internalProgressData.forecastStatus
      });
    }
  }, [forecastMode, internalProgressData]);

  const canRun = Boolean(baseState.clientId && baseState.websiteId && baseState.websiteId !== 'ALL');

  return (
    <div className="space-y-md-2">
      {/* Main Filter Card */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        
        {/* Header Section (Inside Card) */}
        <div className="mb-md-2">
          <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            SEM Forecast
          </h1>
          <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
            View a summary of key performance indicators and revenue forecasts for paid search.
          </p>
        </div>

        {/* Filters Grid: Client & Website */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-md-2 mb-md-2">
          <ClientSelector />
          <WebsiteSelector disableAllOption={true} />
        </div>

        {/* Filters Grid: Forecast Configuration */}
        <div className="mb-md-2">
          <h4 className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark mb-2 font-inter">
             Forecast Configuration
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-md-2">
            <ForecastDateRangeSelector
                historicalRange={historicalRange}
                onHistoricalRangeChange={setHistoricalRange}
                forecastRange={forecastRange}
                onForecastRangeChange={setForecastRange}
                modelVersion={modelVersion}
                onModelVersionChange={setModelVersion}
                disabled={isLoading}
              />
          </div>
        </div>
        
        {/* Run Analysis Button Row */}
        <div className="flex items-center justify-start pt-md border-t border-border dark:border-border-dark mt-md-2">
          <div className="flex items-center gap-3">
            <Button
              onClick={runAnalysis}
              disabled={!canRun || isLoading}
              variant="primary"
              isLoading={isLoading}
              leftIcon={<Play className="w-4 h-4" />}
            >
              {isLoading ? 'Running...' : 'Run Analysis'}
            </Button>

            <div className="group relative">
              <Info className="w-5 h-5 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark cursor-help transition-colors" />
              <div className="absolute left-0 top-6 w-96 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-4 text-body-sm opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-10">
                <h4 className="font-semibold text-text-primary dark:text-text-primary-dark mb-2 font-inter">
                  {modelVersion === 'v2' ? 'ARIMA Enhanced Model' : 'Legacy STL Model'}
                </h4>
                {modelVersion === 'v2' ? (
                  <>
                    <p className="text-text-secondary dark:text-text-secondary-dark mb-2 font-inter">
                      Advanced forecasting using ARIMA models with component-based reconstruction:
                    </p>
                    <ul className="text-text-secondary dark:text-text-secondary-dark space-y-1 text-xs font-inter">
                      <li>• <strong>STL Decomposition:</strong> Separates seasonal patterns, trends, and irregular variations</li>
                      <li>• <strong>ARIMA for RPS:</strong> Uses ARIMA modeling specifically for revenue-per-click forecasting</li>
                      <li>• <strong>Component Reconstruction:</strong> Revenue rebuilt from impressions × CTR × RPS</li>
                      <li>• <strong>Holiday Adjustments:</strong> Thanksgiving and Black Friday coefficients applied</li>
                      <li>• <strong>Moving Range Control:</strong> Statistical boundaries using moving range methods</li>
                    </ul>
                  </>
                ) : (
                  <>
                    <p className="text-text-secondary dark:text-text-secondary-dark mb-2 font-inter">
                      Traditional forecasting using STL decomposition for all metrics:
                    </p>
                    <ul className="text-text-secondary dark:text-text-secondary-dark space-y-1 text-xs font-inter">
                      <li>• <strong>STL Decomposition:</strong> Applied to all metrics (revenue, impressions, clicks, cost)</li>
                      <li>• <strong>Direct Metric Forecasting:</strong> Each metric forecasted independently using STL+ETS</li>
                      <li>• <strong>Outlier Detection:</strong> Statistical outliers beyond 2 standard deviations adjusted</li>
                      <li>• <strong>Holiday Adjustments:</strong> Special coefficients for Thanksgiving and Black Friday weeks</li>
                      <li>• <strong>Control Limits:</strong> Statistical boundaries calculated using moving range methods</li>
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Results Section - Progress Bar and Chart */}
      {forecastData.length > 0 && !isLoading && hasRunAnalysis && (
        <div className="flex space-x-2">
          <button
            onClick={() => setForecastMode('qtd')}
            className={`px-4 py-1.5 text-body-sm rounded-md shadow-sm transition-colors font-inter ${
              forecastMode === 'qtd'
                ? 'bg-brand-primary text-white'
                : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
          >
            Quarter-to-Date Forecast
          </button>
          <button
            onClick={() => setForecastMode('full')}
            className={`px-4 py-1.5 text-body-sm rounded-md shadow-sm transition-colors font-inter ${
              forecastMode === 'full'
                ? 'bg-brand-primary text-white'
                : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
          >
            Full Quarter Forecast
          </button>
        </div>
      )}

      <div className="mb-6">
        {isLoading ? (
          <div className="h-[70px] bg-container-grey dark:bg-ui-sidebar-dark animate-pulse rounded-lg border border-border dark:border-border-dark"></div>
        ) : hasRunAnalysis && forecastData.length > 0 ? (
          <ProgressBar {...progressBarDisplayData} />
        ) : (
          <div className="bg-ui-background dark:bg-ui-background-dark p-4 rounded-lg shadow-sm border border-border dark:border-border-dark flex items-center justify-center min-h-[70px]">
            <span className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-sm">
              {canRun ? "Click 'Run Analysis' to view progress." : "Select a client and website to get started."}
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
            <strong className="font-semibold">Error: </strong>
            {error}
          </p>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center items-center h-96">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary dark:border-brand-primary-dark"></div>
        </div>
      ) : !error && hasRunAnalysis && forecastData.length > 0 ? (
        <div className="flex flex-col space-y-md-2">
          <SemForecastChart data={forecastData} />
        </div>
      ) : !error && !isLoading ? (
        <div className="text-center py-10 h-96 flex items-center justify-center bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark">
          <p className="text-text-subtitle dark:text-text-subtitle-dark font-inter text-body-md">
            {canRun ? "Click 'Run Analysis' to view the forecast." : "Please select a client and website to get started."}
          </p>
        </div>
      ) : null}
    </div>
  );
};

const SemForecast: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <SemForecastProvider>
        <SemForecastContent />
      </SemForecastProvider>
    </BaseFiltersProvider>
  );
};

export default SemForecast;