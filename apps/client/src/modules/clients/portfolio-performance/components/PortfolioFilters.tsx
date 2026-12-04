// apps/client/src/modules/clients/portfolio-performance/components/PortfolioFilters.tsx
import React from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Toggle } from '@/components/ui';
import { usePortfolioPerformance } from '../contexts/PortfolioPerformanceContext';
import { PortfolioViewLevel, PortfolioMetric, PortfolioCalculation, PortfolioDataSource, SourceMediumFilter } from '@argos/types';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import ComparisonSelector from '../../../shared/ComparisonSelector';

const viewLevelOptions = [
  { value: 'client', label: 'Client' },
  { value: 'website', label: 'Website' }
];

const getMetricOptions = (dataSource: PortfolioDataSource) => {
  if (dataSource === 'googleAds') {
    return [
      { value: 'impressions', label: 'Impressions' },
      { value: 'clicks', label: 'Clicks' },
      { value: 'conversions', label: 'Conversions' },
      { value: 'convValue', label: 'Conv. Value' }
    ];
  } else {
    return [
      { value: 'sessions', label: 'Sessions' },
      { value: 'engagedSessions', label: 'Engaged Sessions' },
      { value: 'transactions', label: 'Transactions' },
      { value: 'revenue', label: 'Revenue' },
    ];
  }
};

const calculationOptions = [
  { value: 'percentChange', label: 'Percent Change' },
  { value: 'totalDifference', label: 'Total Difference' }
];

const dataSourceOptions = [
  { value: 'googleAnalytics', label: 'Google Analytics' },
  { value: 'googleAds', label: 'Google Ads' }
];

const CONVERSION_METRICS: string[] = ['conversions', 'convValue'];

interface SelectProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  className?: string;
}

const Select: React.FC<SelectProps> = ({ label, value, options, onChange, className = '' }) => {
  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">{label}</label>
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                   focus:border-brand-primary dark:focus:border-brand-primary-dark bg-ui-background dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark pr-10 text-body-sm font-inter"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
          <ChevronDown className="h-5 w-5 text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
        </div>
      </div>
    </div>
  );
};

