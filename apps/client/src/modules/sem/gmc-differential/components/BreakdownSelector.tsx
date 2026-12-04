// apps/client/src/modules/sem/gmc-differential/components/BreakdownSelector.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { BreakdownDimension, GMC_BREAKDOWN_OPTIONS } from '@argos/types';

interface BreakdownSelectorProps {
  value: BreakdownDimension;
  onChange: (value: BreakdownDimension) => void;
  className?: string;
}

const BreakdownSelector: React.FC<BreakdownSelectorProps> = ({
  value,
  onChange,
  className = ''
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(e.target.value as BreakdownDimension);
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`}>
      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Breakdown By</label>
      <div className="relative">
        <select
          value={value}
          onChange={handleChange}
          className="appearance-none w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                   focus:border-[#1A237E] dark:focus:border-blue-400 dark:bg-gray-700 dark:text-white pr-10"
        >
          {GMC_BREAKDOWN_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
          <ChevronDown className="h-5 w-5 text-gray-400" />
        </div>
      </div>
    </div>
  );
};

export default BreakdownSelector;