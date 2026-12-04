// apps/client/src/modules/dev-tools/search-term-grader/components/CustomDateRangeSelector.tsx
import React from 'react';
import { ChevronDown } from 'lucide-react';

interface DateRangeOption {
  label: string;
  value: string;
  days: number;
}

const DATE_RANGE_OPTIONS: DateRangeOption[] = [
  { label: 'Last 90 Days', value: '90days', days: 90 },
  { label: 'Last 180 Days', value: '180days', days: 180 },
  { label: 'Last 1 Year', value: '1year', days: 365 },
  { label: 'Last 2 Years', value: '2years', days: 730 },
  { label: 'Last 3 Years', value: '3years', days: 1095 },
];

interface CustomDateRangeSelectorProps {
  value: string;
  onChange: (value: string, startDate: string, endDate: string) => void;
}

const CustomDateRangeSelector: React.FC<CustomDateRangeSelectorProps> = ({ value, onChange }) => {
  const calculateDates = (days: number) => {
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    
    return {
      startDate: startDate.toISOString().split('T')[0]!,
      endDate: endDate.toISOString().split('T')[0]!
    };
  };

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedValue = e.target.value;
    const option = DATE_RANGE_OPTIONS.find(opt => opt.value === selectedValue);
    
    if (option) {
      const { startDate, endDate } = calculateDates(option.days);
      onChange(selectedValue, startDate, endDate);
    }
  };

  return (
    <div className="flex flex-col space-y-2">
      <label className="text-body-sm font-medium text-text-subtitle dark:text-text-primary-dark font-inter">
        Date Range
      </label>
      <div className="relative">
        <select
          value={value}
          onChange={handleChange}
          className="appearance-none w-full px-md py-2 border border-border dark:border-border-dark rounded-md 
                     shadow-sm focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                     focus:border-brand-primary dark:focus:border-brand-primary-dark 
                     bg-ui-background dark:bg-ui-background-dark 
                     text-text-primary dark:text-text-primary-dark 
                     pr-10 font-inter text-body-sm
                     cursor-pointer"
        >
          {DATE_RANGE_OPTIONS.map(option => (
            <option key={option.value} value={option.value}>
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

export default CustomDateRangeSelector;
export { DATE_RANGE_OPTIONS };