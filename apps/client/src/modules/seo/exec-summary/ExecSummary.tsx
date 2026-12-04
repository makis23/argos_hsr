// apps/client/src/modules/seo/exec-summary/ExecSummary.tsx
import React, { useState, useEffect, useRef } from 'react';
import ProgressBar from './components/ProgressBar';
import RevenueChart from './components/RevenueChart';
import { ForecastDataProvider, useForecastData } from './contexts/ExecSummaryContext';
import { ProcessedRevenueDataPoint, ProgressBarProps, ViolationType } from '@argos/types';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import { Info, Play } from 'lucide-react';
import ForecastDateRangeSelector from '../../shared/ForecastDateRangeSelector';
import { Button } from '@/components/ui';

interface InternalProgressData {
    qtdCurrentValue: number;
    qtdTargetValue: number;
    fullQuarterTargetValue: number;
    fullForecastedValue: number;
    forecastStatus: 'on-forecast' | 'above-forecast' | 'below-forecast';
    statusText: string;
}

const ExecSummaryContent: React.FC = () => {
    const { state: baseState } = useBaseFilters();
    const { state: forecastState, fetchForecastData } = useForecastData();

    const chartData = forecastState.chartData;
    const isLoading = forecastState.isLoading;

    const [forecastMode, setForecastMode] = useState<'qtd' | 'full'>('qtd');
    const [internalProgressData, setInternalProgressData] = useState<InternalProgressData | null>(null);
    const [progressBarDisplayData, setProgressBarDisplayData] = useState<ProgressBarProps>({
        currentValue: 0,
        qtdTargetValue: 0,
        fullQuarterTargetValue: 0,
        statusText: "Select Website"
    });

    const [historicalRange, setHistoricalRange] = useState<string>('2years');
    const [forecastRange, setForecastRange] = useState<string>('next_quarter');
    const [modelVersion, setModelVersion] = useState<string>('v1');

    const userInteracted = useRef(false);
    const [hasRunAnalysis, setHasRunAnalysis] = useState(false);

    useEffect(() => {
        if (baseState.clientId || baseState.websiteId) {
            userInteracted.current = true;
        }
    }, [baseState.clientId, baseState.websiteId]);

    const runAnalysis = () => {
      if (!baseState.websiteId || baseState.websiteId === 'ALL') {
          return;
        }
        setHasRunAnalysis(true);
        fetchForecastData(baseState.websiteId, {
            historicalRange,
            forecastRange
        }, modelVersion);
    };

    useEffect(() => {
        if (forecastState.data?.site_id && !isLoading && chartData.length > 0 && hasRunAnalysis) {
            console.log("Calculating progress bar data from chart data");
            const progressData = calculateProgressBarData(chartData);
            setInternalProgressData(progressData);
        } else if (!isLoading) {
            setInternalProgressData(null);
            setProgressBarDisplayData({ currentValue: 0, qtdTargetValue: 0, fullQuarterTargetValue: 0, statusText: "Select Website" });
            setForecastMode('qtd');
        }
    }, [forecastState.data?.site_id, isLoading, chartData, hasRunAnalysis]);

    const calculateProgressBarData = (data: ProcessedRevenueDataPoint[]): InternalProgressData => {
        const currentDate = new Date();
        const currentQuarter = Math.floor(currentDate.getMonth() / 3);
        const currentYear = currentDate.getFullYear();
        
        const today = new Date();
        const latestWeekStart = new Date(today);
        latestWeekStart.setDate(today.getDate() - today.getDay() + 1 - 7);
        
        const midWeekDate = new Date(latestWeekStart);
        midWeekDate.setDate(midWeekDate.getDate() + 3);
        
        const qStartTemp = new Date(currentYear, currentQuarter * 3, 1);
        
        const quarterStartDate = new Date(qStartTemp);
        const dayOfWeek = quarterStartDate.getDay();
        const daysToSubtract = (dayOfWeek === 0) ? 6 : (dayOfWeek - 1);
        quarterStartDate.setDate(quarterStartDate.getDate() - daysToSubtract);
        
        const sortedData = [...data].sort((a, b) => {
          return new Date(a.date).getTime() - new Date(b.date).getTime();
        });
        
        const observedData = sortedData.filter(d => !d.isForecastPeriod && d.revenue !== null);
        const lastObservedRevenue = observedData.length > 0 ? 
          observedData[observedData.length - 1]?.revenue || 0 : 0;
        
        const forecastData = sortedData.filter(d => d.isForecastPeriod);
        
        const quarterObservedData = observedData.filter(d => {
          const dataDate = new Date(d.date);
          return dataDate >= quarterStartDate;
        });
        
        const quarterToDateTotal = quarterObservedData.reduce((sum, item) => 
          sum + (item.revenue || 0), 0);
        
        const lastObservedDate = quarterObservedData.length > 0 && quarterObservedData[quarterObservedData.length - 1]?.date
          ? new Date(quarterObservedData[quarterObservedData.length - 1]!.date)
          : currentDate;
          
        const quarterForecastData = sortedData.filter(d => {
          if (!d.date) return false;
          const dataDate = new Date(d.date);
          return dataDate >= quarterStartDate && dataDate <= lastObservedDate;
        });
        
        const quarterToDateForecast = quarterForecastData.reduce((sum, item) => 
          sum + (item.forecast || 0), 0);
        
        const qEnd = new Date(qStartTemp);
        qEnd.setMonth(qEnd.getMonth() + 3);
        qEnd.setDate(qEnd.getDate() - 1);
        
        const fullQuarterForecastData = sortedData.filter(d => {
          if (!d.date) return false;
          const dataDate = new Date(d.date);
          return dataDate >= quarterStartDate && dataDate < qEnd;
        });
        
        const fullQuarterForecast = fullQuarterForecastData.reduce((sum, d) => 
          sum + (d.forecast || 0), 0);
        
        const lastForecast = forecastData.length > 0 ?
          forecastData[forecastData.length - 1]?.forecast || 0 : 0;
        
        let forecastStatus: 'on-forecast' | 'above-forecast' | 'below-forecast' = 'on-forecast';
        let statusText = "On Forecast";
      
        const historicalResiduals = observedData
          .filter(d => {
            if (!d.date) return false;
            return new Date(d.date) < quarterStartDate;
          })
          .map(d => (d.revenue || 0) - (d.forecast || 0));
        
        if (historicalResiduals.length > 0) {
          const movingRanges: number[] = [];
          for (let i = 1; i < historicalResiduals.length; i++) {
            movingRanges.push(Math.abs(historicalResiduals[i]! - historicalResiduals[i-1]!));
          }
          
          const mrBar = movingRanges.length > 0 ? movingRanges.reduce((sum, mr) => sum + mr, 0) / movingRanges.length : 0;
          
          const d2 = 1.128;
          const sigmaQcc = mrBar > 0 ? mrBar / d2 : 0;
          
          const qtdResiduals = quarterObservedData.map(d => (d.revenue || 0) - (d.forecast || 0));
          
          if (qtdResiduals.length > 0 && sigmaQcc > 0) {
            const meanQtdResidual = qtdResiduals.reduce((sum, r) => sum + r, 0) / qtdResiduals.length;
            const testStatistic = meanQtdResidual / (sigmaQcc / Math.sqrt(qtdResiduals.length));
            
            if (testStatistic >= 3) {
              forecastStatus = 'above-forecast';
              statusText = "Above Forecast";
            } else if (testStatistic <= -3) {
              forecastStatus = 'below-forecast';
              statusText = "Below Forecast";
            }
          }
        }
        
        return {
          qtdCurrentValue: Math.max(0, Math.floor(quarterToDateTotal)),
          qtdTargetValue: Math.max(0, Math.floor(quarterToDateForecast)),
          fullQuarterTargetValue: Math.max(0, Math.floor(fullQuarterForecast)),
          fullForecastedValue: Math.max(0, Math.floor(fullQuarterForecast)), 
          forecastStatus,
          statusText
        };
    };

    useEffect(() => {
        if (!internalProgressData) {
          if (!forecastState.data?.site_id || !hasRunAnalysis) {
            setProgressBarDisplayData({
              currentValue: 0, 
              qtdTargetValue: 0, 
              fullQuarterTargetValue: 0, 
              maxValue: 100,
              statusText: "Select Website",
              status: "on-forecast"
            });
          }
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
    }, [forecastMode, internalProgressData, forecastState.data?.site_id, hasRunAnalysis]);

    const canRun = baseState.clientId && baseState.websiteId && baseState.websiteId !== 'ALL';

    return (
        <div className="space-y-md-2">
            <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
                <div className="flex items-center justify-between mb-md-2">
                    <div>
                        <h1 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
                            Executive Summary
                        </h1>
                        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-1 font-inter">
                            View a summary of key performance indicators and revenue forecasts.
                        </p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-md-2 mb-md-2">
                    <ClientSelector />
                    <WebsiteSelector disableAllOption={true} />
                </div>
                
                <div className="border-t border-divider dark:border-divider-dark pt-md-2">
                    <h4 className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
                        Forecast Configuration
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-md">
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
                
                <div className="border-t border-divider dark:border-divider-dark pt-md-2 mt-md-2">
                    <div className="flex items-center gap-md">
                        <Button
                            onClick={runAnalysis}
                            disabled={!canRun || isLoading}
                            isLoading={isLoading}
                            leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
                        >
                            {isLoading ? 'Running...' : 'Run Analysis'}
                        </Button>
                        
                        <div className="group relative">
                            <Info className="w-5 h-5 text-icon-inactive dark:text-icon-inactive-dark hover:text-icon-primary dark:hover:text-icon-primary-dark cursor-help" strokeWidth={1.3} />
                            <div className="absolute left-6 top-0 w-96 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg p-md text-body-sm opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-10">
                                <h4 className="font-medium text-text-primary dark:text-text-primary-dark mb-xs font-inter">
                                    {modelVersion === 'v2' ? 'ARIMA Enhanced Model' : 'Legacy STL Model'}
                                </h4>
                                {modelVersion === 'v2' ? (
                                    <>
                                        <p className="text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                                            Advanced forecasting using ARIMA models with component-based reconstruction:
                                        </p>
                                        <ul className="text-text-subtitle dark:text-text-subtitle-dark space-y-1 text-body-xs font-inter">
                                            <li>• <strong>STL Decomposition:</strong> Separates seasonal patterns, trends, and irregular variations</li>
                                            <li>• <strong>ARIMA for RPS:</strong> Uses ARIMA modeling specifically for revenue-per-click forecasting</li>
                                            <li>• <strong>Component Reconstruction:</strong> Revenue rebuilt from impressions × CTR × RPS</li>
                                            <li>• <strong>Holiday Adjustments:</strong> Thanksgiving and Black Friday coefficients applied</li>
                                            <li>• <strong>Outlier Detection:</strong> Statistical outliers beyond 2 standard deviations adjusted</li>
                                        </ul>
                                    </>
                                ) : (
                                    <>
                                        <p className="text-text-subtitle dark:text-text-subtitle-dark mb-xs font-inter">
                                            Traditional forecasting using STL decomposition with statistical process control:
                                        </p>
                                        <ul className="text-text-subtitle dark:text-text-subtitle-dark space-y-1 text-body-xs font-inter">
                                            <li>• <strong>STL Decomposition:</strong> Separates seasonal patterns, trends, and irregular variations</li>
                                            <li>• <strong>Direct Revenue Forecasting:</strong> Forecasts revenue directly using STL+ETS</li>
                                            <li>• <strong>Outlier Detection:</strong> Identifies and adjusts statistical outliers beyond 2 standard deviations</li>
                                            <li>• <strong>Holiday Adjustments:</strong> Special treatment for Thanksgiving and Black Friday weeks</li>
                                            <li>• <strong>Control Charts:</strong> Uses Shewhart rules to identify statistical violations</li>
                                        </ul>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {chartData.length > 0 && !isLoading && hasRunAnalysis && (
                <div className="mb-md flex gap-xs">
                    <button
                        onClick={() => setForecastMode('qtd')}
                        className={`px-md py-xs text-body-sm rounded-lg transition-colors font-inter font-medium ${
                            forecastMode === 'qtd'
                                ? 'bg-brand-primary dark:bg-brand-primary-dark text-white'
                                : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-caption dark:text-text-subtitle-dark hover:bg-border dark:hover:bg-border-dark'
                        }`}
                    >
                        Quarter-to-Date Forecast
                    </button>
                    <button
                        onClick={() => setForecastMode('full')}
                        className={`px-md py-xs text-body-sm rounded-lg transition-colors font-inter font-medium ${
                            forecastMode === 'full'
                                ? 'bg-brand-primary dark:bg-brand-primary-dark text-white'
                                : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-caption dark:text-text-subtitle-dark hover:bg-border dark:hover:bg-border-dark'
                        }`}
                    >
                        Full Quarter Forecast
                    </button>
                </div>
            )}

            <div className="mb-md-2">
                {isLoading ? (
                    <div className="h-[70px] bg-container-grey dark:bg-ui-sidebar-dark animate-pulse rounded-lg"></div>
                ) : hasRunAnalysis && chartData.length > 0 ? (
                    <ProgressBar {...progressBarDisplayData} />
                ) : (
                    <div className="bg-ui-background dark:bg-ui-background-dark p-md rounded-lg shadow-sm border border-border dark:border-border-dark flex items-center justify-center min-h-[70px]">
                        <span className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                            {canRun ? "Click 'Run Analysis' to view progress." : "Select a client and website to get started."}
                        </span>
                    </div>
                )}
            </div>

            <div className="mb-md-2">
                {isLoading ? (
                    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md pt-md-2 h-[484px] border border-border dark:border-border-dark">
                        <h3 className="text-body-lg font-medium text-text-primary dark:text-text-primary-dark font-inter">Weekly Organic Revenue Control Chart and Forecast</h3>
                        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">First Touch Attributed Organic Search Revenue (Google Analytics)</p>
                        <div className="h-[400px] flex items-center justify-center">
                            <div className="flex flex-col items-center">
                                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-primary dark:border-brand-primary-dark mb-xs"></div>
                                <span className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">Loading chart data...</span>
                            </div>
                        </div>
                    </div>
                ) : hasRunAnalysis && chartData.length > 0 ? (
                    <RevenueChart data={chartData} isLoading={false} />
                ) : (
                    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md pt-md-2 h-[484px] border border-border dark:border-border-dark flex flex-col items-center justify-center">
                        <h3 className="text-body-lg font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">Weekly Organic Revenue</h3>
                        <p className="text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                            {forecastState.error ? 
                                `Error loading chart data: ${forecastState.error}` : 
                                canRun ? "Click 'Run Analysis' to view the revenue chart." : "Select a client and website to get started."}
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
};

const ExecSummary: React.FC = () => {
    return (
        <BaseFiltersProvider>
            <ForecastDataProvider>
                <ExecSummaryContent />
            </ForecastDataProvider>
        </BaseFiltersProvider>
    );
};

export default ExecSummary;