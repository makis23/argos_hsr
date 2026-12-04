// apps/client/src/modules/sem/pivot-table/components/filters/NumericFilter.tsx
import React, { useState, useRef, useEffect } from 'react';
import { Filter, X } from 'lucide-react';
import { Operator } from '@argos/types';

interface NumericFilterProps {
  onFilter: (operator: Operator, value1: number | null, value2?: number | null) => void;
  columnName: string;
  format: 'number' | 'currency' | 'percent';
}

const NumericFilter: React.FC<NumericFilterProps> = ({ onFilter, columnName, format }) => {
  const [operator, setOperator] = useState<Operator>('=');
  const [value1, setValue1] = useState<string>('');
  const [value2, setValue2] = useState<string>('');
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Handle clicks outside the filter dropdown
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const applyFilter = () => {
    // For "between" operator, both values are required
    if (operator === 'between' && (!value1 || !value2)) {
      return;
    }
    
    // For other operators, at least value1 is required
    if (operator !== 'between' && !value1) {
      return;
    }

    // Convert string values to numbers, handling percentage and currency formats
    let num1: number | null = null;
    let num2: number | null = null;

    if (value1) {
      // For percentage, convert from display format (e.g., "5%") to decimal (0.05)
      if (format === 'percent' && value1.includes('%')) {
        num1 = parseFloat(value1.replace('%', '')) / 100;
      } else {
        // For currency, remove $ sign
        num1 = parseFloat(value1.replace(/[$,]/g, ''));
      }
    }

    if (value2 && operator === 'between') {
      // Same conversion for value2
      if (format === 'percent' && value2.includes('%')) {
        num2 = parseFloat(value2.replace('%', '')) / 100;
      } else {
        num2 = parseFloat(value2.replace(/[$,]/g, ''));
      }
    }

    // Apply filter only if we have valid numbers
    if (!isNaN(num1!)) {
      onFilter(operator, num1, operator === 'between' && !isNaN(num2!) ? num2 : undefined);
    }
  };

  const clearFilter = () => {
    setValue1('');
    setValue2('');
    setOperator('=');
    onFilter('=', null);
  };

  const getPlaceholder = () => {
    switch (format) {
      case 'currency':
        return '$0.00';
      case 'percent':
        return '0%';
      default:
        return '0';
    }
  };

  return (
    <div ref={ref} className="relative inline-block">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="ml-2 p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 focus:outline-none transition-colors"
        title={`Filter ${columnName}`}
      >
        <Filter size={14} />
      </button>

      {isOpen && (
        <div className="absolute z-30 mt-1 bg-white dark:bg-gray-800 shadow-lg rounded-md border border-gray-200 dark:border-gray-700 p-2 w-52 right-0">
          <div className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
            Filter {columnName}
          </div>
          
          <div className="mb-2">
            <select
              value={operator}
              onChange={(e) => setOperator(e.target.value as Operator)}
              className="w-full px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-blue-400 dark:bg-gray-700 dark:text-white"
            >
              <option value="=">Equal to (=)</option>
              <option value=">">Greater than (&gt;)</option>
              <option value="<">Less than (&lt;)</option>
              <option value=">=">Greater than or equal to (≥)</option>
              <option value="<=">Less than or equal to (≤)</option>
              <option value="between">Between</option>
            </select>
          </div>

          <div className="relative mb-2">
            <input
              type="text"
              value={value1}
              onChange={(e) => setValue1(e.target.value)}
              placeholder={getPlaceholder()}
              className="w-full px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-blue-400 dark:bg-gray-700 dark:text-white"
            />
          </div>

          {operator === 'between' && (
            <div className="relative mb-2">
              <input
                type="text"
                value={value2}
                onChange={(e) => setValue2(e.target.value)}
                placeholder={getPlaceholder()}
                className="w-full px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 dark:focus:ring-blue-400 dark:bg-gray-700 dark:text-white"
              />
            </div>
          )}

          <div className="flex justify-end space-x-2">
            <button
              onClick={clearFilter}
              className="px-2 py-1 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
            >
              Clear
            </button>
            <button
              onClick={applyFilter}
              className="px-2 py-1 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default NumericFilter;