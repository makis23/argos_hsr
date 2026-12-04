// apps/client/src/modules/sem/google-shopping-breakdown/ShoppingBreakdown.tsx

import React, { useRef, useEffect } from 'react';
import FilterPanel from '../../shared/FilterPanel';
import CategorySelector from './components/CategorySelector';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';

const ShoppingBreakdownContent: React.FC = () => {
  const { state: baseState } = useBaseFilters();
  const userInteracted = useRef(false);
  const lastFetchParams = useRef<string>('');
  const { clientId, websiteId, startDate, endDate, comparison } = baseState;

  console.log('base state: ', baseState);

  useEffect(() => {
    if (baseState.clientId || baseState.websiteId) {
      userInteracted.current = true;
    }
  }, [baseState.clientId, baseState.websiteId]);

  // Validate startDate and endDate as strings
  const dateRange = {
    from: startDate ? startDate.toString() : '',
    to: endDate ? endDate.toString() : '',
  };

  return (
    <div>
      <FilterPanel />
      <div className="flex flex-col space-y-4 p-4">
      <div className="flex flex-row gap-4">
        <CategorySelector
          dateRange={dateRange}
          website={websiteId || ''}
          comparison={comparison || ''}
          clientId={clientId || ''}
        />
      </div>
      </div>
    </div>
  );
};

const ShoppingBreakdown: React.FC = () => {
  return (
    <BaseFiltersProvider>
      <ShoppingBreakdownContent />
    </BaseFiltersProvider>
  );
};

export default ShoppingBreakdown;