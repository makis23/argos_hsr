// apps/client/src/modules/sem/metrics-vitals/MetricsVitalsPanel.tsx
import React, { useState, useEffect } from 'react';

import AdFormatSelector from './components/AdFormatSelector';
import RollingAverageSelector from './components/RollingAverageSelector';
import MetricsChart from './components/MetricsChart';
import PlatformSelector from '../../shared/PlatformSelector';
import { useMetricsVitals } from './contexts/MetricsVitalsContext';
import { Play, Info } from 'lucide-react';
import { Button, Toggle } from '@/components/ui';
import LabelSelector from './components/LabelSelector';
import { ViewMode } from '@argos/types';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';


interface MetricsVitalsPanelProps {
  className?: string;
  onRunAnalysis: () => void;
  canRun: boolean;
  isLoadingLabels?: boolean;
}

const VIEW_MODE_OPTIONS: { value: ViewMode; label: string }[] = [
  { value: 'aggregate', label: 'Aggregate' },
  { value: 'brand-nonbrand', label: 'Brand / Non-Brand' },
  { value: 'per-label', label: 'Per Label' },
];

const MetricsVitalsPanel: React.FC<MetricsVitalsPanelProps> = ({
  className = '',
  onRunAnalysis,
  canRun,
  isLoadingLabels = false
}) => {
  const { state, dispatch } = useMetricsVitals();
  const { metrics, labels, adFormats, rollingAverage, chartData, multiSeriesData, isLoading, error, platform, viewMode, useLag } = state;

  const [showLagTooltip, setShowLagTooltip] = useState(false);

  const defaultMetrics: string[] = ['clicks', 'cost', 'convRate', 'cpc'];

  const [chartMetrics, setChartMetrics] = useState<string[]>(metrics || defaultMetrics);

  useEffect(() => {
    if (metrics && metrics.length > 0) {
      setChartMetrics(metrics);
    }
  }, [metrics]);

  const safeChartMetrics: [string, string, string, string] = [
    (chartMetrics[0] !== undefined ? chartMetrics[0] : defaultMetrics[0]) as string,
    (chartMetrics[1] !== undefined ? chartMetrics[1] : defaultMetrics[1]) as string,
    (chartMetrics[2] !== undefined ? chartMetrics[2] : defaultMetrics[2]) as string,
    (chartMetrics[3] !== undefined ? chartMetrics[3] : defaultMetrics[3]) as string
  ];

  const [chartLoadingStates, setChartLoadingStates] = useState<boolean[]>([false, false, false, false]);

  const [zeroBaseline, setZeroBaseline] = useState<boolean>(false);

  const handleMetricChange = (index: number, metricId: string) => {
    const newMetrics = [...chartMetrics];
    newMetrics[index] = metricId;
    setChartMetrics(newMetrics);

    const newLoadingStates = [...chartLoadingStates];
    newLoadingStates[index] = true;
    setChartLoadingStates(newLoadingStates);

    setTimeout(() => {
      const clearedLoadingStates = [...chartLoadingStates];
      clearedLoadingStates[index] = false;
      setChartLoadingStates(clearedLoadingStates);
    }, 300);
  };

  const handlePlatformChange = (newPlatform: 'google' | 'microsoft' | 'both') => {
    dispatch({ type: 'SET_PLATFORM', payload: newPlatform });
  };

  const perLabelLimitExceeded = viewMode === 'per-label' && labels.length > 3;

  const hasResults = isLoading || chartData || multiSeriesData;

  return (
    <div className={`space-y-md-2 ${className}`}>
      {/* Filters Section */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-md-2 mb-md-2">
          <PlatformSelector
            value={platform}
            onChange={handlePlatformChange}
          />

          <LabelSelector
            value={labels}
            onChange={(newLabels) => dispatch({ type: 'SET_LABELS', payload: newLabels })}
            platform={platform}
            availableLabels={state.availableLabels}
          />

          <AdFormatSelector
            value={adFormats}
            onChange={(newFormats) => dispatch({ type: 'SET_AD_FORMATS', payload: newFormats })}
            platform={platform}
          />

          <RollingAverageSelector
            value={rollingAverage}
            onChange={(newAverage) => dispatch({ type: 'SET_ROLLING_AVERAGE', payload: newAverage })}
          />
        </div>

        {/* View Mode Toggle */}
        <div className="flex items-center gap-2 pb-md mb-md border-b border-border dark:border-border-dark">
          <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter mr-1">
            View as:
          </span>
          {VIEW_MODE_OPTIONS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => {
                dispatch({ type: 'SET_VIEW_MODE', payload: value });
                if (value === 'brand-nonbrand') {
                  const allLabels =
                    platform === 'google' ? state.availableLabels.google :
                    platform === 'microsoft' ? state.availableLabels.microsoft :
                    state.availableLabels.both;
                  dispatch({ type: 'SET_LABELS', payload: allLabels });
                }
              }}
              className={`px-md py-1.5 rounded-lg text-body-sm font-medium font-inter transition-colors ${
                viewMode === value
                  ? 'bg-brand-primary dark:bg-brand-primary-dark text-white border border-brand-primary dark:border-brand-primary-dark'
                  : 'bg-ui-background dark:bg-ui-sidebar-dark border border-border dark:border-border-dark text-text-subtitle dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-container-grey-dark'
              }`}
            >
              {label}
            </button>
          ))}

          <label className="flex items-center gap-2 ml-auto cursor-pointer select-none">
            <input
              type="checkbox"
              checked={zeroBaseline}
              onChange={(e) => setZeroBaseline(e.target.checked)}
              className="h-4 w-4 rounded border-border dark:border-border-dark text-brand-primary dark:text-brand-primary-dark focus:ring-brand-primary dark:focus:ring-brand-primary-dark accent-brand-primary dark:accent-brand-primary-dark cursor-pointer"
            />
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Start Y-axis at 0
            </span>
          </label>
        </div>

        {/* Run Analysis Button */}
        <div className="flex items-center gap-md-2">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className={isLoadingLabels ? 'cursor-not-allowed' : undefined}>
                  <Button
                    onClick={onRunAnalysis}
                    disabled={!canRun || isLoading || isLoadingLabels || perLabelLimitExceeded}
                    variant="primary"
                    isLoading={isLoading}
                    leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
                    style={isLoadingLabels ? { pointerEvents: 'none' } : undefined}
                  >
                    {isLoading ? 'Running...' : 'Run Analysis'}
                  </Button>
                </span>
              </TooltipTrigger>
              {isLoadingLabels && (
                <TooltipContent>
                  Labels still loading
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
          {perLabelLimitExceeded && (
            <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">
              Per Label view supports up to 3 labels — deselect some to continue.
            </p>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <Toggle
              enabled={useLag}
              onChange={(enabled) => dispatch({ type: 'SET_USE_LAG', payload: enabled })}
              label="Enable Conversion Lag Adjustment"
            />
            <div className="relative">
              <button
                onMouseEnter={() => setShowLagTooltip(true)}
                onMouseLeave={() => setShowLagTooltip(false)}
                className="text-text-caption dark:text-text-subtitle-dark hover:text-text-subtitle dark:hover:text-text-primary-dark transition-colors"
              >
                <Info className="w-4 h-4" strokeWidth={1.3} />
              </button>

              {showLagTooltip && (
                <div className="absolute bottom-full right-0 mb-2 w-80 p-3 bg-container-grey-dark text-white text-body-xs rounded-lg shadow-lg z-10 font-inter">
                  <div className="space-y-2">
                    <p className="font-medium">Conversion Lag Adjustment</p>
                    <p>
                      Adjusts conversion and revenue data using historical conversion delay patterns from the last year of data. The system uses ConversionLagBucket that is an Enum representing the number of days between impression and conversion.
                    </p>
                    <p>
                      It works by applying different lag multipliers to each day's data based on how many days have passed since that day occurred
                    </p>
                    <p>
                      For each day's lag (0-12+ days), a multiplication factor is calculated based on the cumulative percentage of conversions reported by that point. For example, if only 60% of conversions are typically reported after 3 days, the system multiplies recent data by 1.67 (1/0.6) to estimate the final total.
                    </p>
                    <p>
                      Affects conversions, conv. value, conv. rate, AOV, VPC, CPA, COS and ROAS. Impressions, clicks, cost, CTR, CPC and CPM are unchanged.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Error Message */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {/* Empty State */}
      {!canRun && !isLoading && !chartData && !multiSeriesData && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to analyze metrics</p>
            <p className="text-body-sm">Select a client and website, then click "Run Analysis" to get started.</p>
          </div>
        </div>
      )}

      {/* Charts Grid */}
      {hasResults && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-md-2">
          {safeChartMetrics.map((metricId, index) => (
            <div key={index} className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
              {useLag && (
                <span className="inline-block px-2 py-0.5 rounded text-body-xs font-inter bg-container-grey dark:bg-container-grey-dark text-text-subtitle dark:text-text-subtitle-dark">
                  Lag Adjusted
                </span>
              )}
              <div className="mt-md">
                <MetricsChart
                  metricId={metricId}
                  data={chartData || { currentPeriod: [], comparisonPeriod: [], dateMapping: {} }}
                  multiSeriesData={multiSeriesData || undefined}
                  onMetricChange={(newMetricId) => handleMetricChange(index, newMetricId)}
                  chartIndex={index}
                  isGlobalLoading={isLoading}
                  zeroBaseline={zeroBaseline}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default MetricsVitalsPanel;
