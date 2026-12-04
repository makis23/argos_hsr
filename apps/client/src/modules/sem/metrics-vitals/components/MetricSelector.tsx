// apps/client/src/modules/sem/metrics-vitals/components/MetricSelector.tsx
import React from 'react';
import { availableMetrics } from '@argos/types';
import { useMetricsVitals } from '../contexts/MetricsVitalsContext';
import { ChevronDown } from 'lucide-react';

export interface MetricSelectorProps {
  selectedMetric?: string;
  onChange?: (metricId: string) => void;
  chartIndex?: number;
  className?: string;
  disabled?: boolean;
}

const MetricSelector: React.FC<MetricSelectorProps> = ({
  selectedMetric,
  onChange,
  chartIndex,
  className = '',
  disabled = false
}) => {
  const { state, dispatch } = useMetricsVitals();
  
  const isStandalone = selectedMetric !== undefined && onChange !== undefined;
  const metrics = state.metrics || [];
  
  const handleChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const metricId = event.target.value;
    
    if (isStandalone && onChange) {
      onChange(metricId);
    } else {
      const newMetrics = [...metrics];
      
      if (chartIndex !== undefined) {
        while (newMetrics.length <= chartIndex) {
          newMetrics.push('clicks');
        }
        newMetrics[chartIndex] = metricId;
      } else {
        newMetrics.push(metricId);
      }
      
      const limitedMetrics = newMetrics.slice(0, 4);
      dispatch({ type: 'SET_METRICS', payload: limitedMetrics });
    }
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">
        {isStandalone ? 'Metric' : 'Metrics'}
      </label>
      
      <div className="relative">
        <select
          value={selectedMetric || (chartIndex !== undefined ? metrics[chartIndex] : '')}
          onChange={handleChange}
          disabled={disabled}
          className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                     shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                     focus:border-brand-primary dark:focus:border-brand-primary-dark 
                     bg-ui-background dark:bg-ui-background-dark 
                     text-text-primary dark:text-text-primary-dark 
                     pr-10 font-inter text-body-sm
                     disabled:bg-container-grey disabled:text-text-inactive dark:disabled:bg-ui-sidebar-dark dark:disabled:text-text-inactive-dark"
          aria-label="Select metric"
        >
          {availableMetrics.map((metric) => (
            <option key={metric.id} value={metric.id}>
              {metric.name}
            </option>
          ))}
        </select>
        <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
          <ChevronDown className="h-4 w-4 text-icon-inactive dark:text-icon-inactive" strokeWidth={1.3} />
        </div>
      </div>
    </div>
  );
};

export default MetricSelector;