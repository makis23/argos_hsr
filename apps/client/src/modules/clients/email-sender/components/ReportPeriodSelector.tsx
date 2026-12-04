// apps/client/src/modules/dev-tools/email-sender/components/ReportPeriodSelector.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { ReportPeriod } from '@argos/types';


interface ReportPeriodSelectorProps {
  value: ReportPeriod;
  onChange: (period: ReportPeriod) => void;
}

const ReportPeriodSelector: React.FC<ReportPeriodSelectorProps> = ({
  value,
  onChange,
}) => {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ReportPeriod)}
        className="appearance-none w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md 
                   shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-400 
                   focus:border-[#1A237E] dark:focus:border-blue-400 dark:bg-gray-700 dark:text-white pr-10
                   bg-white text-gray-900"
      >
        <option value="weekly">Weekly Report</option>
        <option value="monthly">Monthly Report</option>
      </select>
      <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
        <ChevronDown className="h-5 w-5 text-gray-400" />
      </div>
    </div>
  );
};

export default ReportPeriodSelector;