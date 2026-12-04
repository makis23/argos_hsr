// apps/client/src/shared/ForecastDateRangeSelector.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';

interface ForecastDateRangeSelectorProps {
  historicalRange: string;
  onHistoricalRangeChange: (range: string) => void;
  forecastRange: string;
  onForecastRangeChange: (range: string) => void;
  modelVersion?: string;
  onModelVersionChange?: (version: string) => void;
  disabled?: boolean;
}

const ForecastDateRangeSelector: React.FC<ForecastDateRangeSelectorProps> = ({
  historicalRange,
  onHistoricalRangeChange,
  forecastRange,
  onForecastRangeChange,
  modelVersion,
  onModelVersionChange,
  disabled = false
}) => {
  const historicalOptions = [
    { value: '6months', label: '6 Months' },
    { value: '1year', label: '1 Year' },
   // { value: '18months', label: '18 Months' },
    { value: '2years', label: '2 Years' },
    { value: '3years', label: '3 Years' },
    { value: 'all', label: 'All Available' }
  ];

  const forecastOptions = [
    { value: 'quarter', label: 'Current Quarter' },
    { value: 'next_quarter', label: 'Next Quarter' },
    { value: '6months', label: '6 Months' },
    { value: 'year', label: 'Next Year' }
  ];

  const modelOptions = [
    { value: 'v1', label: 'Legacy STL' },
    { value: 'v2', label: 'ARIMA Enhanced' }
  ];

  const gridCols = modelVersion !== undefined ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 md:grid-cols-2';

  // Shared classes to ensure exact consistency with Client/Website selectors
  const labelClasses = "text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter mb-2 block";
  const selectClasses = `
    appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
    shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
    focus:border-brand-primary dark:focus:border-brand-primary-dark 
    bg-ui-background dark:bg-ui-background-dark 
    text-text-primary dark:text-text-primary-dark 
    pr-10 font-inter text-body-sm
    disabled:bg-container-grey disabled:text-text-inactive dark:disabled:bg-ui-sidebar-dark dark:disabled:text-text-inactive-dark
  `;
  const iconClasses = "h-4 w-4 text-icon-inactive dark:text-icon-inactive";

  return (
    <div className={`grid ${gridCols} gap-4`}>
      {/* Historical Range Selector */}
      <div>
        <label className={labelClasses}>
          Historical Data Range
        </label>
        <div className="relative">
          <select
            value={historicalRange}
            onChange={(e) => onHistoricalRangeChange(e.target.value)}
            disabled={disabled}
            className={selectClasses}
          >
            {historicalOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
            <ChevronDown className={iconClasses} strokeWidth={1.3} />
          </div>
        </div>
      </div>

      {/* Forecast Range Selector */}
      <div>
        <label className={labelClasses}>
          Forecast Range
        </label>
        <div className="relative">
          <select
            value={forecastRange}
            onChange={(e) => onForecastRangeChange(e.target.value)}
            disabled={disabled}
            className={selectClasses}
          >
            {forecastOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
            <ChevronDown className={iconClasses} strokeWidth={1.3} />
          </div>
        </div>
      </div>

      {/* Model Version Selector - Only render if props are provided */}
      {modelVersion !== undefined && onModelVersionChange && (
        <div>
          <label className={labelClasses}>
            Forecast Model
          </label>
          <div className="relative">
            <select
              value={modelVersion}
              onChange={(e) => onModelVersionChange(e.target.value)}
              disabled={disabled}
              className={selectClasses}
            >
              {modelOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
              <ChevronDown className={iconClasses} strokeWidth={1.3} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ForecastDateRangeSelector;