const PortfolioFilters: React.FC = () => {
  const { state, dispatch } = usePortfolioPerformance();
  const { filters, conversionLagEnabled } = state;

  const metricOptions = getMetricOptions(filters.dataSource);

  const handleViewLevelChange = (value: string) => {
    dispatch({ type: 'SET_VIEW_LEVEL', payload: value as PortfolioViewLevel });
  };

  const handleMetricChange = (value: string) => {
    dispatch({ type: 'SET_METRIC', payload: value as PortfolioMetric });
  };

  const handleCalculationChange = (value: string) => {
    dispatch({ type: 'SET_CALCULATION', payload: value as PortfolioCalculation });
  };

  const handleDataSourceChange = (value: string) => {
    const newDataSource = value as PortfolioDataSource;
    dispatch({ type: 'SET_DATA_SOURCE', payload: newDataSource });
    
    const newMetricOptions = getMetricOptions(newDataSource);
    if (newMetricOptions.length > 0) {
      dispatch({ type: 'SET_METRIC', payload: newMetricOptions[0]!.value as PortfolioMetric });
    }
  };

  const handleDateRangeChange = (dates: { startDate: string; endDate: string }) => {
    dispatch({ 
      type: 'SET_DATE_RANGE', 
      payload: dates
    });
  };

  const handleComparisonChange = (comparison: string) => {
    dispatch({ type: 'SET_COMPARISON', payload: comparison });
  };

  const handleSourceMediumTypeChange = (type: string) => {
    dispatch({
      type: 'SET_SOURCE_MEDIUM_FILTER',
      payload: { type: type as SourceMediumFilter['type'], value: filters.sourceMediumFilter?.value ?? '' }
    });
  };

  const handleSourceMediumValueChange = (value: string) => {
    dispatch({
      type: 'SET_SOURCE_MEDIUM_FILTER',
      payload: { type: filters.sourceMediumFilter?.type ?? 'contains', value }
    });
  };

  const handleClearSourceMediumFilter = () => {
    dispatch({ type: 'SET_SOURCE_MEDIUM_FILTER', payload: undefined });
  };

  const handleLagToggle = (enabled: boolean) => {
    dispatch({ type: 'SET_CONVERSION_LAG_ENABLED', payload: enabled });
  };

  return (
    <div className="mb-md-2">
      <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">Portfolio Filters</h3>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-md">
        <Select
          label="Portfolio View Level"
          value={filters.viewLevel}
          options={viewLevelOptions}
          onChange={handleViewLevelChange}
        />
        
        <Select
          label="Data Source"
          value={filters.dataSource}
          options={dataSourceOptions}
          onChange={handleDataSourceChange}
        />
        
        <Select
          label="Metric"
          value={filters.metric}
          options={metricOptions}
          onChange={handleMetricChange}
        />
        
        <Select
          label="Calculation"
          value={filters.calculation}
          options={calculationOptions}
          onChange={handleCalculationChange}
        />
        
        <DateRangeSelector 
          value={{ startDate: filters.startDate, endDate: filters.endDate }} 
          onChange={handleDateRangeChange}
        />
        
        <ComparisonSelector
          value={filters.comparison}
          onChange={handleComparisonChange}
        />
      </div>

      {filters.dataSource === 'googleAnalytics' && (
        <div className="mt-md">
          <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">
            Source / Medium Filter
          </label>
          <div className="flex items-center gap-sm mt-2">
            <div className="relative">
              <select
                value={filters.sourceMediumFilter?.type ?? 'contains'}
                onChange={(e) => handleSourceMediumTypeChange(e.target.value)}
                className="appearance-none px-md py-2 border border-border dark:border-border-dark rounded-md
                         shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                         focus:border-brand-primary dark:focus:border-brand-primary-dark bg-ui-background dark:bg-ui-sidebar-dark
                         text-text-primary dark:text-text-primary-dark pr-8 text-body-sm font-inter"
              >
                <option value="contains">Contains</option>
                <option value="doesNotContain">Does Not Contain</option>
              </select>
              <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
                <ChevronDown className="h-5 w-5 text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
              </div>
            </div>
            <input
              type="text"
              placeholder="e.g. google / cpc"
              value={filters.sourceMediumFilter?.value ?? ''}
              onChange={(e) => handleSourceMediumValueChange(e.target.value)}
              className="flex-1 px-md py-2 border border-border dark:border-border-dark rounded-md
                       shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                       focus:border-brand-primary dark:focus:border-brand-primary-dark bg-ui-background dark:bg-ui-sidebar-dark
                       text-text-primary dark:text-text-primary-dark text-body-sm font-inter"
            />
            {filters.sourceMediumFilter?.value && (
              <button
                onClick={handleClearSourceMediumFilter}
                className="p-1 text-text-caption dark:text-text-subtitle-dark hover:text-text-primary dark:hover:text-text-primary-dark"
                title="Clear filter"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="mt-md">
        {(() => {
          const isLagDisabledForSource = filters.dataSource !== 'googleAds';
          const isLagDisabledForMetric = !CONVERSION_METRICS.includes(filters.metric);
          const isLagDisabled = isLagDisabledForSource || isLagDisabledForMetric;
          const tooltipText = isLagDisabledForSource
            ? 'Conversion Lag Adjustment is only available for Google Ads'
            : isLagDisabledForMetric
            ? 'Conversion Lag Adjustment is only available for conversion metrics'
            : 'Adjusts current-period values upward to account for conversions not yet reported by Google Ads. Each client or website gets its own lag factor, derived from the historical reporting patterns of its own Google Ads accounts, averaged across all days in the selected date range.';

          return (
            <div title={tooltipText} className="inline-block">
              <Toggle
                enabled={conversionLagEnabled}
                onChange={handleLagToggle}
                disabled={isLagDisabled}
                label="Enable Conversion Lag Adjustment"
              />
            </div>
          );
        })()}
      </div>
    </div>
  );
};

export default PortfolioFilters;