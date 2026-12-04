// apps/client/src/modules/clients/portfolio-performance-over-time/components/OverTimeFilters.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { Toggle } from '@/components/ui';
import {
  PortfolioOverTimeClientStatus,
  PortfolioOverTimeMetric,
  PortfolioOverTimeRangePreset,
  PortfolioOverTimeViewLevel,
} from '@argos/types';
import DateRangeSelector from '../../../shared/DateRangeSelector';
import {
  CONVERSION_METRICS,
  usePortfolioOverTime,
} from '../contexts/PortfolioOverTimeContext';

const viewLevelOptions = [
  { value: 'client', label: 'Client' },
  { value: 'website', label: 'Website' },
];

const metricOptions = [
  { value: 'impressions', label: 'Impressions' },
  { value: 'clicks', label: 'Clicks' },
  { value: 'conversions', label: 'Conversions' },
  { value: 'convValue', label: 'Conv. Value' },
];

const clientStatusOptions = [
  { value: 'active', label: 'Active only' },
  { value: 'inactive', label: 'Inactive only' },
  { value: 'all', label: 'All' },
];

const rangePresetOptions = [
  { value: 'ytd', label: 'Year to Date' },
  { value: 'last52Weeks', label: 'Last 52 Weeks' },
  { value: 'last13Weeks', label: 'Last 13 Weeks' },
  { value: 'custom', label: 'Custom Range' },
];

interface SelectProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

const Select: React.FC<SelectProps> = ({ label, value, options, onChange }) => (
  <div className="flex flex-col space-y-2">
    <label className="text-body-sm font-medium text-text-subtitle dark:text-text-subtitle-dark font-inter">
      {label}
    </label>
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md
                 shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                 focus:border-brand-primary dark:focus:border-brand-primary-dark bg-ui-background dark:bg-ui-sidebar-dark
                 text-text-primary dark:text-text-primary-dark pr-10 text-body-sm font-inter"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
        <ChevronDown
          className="h-5 w-5 text-text-caption dark:text-text-subtitle-dark"
          strokeWidth={1.3}
        />
      </div>
    </div>
  </div>
);

const OverTimeFilters: React.FC = () => {
  const { state, dispatch } = usePortfolioOverTime();
  const { filters, rangePreset, conversionLagEnabled } = state;

  const isLagDisabled = !CONVERSION_METRICS.includes(filters.metric);
  const lagTooltip = isLagDisabled
    ? 'Conversion Lag Adjustment is only available for conversion metrics'
    : 'Adjusts current-year values upward to account for conversions Google Ads has not yet reported. The factor is computed per week, so only recent weeks are materially affected.';

  return (
    <div className="mb-md-2">
      <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-md font-inter">
        Report Filters
      </h3>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-md">
        <Select
          label="View Level"
          value={filters.viewLevel}
          options={viewLevelOptions}
          onChange={(v) =>
            dispatch({
              type: 'SET_VIEW_LEVEL',
              payload: v as PortfolioOverTimeViewLevel,
            })
          }
        />

        <Select
          label="Metric"
          value={filters.metric}
          options={metricOptions}
          onChange={(v) =>
            dispatch({ type: 'SET_METRIC', payload: v as PortfolioOverTimeMetric })
          }
        />

        <Select
          label="Client Status"
          value={filters.clientStatus}
          options={clientStatusOptions}
          onChange={(v) =>
            dispatch({
              type: 'SET_CLIENT_STATUS',
              payload: v as PortfolioOverTimeClientStatus,
            })
          }
        />

        <Select
          label="Date Range"
          value={rangePreset}
          options={rangePresetOptions}
          onChange={(v) =>
            dispatch({
              type: 'SET_RANGE_PRESET',
              payload: v as PortfolioOverTimeRangePreset,
            })
          }
        />

        {rangePreset === 'custom' && (
          <DateRangeSelector
            value={{ startDate: filters.startDate, endDate: filters.endDate }}
            onChange={(dates) => dispatch({ type: 'SET_DATE_RANGE', payload: dates })}
          />
        )}
      </div>

      <div className="mt-md flex flex-col gap-sm">
        <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
          Comparing <strong>{filters.startDate} – {filters.endDate}</strong> against the
          same weeks one year earlier.{' '}
          {filters.clientStatus === 'active'
            ? 'Active clients only.'
            : filters.clientStatus === 'inactive'
            ? 'Inactive clients only.'
            : 'All clients, active and inactive.'}{' '}
          Google Ads only.
        </p>

        <div title={lagTooltip} className="inline-block w-fit">
          <Toggle
            enabled={conversionLagEnabled}
            onChange={(enabled) =>
              dispatch({ type: 'SET_CONVERSION_LAG_ENABLED', payload: enabled })
            }
            disabled={isLagDisabled}
            label="Enable Conversion Lag Adjustment"
          />
        </div>
      </div>
    </div>
  );
};

export default OverTimeFilters;
