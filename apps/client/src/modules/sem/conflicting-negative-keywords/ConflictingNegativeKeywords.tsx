// apps/client/src/modules/sem/conflicting-negative-keywords/ConflictingNegativeKeywords.tsx
import React, { useCallback } from 'react';
import { Search } from 'lucide-react';
import { BaseFiltersProvider, useBaseFilters } from '@/contexts/BaseFiltersContext';
import { Button } from '@/components/ui';
import FilterPanel from '../../shared/FilterPanel';
import {
  ConflictingNegativeKeywordsProvider,
  useConflictingNegativeKeywords,
} from './contexts/ConflictingNegativeKeywordsContext';
import { ConflictingNegativeKeywordsTable } from './components/ConflictingNegativeKeywordsTable';

function ConflictingNegativeKeywordsContent() {
  const { state: baseState } = useBaseFilters();
  const { state, fetchConflicts } = useConflictingNegativeKeywords();

  const handleCheck = useCallback(() => {
    if (baseState.websiteId) {
      fetchConflicts(baseState.websiteId);
    }
  }, [baseState.websiteId, fetchConflicts]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <FilterPanel showDateRange={false} showComparison={false} />
      <div className="flex items-center gap-md pt-md-2 border-t border-divider dark:border-divider-dark">
        <Button
          onClick={handleCheck}
          disabled={!baseState.websiteId || state.loading}
          isLoading={state.loading}
          leftIcon={<Search className="w-4 h-4" strokeWidth={1.3} />}
        >
          {state.loading ? 'Checking...' : 'Check Website'}
        </Button>
      </div>
      <ConflictingNegativeKeywordsTable />
    </div>
  );
}

export default function ConflictingNegativeKeywords() {
  return (
    <BaseFiltersProvider>
      <ConflictingNegativeKeywordsProvider>
        <ConflictingNegativeKeywordsContent />
      </ConflictingNegativeKeywordsProvider>
    </BaseFiltersProvider>
    
  );
}
