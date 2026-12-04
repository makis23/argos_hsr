// apps/client/src/modules/sem/pivot-table/components/EmptyState.tsx
import React from 'react';
import { Database } from 'lucide-react';
import { PivotDimension, PivotMetric, BaseFilterState } from '@argos/types';

interface EmptyStateProps {
  hasSelection: boolean;
  hasData: boolean;
  isLoading: boolean;
  error: string | null;
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  filters: BaseFilterState;
}

const EmptyState: React.FC<EmptyStateProps> = ({
  hasSelection,
  hasData,
  isLoading,
  error,
  includedDimensions,
  includedMetrics,
  filters
}) => {
  if (isLoading || error || hasData) return null;
  
  if (!hasSelection) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-6 text-center border border-gray-200 dark:border-gray-700">
        <Database className="mx-auto h-10 w-10 text-gray-400 dark:text-gray-500 mb-3" />
        <h3 className="text-md font-medium text-gray-800 dark:text-white mb-1">Select Dimensions & Metrics</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto">
          Please select at least one dimension and one metric from the sidebar to view the pivot table results.
        </p>
      </div>
    );
  }
  
  if (!hasData) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-6 text-center border border-gray-200 dark:border-gray-700">
        <Database className="mx-auto h-10 w-10 text-gray-400 dark:text-gray-500 mb-3" />
        <h3 className="text-md font-medium text-gray-800 dark:text-white mb-1"> Select your filters and click 'Run' to generate results.</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto mb-4">
        
        </p>
        {/* Optional: Display current filters for debugging */}
        <details className="text-left max-w-md mx-auto bg-gray-100 dark:bg-gray-700 p-3 rounded text-xs mt-4">
          <summary className="cursor-pointer font-medium text-gray-600 dark:text-gray-300">Show Current Selection</summary>
          <div className="mt-2 space-y-1 text-gray-500 dark:text-gray-400">
            <p><strong>Dimensions:</strong> {includedDimensions.map(d => d.name).join(', ') || 'None'}</p>
            <p><strong>Metrics:</strong> {includedMetrics.map(m => m.name).join(', ') || 'None'}</p>
            <p><strong>Website:</strong> {filters.websiteId || 'Not Set'}</p>
            <p><strong>Date Range:</strong> {filters.startDate || 'N/A'} to {filters.endDate || 'N/A'}</p>
            <p><strong>Comparison:</strong> {filters.comparison || 'Off'}</p>
          </div>
        </details>
      </div>
    );
  }
  
  return null;
};

export default EmptyState;