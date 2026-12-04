// apps/client/src/modules/dev-tools/organic-revenue-drivers/OrganicRevenueDrivers.tsx

import React, { useEffect, useState } from 'react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import FilterPanel from '../../shared/FilterPanel';
import OrganicWaterfallChart from './components/OrganicWaterfallChart';
import env from '@/config/env';

const OrganicRevenueDriversContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const [waterfallData, setWaterfallData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!baseState.clientId || !baseState.websiteId) {
      return;
    }

    const fetchData = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const queryParams = new URLSearchParams({
          website: baseState.websiteId,
          startDate: baseState.startDate,
          endDate: baseState.endDate,
          comparison: baseState.comparison,
          clientId: baseState.clientId
        });

        const response = await fetch(
          `${env.API_URL}/api/dev-tools/organic-waterfall?${queryParams.toString()}`,
          {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
            },
            credentials: 'include',
          }
        );

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        setWaterfallData(data);
      } catch (error) {
        setError(error instanceof Error ? error.message : 'An error occurred');
        console.error('Error fetching organic revenue drivers data:', error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [baseState.clientId, baseState.websiteId, baseState.startDate, baseState.endDate, baseState.comparison]);

  return (
    <div className="container mx-auto">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-[#17235E] dark:text-white mb-2">
          Organic Revenue Drivers
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          Analyze organic revenue performance with waterfall diagnostics showing the impact of search visibility, sessions, conversion rate, and AOV.
        </p>
      </div>

      <FilterPanel showComparison={true} />

      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border-l-4 border-red-500 p-4 mb-6">
          <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
        </div>
      )}

      <OrganicWaterfallChart 
        apiData={waterfallData} 
        loading={isLoading} 
   
      />
    </div>
  );
};

const OrganicRevenueDrivers: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <OrganicRevenueDriversContent />
    </BaseFiltersProvider>
  );
};

export default OrganicRevenueDrivers;