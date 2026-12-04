// apps/client/src/modules/clients/portfolio-performance/components/PortfolioTable.tsx
import React, { useState } from 'react';
import { PortfolioDataPoint, PortfolioFilters } from '@argos/types';
import { ChevronLeft, ChevronRight, ChevronDown, ArrowUpCircle, ArrowDownCircle, ArrowUpDown } from 'lucide-react';

interface PortfolioTableProps {
  data: (PortfolioDataPoint & { currentValue?: number; comparisonValue?: number })[];
  filters: PortfolioFilters;
  conversionLagEnabled?: boolean;
}

const PAGE_SIZE_OPTIONS = [5, 10, 40];
const DEFAULT_PAGE_SIZE = 40;

type SortKey = 'name' | 'currentValue' | 'comparisonValue' | 'value';

const PortfolioTable: React.FC<PortfolioTableProps> = ({ data, filters, conversionLagEnabled }) => {
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortConfig, setSortConfig] = useState<{ key: SortKey; direction: 'asc' | 'desc' }>({
    key: 'value',
    direction: 'desc'
  });

  const handleSort = (key: SortKey) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    } else if (sortConfig.key === key && sortConfig.direction === 'desc') {
      direction = 'asc';
    } else {
        if (key !== 'name') direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const sortedData = [...data].sort((a, b) => {
    const aVal = a[sortConfig.key] ?? (sortConfig.key === 'name' ? '' : 0);
    const bVal = b[sortConfig.key] ?? (sortConfig.key === 'name' ? '' : 0);

    if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
    if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
    return 0;
  });

  const totalItems = sortedData.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const paginatedData = sortedData.slice(startIndex, endIndex);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const formatNumber = (val?: number) => {
    if (val === undefined || val === null) return '-';
    return val.toLocaleString(undefined, { maximumFractionDigits: 2 });
  };

  const formatChange = (val: number | null | undefined, status: string | null | undefined) => {
    if (status === 'no_previous_data') return 'New Data';
    if (val === undefined || val === null) return '-';
    
    if (filters.calculation === 'percentChange') {
        return `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
    }
    return `${val > 0 ? '+' : ''}${val.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  };

  const SortHeader = ({ label, sortKey, align = 'left', badge }: { label: string; sortKey: SortKey; align?: 'left' | 'right'; badge?: React.ReactNode }) => (
    <th
      className={`px-md-2 py-md text-body-xs font-medium text-text-subtitle dark:text-text-subtitle-dark uppercase tracking-wider cursor-pointer hover:bg-container-grey dark:hover:bg-container-grey-dark transition-colors font-inter ${align === 'right' ? 'text-right' : 'text-left'}`}
      onClick={() => handleSort(sortKey)}
    >
      <div className={`flex items-center space-x-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
        <span>{label}</span>
        {badge}
        <span className="text-text-caption dark:text-text-subtitle-dark">
            {sortConfig.key === sortKey ? (
                sortConfig.direction === 'asc' ? <ArrowUpCircle size={14} className="text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} /> : <ArrowDownCircle size={14} className="text-brand-primary dark:text-brand-primary-dark" strokeWidth={1.3} />
            ) : (
                <ArrowUpDown size={14} strokeWidth={1.3} />
            )}
        </span>
      </div>
    </th>
  );

  return (
    <div className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-sm border border-border dark:border-border-dark flex flex-col">
      <div className="overflow-x-auto overflow-y-auto h-[600px]">
        <table className="min-w-full divide-y divide-border dark:divide-border-dark relative">
          <thead className="bg-container-grey dark:bg-ui-sidebar-dark sticky top-0 z-10 shadow-sm">
            <tr>
              <SortHeader label={filters.viewLevel === 'client' ? 'Client Name' : 'Website Name'} sortKey="name" />
              <SortHeader
                label="Current Period"
                sortKey="currentValue"
                align="right"
                badge={conversionLagEnabled ? (
                  <span className="ml-1 px-1 py-0.5 text-[10px] font-medium bg-brand-primary dark:bg-brand-primary-dark text-white rounded normal-case">
                    Lag Adj.
                  </span>
                ) : undefined}
              />
              <SortHeader label="Previous Period" sortKey="comparisonValue" align="right" />
              <SortHeader label={filters.calculation === 'percentChange' ? 'Change (%)' : 'Difference'} sortKey="value" align="right" />
            </tr>
          </thead>
          <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
            {paginatedData.length === 0 ? (
                <tr>
                    <td colSpan={4} className="px-md-2 py-md text-center text-text-subtitle dark:text-text-subtitle-dark text-body-sm font-inter">
                        No data available
                    </td>
                </tr>
            ) : (
                paginatedData.map((row, idx) => (
                <tr key={`${row.name}-${idx}`} className="hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors">
                    <td className="px-md-2 py-md whitespace-nowrap text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                        {row.name}
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                        {formatNumber(row.currentValue)}
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap text-body-sm text-text-subtitle dark:text-text-subtitle-dark text-right font-inter">
                        {formatNumber(row.comparisonValue)}
                    </td>
                    <td className="px-md-2 py-md whitespace-nowrap text-body-sm text-right font-medium font-inter">
                        <span className={
                            row.status === 'no_previous_data' ? 'text-brand-warning dark:text-brand-warning-dark' :
                            (row.value || 0) > 0 ? 'text-brand-success dark:text-brand-success-dark' : 
                            (row.value || 0) < 0 ? 'text-brand-error dark:text-brand-error-dark' : 'text-text-subtitle dark:text-text-subtitle-dark'
                        }>
                            {formatChange(row.value, row.status)}
                        </span>
                    </td>
                </tr>
                ))
            )}
          </tbody>
        </table>
      </div>

      <div className="border-t border-border dark:border-border-dark p-md flex justify-between items-center bg-ui-background dark:bg-ui-background-dark rounded-b-lg">
        <button
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage === 1 || totalItems === 0}
            className="px-md py-1 bg-brand-primary dark:bg-brand-primary-dark text-white rounded-lg 
                    disabled:opacity-50 disabled:cursor-not-allowed flex items-center 
                    transition-colors hover:bg-[#2C5EB8] dark:hover:bg-[#3D7AE8] text-body-sm font-inter"
        >
            <ChevronLeft className="w-4 h-4 mr-1" strokeWidth={1.3} /> Previous
        </button>

        <div className="flex items-center space-x-md">
            <span className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark hidden sm:inline font-inter">
                Showing {totalItems === 0 ? 0 : startIndex + 1}-{endIndex} of {totalItems} rows
            </span>
            
            <div className="relative">
                <select
                    value={pageSize}
                    onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setCurrentPage(1);
                    }}
                    className="appearance-none bg-container-grey dark:bg-ui-sidebar-dark border border-border 
                             dark:border-border-dark rounded px-md py-1 pr-8 focus:outline-none 
                             focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark 
                             text-text-subtitle dark:text-text-subtitle-dark cursor-pointer text-body-sm font-inter"
                >
                    {PAGE_SIZE_OPTIONS.map(size => (
                        <option key={size} value={size}>{size} per page</option>
                    ))}
                </select>
                <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-text-caption dark:text-text-subtitle-dark" strokeWidth={1.3} />
            </div>
        </div>

        <button
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage === totalPages || totalItems === 0}
            className="px-md py-1 bg-brand-primary dark:bg-brand-primary-dark text-white rounded-lg 
                    disabled:opacity-50 disabled:cursor-not-allowed flex items-center 
                    transition-colors hover:bg-[#2C5EB8] dark:hover:bg-[#3D7AE8] text-body-sm font-inter"
        >
            Next <ChevronRight className="w-4 h-4 ml-1" strokeWidth={1.3} />
        </button>
      </div>
    </div>
  );
};

export default PortfolioTable;