// apps/client/src/modules/dev-tools/search-term-grader/components/NgramTable.tsx
import React from 'react';
import { NgramData } from '@argos/types';
import TextFilter from './TextFilter';
import NumericFilter from './NumericFilter';
import SortButton from './SortButton';

type FilterType = {
  ngram: string;
  impressions: { min: string; max: string };
  clicks: { min: string; max: string };
  conversions: { min: string; max: string };
  revenue: { min: string; max: string };
  cost: { min: string; max: string };
  ctr: { min: string; max: string };
  cpc: { min: string; max: string };
  vpc: { min: string; max: string };
  cos: { min: string; max: string };
  grossProfit: { min: string; max: string };
};


interface NgramTableProps {
  data: NgramData[];
  filteredDataLength: number;
  paginatedData: NgramData[];
  filters: FilterType;
  sortConfig: {
    key: keyof NgramData | null;
    direction: 'asc' | 'desc';
  };
  onTextFilter: (field: 'ngram', value: string) => void;
  onNumericFilter: (
    field: keyof Omit<FilterType, 'ngram'>,
    min: string,
    max: string
  ) => void;
  onSort: (key: keyof NgramData) => void;
}

/**
 * Helper to safely format a number, handling NaN and undefined
 */
const safeNumber = (value: number | undefined | null, defaultValue: number = 0): number => {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return defaultValue;
  }
  return value;
};

/**
 * Helper to format currency values safely
 */
const formatCurrency = (value: number | undefined | null): string => {
  const num = safeNumber(value, 0);
  return `$${num.toFixed(2)}`;
};

/**
 * Helper to format percentage values safely
 */
const formatPercent = (value: number | undefined | null, decimals: number = 2): string => {
  const num = safeNumber(value, 0);
  return `${num.toFixed(decimals)}%`;
};

