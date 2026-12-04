// apps/client/src/modules/dev-tools/search-term-grader/components/SearchTermGraderPagination.tsx

import React from 'react';
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';

interface SearchTermGraderPaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

const PAGE_SIZE_OPTIONS = [10, 50, 100, 200, 500];

const SearchTermGraderPagination: React.FC<SearchTermGraderPaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  return (
    <div className="flex-shrink-0 border-t border-border dark:border-border-dark p-4 flex justify-between items-center bg-ui-background dark:bg-ui-background-dark">
      {/* Previous Button */}
      <button
        onClick={() => onPageChange(currentPage - 1)}
        disabled={currentPage === 1 || totalItems === 0}
        className="px-3 py-1 bg-brand-primary text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
      >
        <ChevronLeft className="w-4 h-4 mr-1" /> Previous
      </button>

      {/* Middle Section (Info & Page Size) */}
      <div className="flex items-center space-x-4">
        {totalItems > 0 ? (
          <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <span>Showing {startItem}-{endItem} of {totalItems} rows</span>
          </div>
        ) : (
          <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <span>No rows to display</span>
          </div>
        )}

        <div className="relative">
          <select
            value={pageSize}
            onChange={(e) => {
              const newPageSize = Number(e.target.value);
              onPageSizeChange(newPageSize);
            }}
            disabled={totalItems === 0}
            className="appearance-none bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded px-3 py-1 pr-8 focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-primary dark:text-text-primary-dark cursor-pointer text-body-sm font-inter disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size} per page</option>
            ))}
          </select>
          <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-icon-inactive dark:text-icon-inactive" />
        </div>
      </div>

      {/* Next Button */}
      <button
        onClick={() => onPageChange(currentPage + 1)}
        disabled={currentPage === totalPages || totalItems === 0}
        className="px-3 py-1 bg-brand-primary text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
      >
        Next <ChevronRight className="w-4 h-4 ml-1" />
      </button>
    </div>
  );
};

export default SearchTermGraderPagination;