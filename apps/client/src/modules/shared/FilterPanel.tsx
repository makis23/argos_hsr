// apps/client/src/modules/shared/FilterPanel.tsx
import React from 'react';
import type { FilterScope } from '@argos/types';
import { cn } from '@/lib/utils';
import ClientSelector from './ClientSelector';
import WebsiteSelector from './WebsiteSelector';
import DateRangeSelector from './DateRangeSelector';
import ComparisonSelector from './ComparisonSelector';

interface FilterPanelProps {
  className?: string;
  onFiltersChange?: () => void;
  showComparison?: boolean;
  showClient?: boolean;
  showWebsite?: boolean;
  showDateRange?: boolean;
  showAllClientsOption?: boolean;
  disableAllOption?: boolean;
  disableWebsite?: boolean;
  /** Narrows the client and website lists for this module (e.g. `{ requires: 'ga4' }`). */
  scope?: FilterScope;
  /** Drops the card chrome, for a panel that already sits on a surface. */
  bare?: boolean;
  // Optional controlled values
  clientId?: string;
  websiteId?: string;
  startDate?: string;
  endDate?: string;
  comparison?: string;
  // Optional event handlers
  onClientChange?: (clientId: string) => void;
  onWebsiteChange?: (websiteId: string) => void;
  onDateRangeChange?: (dates: { startDate: string; endDate: string }) => void;
  onComparisonChange?: (comparison: string) => void;
}

/**
 * The standard filter row: client, website, date range and comparison on a card.
 * Each selector uses the app-wide selection (BaseFiltersContext) unless its value and
 * change handler are both passed.
 */
const FilterPanel: React.FC<FilterPanelProps> = ({
  className = '',
  showComparison = true,
  showClient = true,
  showWebsite = true,
  showDateRange = true,
  showAllClientsOption = false,
  disableAllOption = false,
  disableWebsite = false,
  scope,
  bare = false,
  clientId,
  websiteId,
  startDate,
  endDate,
  comparison,
  onClientChange,
  onWebsiteChange,
  onDateRangeChange,
  onComparisonChange,
}) => (
  <div
    className={cn(
      !bare && 'rounded-[10px] border border-border bg-container-white p-md-2 shadow-card',
      className,
    )}
  >
    <div className="grid grid-cols-1 gap-md-2 md:grid-cols-2 lg:grid-cols-4">
      {showClient && (
        <ClientSelector
          value={clientId}
          onChange={onClientChange}
          showAllOption={showAllClientsOption}
          scope={scope}
        />
      )}
      {showWebsite && (
        <WebsiteSelector
          value={websiteId}
          onChange={onWebsiteChange}
          clientId={clientId}
          disableAllOption={disableAllOption}
          disabled={disableWebsite}
          scope={scope}
        />
      )}
      {showDateRange && (
        <DateRangeSelector
          value={startDate && endDate ? { startDate, endDate } : undefined}
          onChange={onDateRangeChange}
        />
      )}
      {showComparison && <ComparisonSelector value={comparison} onChange={onComparisonChange} />}
    </div>
  </div>
);

export default FilterPanel;
