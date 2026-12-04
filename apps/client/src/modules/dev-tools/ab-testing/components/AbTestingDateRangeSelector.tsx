// apps/client/src/modules/dev-tools/ab-testing/components/AbTestingDateRangeSelector.tsx
import React from 'react';
import { useTheme } from '@/contexts/ThemeContext';

interface AbTestingDateRangeSelectorProps {
  baselineStartDate: string;
  baselineEndDate: string;
  testStartDate: string;
  testEndDate: string;
  onBaselineStartDateChange: (date: string) => void;
  onBaselineEndDateChange: (date: string) => void;
  onTestStartDateChange: (date: string) => void;
  onTestEndDateChange: (date: string) => void;
}

const AbTestingDateRangeSelector: React.FC<AbTestingDateRangeSelectorProps> = ({
  baselineStartDate,
  baselineEndDate,
  testStartDate,
  testEndDate,
  onBaselineStartDateChange,
  onBaselineEndDateChange,
  onTestStartDateChange,
  onTestEndDateChange,
}) => {
  const { theme } = useTheme();

  const inputClass = `
    w-full px-4 py-2 rounded-lg border transition-all
    ${theme === 'dark' 
      ? 'bg-gray-800 border-gray-700 text-gray-100 focus:border-blue-500' 
      : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
    }
    focus:ring-2 focus:ring-blue-500/20 focus:outline-none
  `;

  const labelClass = `
    block text-sm font-medium mb-2
    ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}
  `;

  const sectionClass = `
    p-4 rounded-lg border
    ${theme === 'dark' ? 'bg-gray-800/50 border-gray-700' : 'bg-gray-50 border-gray-200'}
  `;

  const sectionTitleClass = `
    text-lg font-semibold mb-4
    ${theme === 'dark' ? 'text-gray-100' : 'text-gray-900'}
  `;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Baseline Period */}
      <div className={sectionClass}>
        <h3 className={sectionTitleClass}>Baseline Period</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="baseline-start" className={labelClass}>
              Start Date
            </label>
            <input
              type="date"
              id="baseline-start"
              value={baselineStartDate}
              onChange={(e) => onBaselineStartDateChange(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="baseline-end" className={labelClass}>
              End Date
            </label>
            <input
              type="date"
              id="baseline-end"
              value={baselineEndDate}
              onChange={(e) => onBaselineEndDateChange(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Test Period */}
      <div className={sectionClass}>
        <h3 className={sectionTitleClass}>Test Period</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="test-start" className={labelClass}>
              Start Date
            </label>
            <input
              type="date"
              id="test-start"
              value={testStartDate}
              onChange={(e) => onTestStartDateChange(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="test-end" className={labelClass}>
              End Date
            </label>
            <input
              type="date"
              id="test-end"
              value={testEndDate}
              onChange={(e) => onTestEndDateChange(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default AbTestingDateRangeSelector;