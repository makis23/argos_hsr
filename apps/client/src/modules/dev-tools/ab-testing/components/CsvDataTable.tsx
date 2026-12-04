// apps/client/src/modules/dev-tools/ab-testing/components/CsvDataTable.tsx
import React, { useState, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { Download, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import Papa from 'papaparse';

interface CsvDataTableProps {
  filename: string;
  csvContent: string;
  onDownload: () => void;
}

const CsvDataTable: React.FC<CsvDataTableProps> = ({ filename, csvContent, onDownload }) => {
  const { theme } = useTheme();
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const PAGE_SIZE_OPTIONS = [50, 100, 200, 500];

  // Parse CSV data
  const parsedData = useMemo(() => {
    const result = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true
    });
    return result.data as Record<string, any>[];
  }, [csvContent]);

  const headers = useMemo(() => {
    if (parsedData.length === 0) return [];
    return Object.keys(parsedData[0]!);
  }, [parsedData]);

  // Sorting
  const sortedData = useMemo(() => {
    if (!sortColumn) return parsedData;

    return [...parsedData].sort((a, b) => {
      const aVal = a[sortColumn];
      const bVal = b[sortColumn];

      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
      }

      const aStr = String(aVal).toLowerCase();
      const bStr = String(bVal).toLowerCase();

      if (aStr < bStr) return sortDirection === 'asc' ? -1 : 1;
      if (aStr > bStr) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
  }, [parsedData, sortColumn, sortDirection]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(sortedData.length / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedData = sortedData.slice(startIndex, startIndex + pageSize);
  const startItem = sortedData.length === 0 ? 0 : startIndex + 1;
  const endItem = Math.min(startIndex + pageSize, sortedData.length);

  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  const formatCellValue = (value: any) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') {
      return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
    return String(value);
  };

  const cardClass = `
    rounded-lg border p-6
    ${theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}
  `;

  const buttonClass = `
    flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all
    ${theme === 'dark'
      ? 'bg-gray-700 hover:bg-gray-600 text-gray-100'
      : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
    }
  `;

  return (
    <div className={cardClass}>
      <div className="flex justify-between items-center mb-4">
        <div>
          <h3 className="font-semibold text-lg">{filename}</h3>
          <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
            {sortedData.length} rows
          </p>
        </div>
        <button onClick={onDownload} className={buttonClass}>
          <Download className="w-4 h-4" />
          Download CSV
        </button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto mb-4">
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
          <div className="overflow-auto" style={{ maxHeight: '60vh' }}>
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-700 sticky top-0 z-10">
                <tr>
                  {headers.map((header) => (
                    <th
                      key={header}
                      className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-600"
                      onClick={() => handleSort(header)}
                    >
                      <div className="flex items-center space-x-1">
                        <span>{header}</span>
                        {sortColumn === header && (
                          <span className="text-blue-500">
                            {sortDirection === 'asc' ? '↑' : '↓'}
                          </span>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                {paginatedData.length === 0 ? (
                  <tr>
                    <td colSpan={headers.length} className="px-6 py-4 text-center text-gray-500 dark:text-gray-400">
                      No data available
                    </td>
                  </tr>
                ) : (
                  paginatedData.map((row, rowIndex) => (
                    <tr key={rowIndex} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                      {headers.map((header) => (
                        <td
                          key={header}
                          className="px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-gray-100"
                        >
                          {formatCellValue(row[header])}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Pagination */}
      <div className="flex justify-between items-center border-t border-gray-200 dark:border-gray-700 pt-4">
        <button
          onClick={() => setCurrentPage(currentPage - 1)}
          disabled={currentPage === 1 || sortedData.length === 0}
          className="px-3 py-1 bg-[#1A237E] dark:bg-blue-600 text-white rounded-lg 
                   disabled:opacity-50 disabled:cursor-not-allowed flex items-center 
                   transition-colors hover:bg-[#0D1642] dark:hover:bg-blue-700"
        >
          <ChevronLeft className="w-4 h-4 mr-1" /> Previous
        </button>

        <div className="flex items-center space-x-4">
          {sortedData.length > 0 ? (
            <div className="text-sm text-gray-600 dark:text-gray-400">
              <span>Showing {startItem}-{endItem} of {sortedData.length} rows</span>
            </div>
          ) : (
            <div className="text-sm text-gray-600 dark:text-gray-400">
              <span>No rows to display</span>
            </div>
          )}

          <div className="relative">
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              disabled={sortedData.length === 0}
              className="appearance-none bg-gray-50 dark:bg-gray-700 border border-gray-300 
                       dark:border-gray-600 rounded px-3 py-1 pr-8 focus:outline-none 
                       focus:ring-2 focus:ring-[#1A237E] dark:focus:ring-blue-500 
                       text-gray-600 dark:text-gray-300 cursor-pointer text-sm 
                       disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size} per page</option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-gray-500 dark:text-gray-400" />
          </div>
        </div>

        <button
          onClick={() => setCurrentPage(currentPage + 1)}
          disabled={currentPage === totalPages || sortedData.length === 0}
          className="px-3 py-1 bg-[#1A237E] dark:bg-blue-600 text-white rounded-lg 
                   disabled:opacity-50 disabled:cursor-not-allowed flex items-center 
                   transition-colors hover:bg-[#0D1642] dark:hover:bg-blue-700"
        >
          Next <ChevronRight className="w-4 h-4 ml-1" />
        </button>
      </div>
    </div>
  );
};

export default CsvDataTable;