const NgramTable: React.FC<NgramTableProps> = ({
  data,
  filteredDataLength,
  paginatedData,
  filters,
  sortConfig,
  onTextFilter,
  onNumericFilter,
  onSort,
}) => {
  const hasActiveFilters = (): boolean => {
    return (
      filters.ngram !== '' ||
      filters.impressions.min !== '' ||
      filters.impressions.max !== '' ||
      filters.clicks.min !== '' ||
      filters.clicks.max !== '' ||
      filters.conversions.min !== '' ||
      filters.conversions.max !== '' ||
      filters.revenue.min !== '' ||
      filters.revenue.max !== '' ||
      filters.cost.min !== '' ||
      filters.cost.max !== '' ||
      filters.ctr.min !== '' ||
      filters.ctr.max !== '' ||
      filters.cpc.min !== '' ||
      filters.cpc.max !== '' ||
      filters.vpc.min !== '' ||
      filters.vpc.max !== '' ||
      filters.cos.min !== '' ||
      filters.cos.max !== '' ||
      filters.grossProfit.min !== '' ||
      filters.grossProfit.max !== ''
    );
  };

  /**
   * Determines if a row represents a "waste term" (cost with effectively no conversions)
   * Uses 0.005 threshold to handle fractional attribution near-zero
   */
  const isWasteTerm = (row: NgramData): boolean => {
    return safeNumber(row.conversions) < 0.005 && safeNumber(row.cost) > 0;
  };

  /**
   * Format COS value with proper handling of Infinity (waste terms)
   */
  const formatCOS = (row: NgramData): React.ReactNode => {
    const cos = safeNumber(row.cos, 0);
    
    // Check for waste term (Infinity COS scenario)
    if (isWasteTerm(row) || cos === Infinity) {
      return (
        <span 
          className="text-brand-error dark:text-brand-error-dark font-bold" 
          title={`Infinity COS - Cost: $${safeNumber(row.cost).toFixed(2)} with ${safeNumber(row.conversions).toFixed(2)} conversions`}
        >
          &infin;
        </span>
      );
    }
    
    // Very low COS (good performance)
    if (cos > 0 && cos < 1) {
      return '< 1%';
    }
    
    return `${cos.toFixed(0)}%`;
  };

  /**
   * Format Gross Profit with color coding
   */
  const formatGrossProfit = (row: NgramData): React.ReactNode => {
    const profit = safeNumber(row.grossProfit, 0);
    const isNegative = profit < 0;
    
    return (
      <span className={isNegative ? 'text-brand-error dark:text-brand-error-dark' : 'text-brand-success dark:text-brand-success-dark'}>
        {isNegative ? '-' : '+'}${Math.abs(profit).toFixed(2)}
      </span>
    );
  };

  const headerClass = "px-6 py-3 text-xs font-semibold text-text-primary dark:text-text-primary-dark uppercase tracking-wider bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark font-inter";
  const cellClass = "px-6 py-4 whitespace-nowrap text-body-sm text-text-primary dark:text-text-primary-dark font-inter border-b border-border dark:border-border-dark";

  return (
    <div className="overflow-hidden">
      <div className="overflow-auto" style={{ maxHeight: '65vh' }}>
        <table className="min-w-full divide-y divide-border dark:divide-border-dark">
          {/* Table Header with Filters */}
          <thead className="sticky top-0 z-10">
            {/* Filter Status Header */}
            {hasActiveFilters() && (
              <tr>
                <th
                  colSpan={11}
                  className="bg-container-info-muted dark:bg-container-info-muted-dark px-4 py-2 border-b border-border dark:border-border-dark"
                >
                  <div className="flex justify-start items-center">
                    <span className="text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter">
                      Filtering: Showing {filteredDataLength} of {data.length} records
                    </span>
                  </div>
                </th>
              </tr>
            )}

            <tr>
              {/* N-gram */}
              <th className={`${headerClass} text-left`}>
                <div className="flex items-center space-x-1">
                  <span>N-gram</span>
                  <SortButton
                    onSort={() => onSort('ngram')}
                    direction={sortConfig.key === 'ngram' ? sortConfig.direction : null}
                    active={sortConfig.key === 'ngram'}
                  />
                </div>
                <div className="mt-1">
                  <TextFilter
                    value={filters.ngram}
                    onFilter={(value) => onTextFilter('ngram', value)}
                    columnName="N-gram"
                    placeholder="Filter..."
                  />
                </div>
              </th>

              {/* Impressions */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Impressions</span>
                  <SortButton
                    onSort={() => onSort('impressions')}
                    direction={sortConfig.key === 'impressions' ? sortConfig.direction : null}
                    active={sortConfig.key === 'impressions'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.impressions.min}
                    max={filters.impressions.max}
                    onFilter={(min, max) => onNumericFilter('impressions', min, max)}
                    columnName="Impressions"
                  />
                </div>
              </th>

              {/* Clicks */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Clicks</span>
                  <SortButton
                    onSort={() => onSort('clicks')}
                    direction={sortConfig.key === 'clicks' ? sortConfig.direction : null}
                    active={sortConfig.key === 'clicks'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.clicks.min}
                    max={filters.clicks.max}
                    onFilter={(min, max) => onNumericFilter('clicks', min, max)}
                    columnName="Clicks"
                  />
                </div>
              </th>

              {/* Conversions */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Conversions</span>
                  <SortButton
                    onSort={() => onSort('conversions')}
                    direction={sortConfig.key === 'conversions' ? sortConfig.direction : null}
                    active={sortConfig.key === 'conversions'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.conversions.min}
                    max={filters.conversions.max}
                    onFilter={(min, max) => onNumericFilter('conversions', min, max)}
                    columnName="Conversions"
                  />
                </div>
              </th>

              {/* CTR */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>CTR (%)</span>
                  <SortButton
                    onSort={() => onSort('ctr')}
                    direction={sortConfig.key === 'ctr' ? sortConfig.direction : null}
                    active={sortConfig.key === 'ctr'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.ctr.min}
                    max={filters.ctr.max}
                    onFilter={(min, max) => onNumericFilter('ctr', min, max)}
                    columnName="CTR"
                  />
                </div>
              </th>

              {/* Cost */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Cost</span>
                  <SortButton
                    onSort={() => onSort('cost')}
                    direction={sortConfig.key === 'cost' ? sortConfig.direction : null}
                    active={sortConfig.key === 'cost'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.cost.min}
                    max={filters.cost.max}
                    onFilter={(min, max) => onNumericFilter('cost', min, max)}
                    columnName="Cost"
                  />
                </div>
              </th>

              {/* Revenue */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Revenue</span>
                  <SortButton
                    onSort={() => onSort('revenue')}
                    direction={sortConfig.key === 'revenue' ? sortConfig.direction : null}
                    active={sortConfig.key === 'revenue'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.revenue.min}
                    max={filters.revenue.max}
                    onFilter={(min, max) => onNumericFilter('revenue', min, max)}
                    columnName="Revenue"
                  />
                </div>
              </th>

              {/* CPC */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>CPC</span>
                  <SortButton
                    onSort={() => onSort('cpc')}
                    direction={sortConfig.key === 'cpc' ? sortConfig.direction : null}
                    active={sortConfig.key === 'cpc'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.cpc.min}
                    max={filters.cpc.max}
                    onFilter={(min, max) => onNumericFilter('cpc', min, max)}
                    columnName="CPC"
                  />
                </div>
              </th>

              {/* VPC */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>VPC</span>
                  <SortButton
                    onSort={() => onSort('vpc')}
                    direction={sortConfig.key === 'vpc' ? sortConfig.direction : null}
                    active={sortConfig.key === 'vpc'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.vpc.min}
                    max={filters.vpc.max}
                    onFilter={(min, max) => onNumericFilter('vpc', min, max)}
                    columnName="VPC"
                  />
                </div>
              </th>

              {/* Gross Profit */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>Gross Profit</span>
                  <SortButton
                    onSort={() => onSort('grossProfit')}
                    direction={sortConfig.key === 'grossProfit' ? sortConfig.direction : null}
                    active={sortConfig.key === 'grossProfit'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.grossProfit.min}
                    max={filters.grossProfit.max}
                    onFilter={(min, max) => onNumericFilter('grossProfit', min, max)}
                    columnName="Gross Profit"
                    format="currency"
                  />
                </div>
              </th>

              {/* COS */}
              <th className={`${headerClass} text-right`}>
                <div className="flex items-center justify-end space-x-1">
                  <span>COS (%)</span>
                  <SortButton
                    onSort={() => onSort('cos')}
                    direction={sortConfig.key === 'cos' ? sortConfig.direction : null}
                    active={sortConfig.key === 'cos'}
                  />
                </div>
                <div className="mt-1 flex items-center justify-end">
                  <NumericFilter
                    min={filters.cos.min}
                    max={filters.cos.max}
                    onFilter={(min, max) => onNumericFilter('cos', min, max)}
                    columnName="COS"
                  />
                </div>
              </th>
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="bg-ui-background dark:bg-ui-background-dark">
            {paginatedData.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-6 py-4 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  No data available
                </td>
              </tr>
            ) : (
              paginatedData.map((row, index) => (
                <tr key={index} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                  {/* N-gram with campaign tooltip */}
                  <td
                    className={cellClass}
                    title={row.campaigns?.join(', ') || 'No campaigns'}
                  >
                    {row.ngram}
                  </td>
                  
                  {/* Impressions */}
                  <td className={`${cellClass} text-right`}>
                    {safeNumber(row.impressions).toLocaleString()}
                  </td>
                  
                  {/* Clicks */}
                  <td className={`${cellClass} text-right`}>
                    {safeNumber(row.clicks).toLocaleString()}
                  </td>
                  
                  {/* Conversions - always show 2 decimal places for fractional attribution */}
                  <td 
                    className={`${cellClass} text-right`}
                    title={`Raw value: ${row.conversions}`}
                  >
                    {safeNumber(row.conversions).toFixed(2)}
                  </td>

                  {/* CTR */}
                  <td 
                    className={`${cellClass} text-right`}
                    title={`CTR: ${safeNumber(row.ctr)}%`}
                  >
                    {formatPercent(row.ctr)}
                  </td>
                  
                  {/* Cost */}
                  <td 
                    className={`${cellClass} text-right`}
                    title={`Cost: $${safeNumber(row.cost)}`}
                  >
                    {formatCurrency(row.cost)}
                  </td>
                  
                  {/* Revenue */}
                  <td
                    className={`${cellClass} text-right`}
                    title={`Revenue: $${safeNumber(row.revenue)}`}
                  >
                    {formatCurrency(row.revenue)}
                  </td>
                  
                  {/* CPC */}
                  <td 
                    className={`${cellClass} text-right`}
                    title={`CPC: $${safeNumber(row.cpc)}`}
                  >
                    {formatCurrency(row.cpc)}
                  </td>

                  {/* VPC */}
                  <td 
                    className={`${cellClass} text-right`}
                    title={`VPC: $${safeNumber(row.vpc)}`}
                  >
                    {formatCurrency(row.vpc)}
                  </td>

                  {/* Gross Profit - with color coding */}
                  <td 
                    className={`${cellClass} text-right font-semibold`}
                    title={`Gross Profit: $${safeNumber(row.grossProfit).toFixed(2)}`}
                  >
                    {formatGrossProfit(row)}
                  </td>
                  
                  {/* COS - with Infinity handling */}
                  <td className={`${cellClass} text-right`}>
                    {formatCOS(row)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default NgramTable;