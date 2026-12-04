// apps/client/src/modules/sem/gmc-differential/GMCDifferentialPage.tsx
import React from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import { GMCDifferentialProvider, useGMCDifferential } from './contexts/GMCDifferentialContext';
import ClientSelector from '../../shared/ClientSelector';
import WebsiteSelector from '../../shared/WebsiteSelector';
import GMCFiltersPanel from './components/GMCFiltersPanel';
import GMCDifferentialChart from './components/GMCDifferentialChart';
import { AlertTriangle } from 'lucide-react';

const GMCDifferentialContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const { state } = useGMCDifferential();
  const { chartData, filters, isLoading, error } = state;

  return (
    <div className="container mx-auto">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-[#17235E] dark:text-white mb-2">
          GMC - Catalog Differential Analysis 
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          Compare your product catalog statistics across different time periods.
        </p>
      </div>

      {/* Client and Website Selectors from Shared Filters */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm mb-6 p-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <ClientSelector />
          <WebsiteSelector />
        </div>
      </div>

      {/* GMC-specific Filters */}
      <GMCFiltersPanel />

      {/* Error Display */}
      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border-l-4 border-red-500 p-4 mb-6">
          <div className="flex">
            <AlertTriangle className="h-5 w-5 text-red-500 mr-2 flex-shrink-0" />
            <div>
              <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
            </div>
          </div>
        </div>
      )}

      {/* Main Chart */}
      {!baseState.clientId ? (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-6 text-center py-16">
          <p className="text-gray-600 dark:text-gray-400">Please select a client to view data.</p>
        </div>
      ) : (
        <GMCDifferentialChart
          data={chartData}
          compareOption={filters.compareDataOption}
          breakdownDimension={filters.breakdownDimension}
          currentDate={filters.currentDate}
          comparisonDate={filters.comparisonDate}
          isLoading={isLoading}
        />
      )}
    </div>
  );
};

// Wrap the component with both providers to ensure contexts are available
const GMCDifferential: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <GMCDifferentialProvider>
        <GMCDifferentialContent />
      </GMCDifferentialProvider>
    </BaseFiltersProvider>
  );
};

export default GMCDifferential;