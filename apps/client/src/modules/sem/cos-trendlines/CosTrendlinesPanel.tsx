// apps/client/src/modules/sem/cos-trendlines/CosTrendlinesPanel.tsx
import React from 'react';
import { useCosTrendlines } from './contexts/CosTrendlinesContext';
import CosTrendlineChart from './components/CosTrendlineChart';
import PlatformSelector from '../../shared/PlatformSelector';
import AdFormatSelector from './components/AdFormatSelector';
import RollingAverageSelector from './components/RollingAverageSelector';
import { Play } from 'lucide-react';
import { Button } from '@/components/ui';

interface CosTrendlinesPanelProps {
  className?: string;
  onRunAnalysis: () => void;
  canRun: boolean;
  hasRunAnalysis: boolean;
}

const CosTrendlinesPanel: React.FC<CosTrendlinesPanelProps> = ({
  className = '',
  onRunAnalysis,
  canRun,
  hasRunAnalysis,
}) => {
  const { state, dispatch } = useCosTrendlines();
  const { platform, adFormats, rollingAverage, isLoading, error, labelData } = state;

  const defaultChartData = {
    currentPeriod: [],
    comparisonPeriod: [],
    dateMapping: {},
    targets: []
  };

  const handlePlatformChange = (newPlatform: 'google' | 'microsoft' | 'both') => {
    dispatch({ type: 'SET_PLATFORM', payload: newPlatform });
  };

  const handleAdFormatsChange = (newAdFormats: string[]) => {
    dispatch({ type: 'SET_AD_FORMATS', payload: newAdFormats });
  };

  const handleRollingAverageChange = (newRollingAverage: number | null) => {
    dispatch({ type: 'SET_ROLLING_AVERAGE', payload: newRollingAverage });
  };

  // Get chart data for a specific label
  const getLabelData = (label: string) => {
    return labelData?.[label] ?? defaultChartData;
  };

  // Get all available labels from the data
  const availableLabels = labelData ? Object.keys(labelData).sort() : [];
  const hasLabelData = labelData && Object.keys(labelData).length > 0;

  return (
    <div className={`${className} space-y-md-2`}>
      {/* --- Filter Selectors --- */}
      <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-md-2 border border-border dark:border-border-dark">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-md-2 mb-md-2">
          <PlatformSelector
            value={platform}
            onChange={handlePlatformChange}
          />
          <AdFormatSelector
            value={adFormats}
            onChange={handleAdFormatsChange}
            platform={platform}
          />
          <RollingAverageSelector
            value={rollingAverage}
            onChange={handleRollingAverageChange}
          />
        </div>

        {/* --- Run Analysis Button --- */}
        <div className="flex items-center justify-start pt-md border-t border-border dark:border-border-dark">
          <Button
            onClick={onRunAnalysis}
            disabled={!canRun || isLoading}
            variant="primary"
            isLoading={isLoading}
            leftIcon={<Play className="w-4 h-4" strokeWidth={1.3} />}
          >
             {isLoading ? 'Running...' : 'Run Analysis'}
          </Button>
        </div>
      </div>

      {/* --- Error Message --- */}
      {error && (
        <div className="bg-container-error-muted dark:bg-container-error-muted-dark border-l-4 border-brand-error dark:border-brand-error-dark p-md rounded">
          <p className="text-body-sm text-brand-error dark:text-brand-error-dark font-inter">{error}</p>
        </div>
      )}

      {/* --- Empty State: Select Client/Website --- */}
      {!canRun && !isLoading && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 mt-6 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to find trends</p>
            <p className="text-body-sm">Select a client and website to get started.</p>
          </div>
        </div>
      )}

      {/* --- Empty State: Ready to Run --- */}
      {canRun && !isLoading && !hasRunAnalysis && !error && (
        <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm p-12 mt-6 border border-border dark:border-border-dark">
          <div className="text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <p className="text-body-md mb-2">Ready to analyze</p>
            <p className="text-body-sm">Adjust your filters and click "Run Analysis" to view COS trendlines.</p>
          </div>
        </div>
      )}

      {/* --- Empty State: No Labels Found --- */}
      {!isLoading && hasRunAnalysis && availableLabels.length === 0 && !error && (
        <div className="bg-container-warning-muted dark:bg-container-warning-muted-dark border-l-4 border-brand-warning dark:border-brand-warning-dark p-md rounded mt-6">
          <p className="text-body-sm text-brand-warning-text dark:text-brand-warning-text-dark font-inter">
            No campaigns found with "reporting_" labels for the selected filters. Please ensure your campaigns are properly labeled or adjust the filters.
          </p>
        </div>
      )}

      {/* --- Charts Grid --- */}

      {(isLoading || hasLabelData) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-md-2">
          {availableLabels.map((label, index) => (
             <CosTrendlineChart
                key={label}
                label={label}
                data={getLabelData(label)}
                chartIndex={index}
                isLoading={isLoading}
              />
          ))}
        </div>
      )}
    </div>
  );
};

export default CosTrendlinesPanel;