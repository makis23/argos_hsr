// apps/client/src/modules/sem/cos-trendlines/components/RollingAverageSelector.tsx
import React from 'react';
import { rollingAverageOptions } from '@argos/types';
import { ChevronDown } from 'lucide-react';

interface RollingAverageSelectorProps {
  className?: string;
  value: number | null;
  onChange: (value: number | null) => void;
}

const RollingAverageSelector: React.FC<RollingAverageSelectorProps> = ({ 
  className = '',
  value,
  onChange
}) => {
  const handleChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    // Convert empty string to null, otherwise parse as number
    const newValue = event.target.value === '' ? null : parseInt(event.target.value, 10);
    onChange(newValue);
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">Rolling Average</label>
      <div className="relative">
        <select
          value={value === null ? '' : value}
          onChange={handleChange}
          className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                   focus:border-brand-primary dark:focus:border-brand-primary-dark 
                   bg-ui-background dark:bg-ui-background-dark 
                   text-text-primary dark:text-text-primary-dark 
                   pr-10 font-inter text-body-sm"
          aria-label="Select rolling average period"
        >
          {rollingAverageOptions.map((option) => (
            <option 
              key={String(option.value)} 
              value={option.value === null ? '' : option.value}
            >
              {option.label}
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

export default RollingAverageSelector;