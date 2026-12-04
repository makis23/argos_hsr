// apps/client/src/modules/dev-tools/category-performance/components/CategoryPerformanceTable.tsx
import React, { useState } from 'react';
import { CategoryPerformanceData, SortDirection } from '@argos/types';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';

interface CategoryPerformanceTableProps {
  data: CategoryPerformanceData[];
  isLoading: boolean;
}

type SortField = keyof CategoryPerformanceData;

const CategoryPerformanceTable: React.FC<CategoryPerformanceTableProps> = ({ data, isLoading }) => {
  const [sortField, setSortField] = useState<SortField>('cost');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const sortedData = [...data].sort((a, b) => {
    const aValue = a[sortField];
    const bValue = b[sortField];
    
    if (typeof aValue === 'number' && typeof bValue === 'number') {
      return sortDirection === 'asc' ? aValue - bValue : bValue - aValue;
    }
    
    const aStr = String(aValue).toLowerCase();
    const bStr = String(bValue).toLowerCase();
    return sortDirection === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr);
  });

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  const formatNumber = (value: number) => {
    return new Intl.NumberFormat('en-US').format(Math.round(value));
  };

  const formatPercent = (value: number) => {
    const sign = value >= 0 ? '+' : '';
    return `${sign}${(value * 100).toFixed(1)}%`;
  };

  const formatCOS = (value: number) => {
    return `${(value * 100).toFixed(1)}%`;
  };

  const getCOSColor = (classification: CategoryPerformanceData['cosClassification']) => {
    switch (classification) {
      case 'below_target':
        return 'text-green-600 bg-green-50 dark:text-green-400 dark:bg-green-900/20';
      case 'close_to_target':
        return 'text-yellow-600 bg-yellow-50 dark:text-yellow-400 dark:bg-yellow-900/20';
      case 'over_target':
        return 'text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-900/20';
      default:
        return 'text-gray-600 bg-gray-50 dark:text-gray-400 dark:bg-gray-900/20';
    }
  };

  const getChangeColor = (value: number) => {
    if (value > 0) return 'text-green-600 dark:text-green-400';
    if (value < 0) return 'text-red-600 dark:text-red-400';
    return 'text-gray-600 dark:text-gray-400';
  };

  const SortIcon: React.FC<{ field: SortField }> = ({ field }) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-4 h-4 text-gray-400" />;
    }
    return sortDirection === 'asc' ? 
      <ArrowUp className="w-4 h-4 text-blue-600" /> : 
      <ArrowDown className="w-4 h-4 text-blue-600" />;
  };

  const SortableHeader: React.FC<{ field: SortField; children: React.ReactNode }> = ({ field, children }) => (
    <th 
      className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700"
      onClick={() => handleSort(field)}
    >
      <div className="flex items-center space-x-1">
        <span>{children}</span>
        <SortIcon field={field} />
      </div>
    </th>
  );

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm">
        <div className="p-8 text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-2 text-gray-600 dark:text-gray-400">Loading category performance data...</p>
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm">
        <div className="p-8 text-center">
          <p className="text-gray-600 dark:text-gray-400">No category performance data available for the selected filters.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-700">
            <tr>
              <SortableHeader field="category">Product/Category</SortableHeader>
              <SortableHeader field="impressions">Impressions</SortableHeader>
              <SortableHeader field="clicks">Clicks</SortableHeader>
              <SortableHeader field="cost">Cost</SortableHeader>
              <SortableHeader field="conversions">Conversions</SortableHeader>
              <SortableHeader field="conversionValue">Conversion Value</SortableHeader>
              <SortableHeader field="cos">COS</SortableHeader>
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
            {sortedData.map((row, index) => (
              <tr key={row.category} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                <td className="px-4 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                  {row.category}
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-col">
                    <span>{formatNumber(row.impressions)}</span>
                    <span className={`text-xs ${getChangeColor(row.impressionsChange)}`}>
                      ({formatPercent(row.impressionsChange)})
                    </span>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-col">
                    <span>{formatNumber(row.clicks)}</span>
                    <span className={`text-xs ${getChangeColor(row.clicksChange)}`}>
                      ({formatPercent(row.clicksChange)})
                    </span>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-col">
                    <span>{formatCurrency(row.cost)}</span>
                    <span className={`text-xs ${getChangeColor(row.costChange)}`}>
                      ({formatPercent(row.costChange)})
                    </span>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-col">
                    <span>{formatNumber(row.conversions)}</span>
                    <span className={`text-xs ${getChangeColor(row.conversionsChange)}`}>
                      ({formatPercent(row.conversionsChange)})
                    </span>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-col">
                    <span>{formatCurrency(row.conversionValue)}</span>
                    <span className={`text-xs ${getChangeColor(row.conversionValueChange)}`}>
                      ({formatPercent(row.conversionValueChange)})
                    </span>
                  </div>
                </td>
                <td className="px-4 py-4 whitespace-nowrap text-sm">
                  <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${getCOSColor(row.cosClassification)}`}>
                    {formatCOS(row.cos)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default CategoryPerformanceTable;