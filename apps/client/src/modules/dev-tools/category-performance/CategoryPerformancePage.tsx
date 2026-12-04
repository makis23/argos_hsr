// apps/client/src/modules/dev-tools/category-performance/CategoryPerformancePage.tsx
import React from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import { CategoryPerformanceProvider, useCategoryPerformance } from './contexts/CategoryPerformanceContext';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import DateRangeSelector from '../../shared/DateRangeSelector';
import CategoryPerformanceTable from './components/CategoryPerformanceTable';
import { AlertTriangle } from 'lucide-react';

const CategoryPerformanceContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state } = useCategoryPerformance();

  return (
    <div className="container mx-auto">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-[#17235E] dark:text-white mb-2">
          Category Performance
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          Analyze shopping campaign performance across product categories with year-over-year comparison.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm mb-6 p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <ClientSelector />
          <WebsiteSelector />
          <DateRangeSelector />
        </div>
      </div>

      {/* Error Display */}
      {state.error && (
        <div className="bg-red-50 dark:bg-red-900/20 border-l-4 border-red-500 p-4 mb-6">
          <div className="flex">
            <AlertTriangle className="h-5 w-5 text-red-500 mr-2 flex-shrink-0" />
            <div>
              <p className="text-sm text-red-700 dark:text-red-400">{state.error}</p>
            </div>
          </div>
        </div>
      )}

      {/* Performance Table */}
      {!baseState.clientId ? (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 text-center py-16">
          <p className="text-gray-600 dark:text-gray-400">Please select a client to view category performance data.</p>
        </div>
      ) : (
        <CategoryPerformanceTable
          data={state.data}
          isLoading={state.isLoading}
        />
      )}
    </div>
  );
};

const CategoryPerformancePage: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <CategoryPerformanceProvider>
        <CategoryPerformanceContent />
      </CategoryPerformanceProvider>
    </BaseFiltersProvider>
  );
};

export default CategoryPerformancePage;