// apps/client/src/modules/sem/pivot-table/components/PivotTableContent.tsx

import React, { useState, useMemo, useEffect } from 'react';
import { PivotRow, PivotDimension, PivotMetric, Operator, DimensionFilter, MetricFilter } from '@argos/types';
import PivotTableHeaderRow from './PivotTableHeaderRow';
import PivotTableRow from './PivotTableRow'; 
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';


interface PivotTableContentProps {
  rows: PivotRow[];
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  columnWidths: number[];
  showComparison: boolean;
  fontSize: number;
  sortConfig: { key: string; direction: 'asc' | 'desc' } | null;
  onSort: (metricId: string) => void;
  onRowExpand: (rowId: string) => void;
  onResizeStart: (columnIndex: number, e: React.MouseEvent) => void;
}

const PivotTableContent: React.FC<PivotTableContentProps> = ({
  rows,
  includedDimensions,
  includedMetrics,
  columnWidths,
  showComparison,
  fontSize,
  sortConfig,
  onSort,
  onRowExpand,
  onResizeStart
}) => {
  const [dimensionFilters, setDimensionFilters] = useState<DimensionFilter[]>([]);
  const [metricFilters, setMetricFilters] = useState<MetricFilter[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [filteredRows, setFilteredRows] = useState<PivotRow[]>(rows);

  // Update filteredRows when rows or filters change
  useEffect(() => {
    const newFilteredRows = filterRows(rows);
    setFilteredRows(newFilteredRows);
  }, [rows, dimensionFilters, metricFilters]);

  // Format cell value - Updated for centering hyphen
  const formatCellValue = (value: number | undefined | null, format: string): React.ReactNode => {
    // If value is undefined or null, return a centered hyphen
    if (value === undefined || value === null) {
        // Use a span with block, w-full, and text-center to center the hyphen within the cell
        return <span className="block w-full text-center">-</span>;
    }

    // Otherwise, format the number as before (these will inherit alignment from the <td>)
    try {
      switch (format) {
        case 'currency':
          return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        case 'decimal':
          return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        case 'percent':
          return `${(value * 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
        default:
          return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
      }
    } catch (e) {
      console.error("Error formatting cell value:", e, { value, format });
      // Return centered N/A on error as well
      return <span className="block w-full text-center">N/A</span>;
    }
  };
  
  const formatPercentChange = (value: number | undefined | null): React.ReactNode => {
    if (value === undefined || value === null) {
        return <span className="block w-full text-center text-text-caption dark:text-text-subtitle-dark">-</span>;
    }

    try {
      const formattedValue = (value * 100).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const isPositive = value > 0;
      const isNegative = value < 0;
     
      const colorClass = isPositive ? 'text-brand-success dark:text-brand-success-dark' : isNegative ? 'text-brand-error dark:text-brand-error-dark' : 'text-text-subtitle dark:text-text-subtitle-dark';
      return <span className={colorClass}>{isPositive ? '+' : ''}{formattedValue}%</span>;
    } catch (e) {
      console.error("Error formatting percent change:", e, { value });
      return <span className="block w-full text-center">N/A</span>;
    }
  };

  const handleFilterDimension = (dimensionId: string, value: string) => {
    setDimensionFilters(prev => {
      const filtered = prev.filter(f => f.id !== dimensionId);
      if (value.trim()) {
        return [...filtered, { id: dimensionId, value }];
      }
      return filtered;
    });
    setCurrentPage(1);
  };

  const handleFilterMetric = (metricId: string, operator: Operator, value1: number | null, value2?: number | null) => {
    setMetricFilters(prev => {
      const filtered = prev.filter(f => f.id !== metricId);
      if (value1 === null) {
        return filtered;
      }
      return [...filtered, { id: metricId, operator, value1, value2 }];
    });
    setCurrentPage(1);
  };

  /**
   * Check if a row passes the filters
   */
  const passesFilters = (row: PivotRow): boolean => {
    // Check dimension filters
    const passesDimensionFilters = dimensionFilters.every(filter => {
      const value = row.dimensionValues[filter.id];
      if (!value) return false;
      return value.toLowerCase().includes(filter.value.toLowerCase());
    });
    
    if (!passesDimensionFilters) return false;

    // Check metric filters
    const passesMetricFilters = metricFilters.every(filter => {
      const cell = row.metrics[filter.id];
      if (!cell || cell.value === undefined || cell.value === null) return false;
      
      const value = cell.value;
      switch (filter.operator) {
        case '=': return value === filter.value1;
        case '>': return value > filter.value1!;
        case '<': return value < filter.value1!;
        case '>=': return value >= filter.value1!;
        case '<=': return value <= filter.value1!;
        case 'between': return value >= filter.value1! && value <= filter.value2!;
        default: return true;
      }
    });
    
    return passesMetricFilters;
  };

  const rowOrChildrenPassFilters = (row: PivotRow): boolean => {
    if (passesFilters(row)) return true;
    if (row.children && row.children.length > 0) {
      return row.children.some(child => rowOrChildrenPassFilters(child));
    }
    return false;
  };

  const filterRows = (rowsToFilter: PivotRow[]): PivotRow[] => {
    if (dimensionFilters.length === 0 && metricFilters.length === 0) {
      return rowsToFilter;
    }

    const filteredResult: PivotRow[] = [];

    rowsToFilter.forEach(row => {
      const rowOrChildrenPass = rowOrChildrenPassFilters(row);
      
      if (rowOrChildrenPass) {
        let filteredChildren: PivotRow[] = [];
        
        if (row.children && row.children.length > 0) {
          filteredChildren = filterRows(row.children);
        }
        
        const newRow: PivotRow = {
          ...row,
          children: filteredChildren,
          isExpanded: row.isExpanded,
          metrics: { ...row.metrics },
          dimensionValues: { ...row.dimensionValues }
        };

        Object.keys(row.dimensionValues).forEach(key => {
          if (key.endsWith('_count')) {
            const dimensionId = key.replace('_count', '');
            const currentLevel = includedDimensions.findIndex(d => d.id === dimensionId);
            if (currentLevel >= 0 && currentLevel < includedDimensions.length - 1) {
              newRow.dimensionValues[key] = String(filteredChildren.length);
            }
          }
        });

        if (filteredChildren.length > 0) {
          recalculateMetrics(newRow, filteredChildren, includedMetrics);
        }
        
        filteredResult.push(newRow);
      }
    });
    return filteredResult;
  };

  const recalculateMetrics = (
    parentRow: PivotRow, 
    filteredChildren: PivotRow[], 
    metrics: PivotMetric[]
  ): void => {
    if (dimensionFilters.length === 0 && metricFilters.length === 0) return;
    
    metrics.forEach(metric => {
      if (!parentRow.metrics[metric.id]) return;

      const newValue = filteredChildren.reduce((sum, child) => {
        const childMetric = child.metrics[metric.id];
        return sum + (childMetric?.value || 0);
      }, 0);

      let newComparisonValue = undefined;
      if (showComparison) {
        const hasComparisonValues = filteredChildren.some(
          child => child.metrics[metric.id]?.comparisonValue !== undefined
        );
        if (hasComparisonValues) {
          newComparisonValue = filteredChildren.reduce((sum, child) => {
            const childMetric = child.metrics[metric.id];
            return sum + (childMetric?.comparisonValue || 0);
          }, 0);
        }
      }

      let newPercentChange = undefined;
      if (newComparisonValue !== undefined && newComparisonValue !== 0) {
        newPercentChange = (newValue - newComparisonValue) / newComparisonValue;
      }

      parentRow.metrics[metric.id] = {
        value: newValue,
        comparisonValue: newComparisonValue,
        percentChange: newPercentChange
      };
    });
  };

  const hasActiveFilters = dimensionFilters.length > 0 || metricFilters.length > 0;
  
  const flattenVisibleRows = (rowsToFlatten: PivotRow[], currentLevel = 0): { row: PivotRow; level: number }[] => {
    let flatList: { row: PivotRow; level: number }[] = [];
    if (currentLevel === 0) {
      const paginatedTopRows = rowsToFlatten.slice(
        (currentPage - 1) * itemsPerPage, 
        currentPage * itemsPerPage
      );
      paginatedTopRows.forEach(row => {
        flatList.push({ row, level: currentLevel });
        if (row.isExpanded && row.children && row.children.length > 0) {
          flatList = flatList.concat(flattenVisibleRows(row.children, currentLevel + 1));
        }
      });
    } else {
      rowsToFlatten.forEach(row => {
        flatList.push({ row, level: currentLevel });
        if (row.isExpanded && row.children && row.children.length > 0) {
          flatList = flatList.concat(flattenVisibleRows(row.children, currentLevel + 1));
        }
      });
    }
    return flatList;
  };

  const topLevelRows = filteredRows.length;
  const totalPages = topLevelRows > 0 ? Math.max(1, Math.ceil(topLevelRows / itemsPerPage)) : 0;
  
  const flatVisibleRows = useMemo(() => flattenVisibleRows(filteredRows), 
    [filteredRows, currentPage, itemsPerPage]); 

  const totalVisibleRows = flatVisibleRows.length;
  const displayStartIndex = topLevelRows > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0;
  const displayEndIndex = Math.min(currentPage * itemsPerPage, topLevelRows);

  return (
    <div className="flex flex-col h-full bg-ui-background dark:bg-ui-background-dark">
        {/* Custom scrollbar styles */}
        <style>
            {`
            /* Custom scrollbar styles */
            .custom-scrollbar::-webkit-scrollbar { height: 16px; width: 16px; }
            .custom-scrollbar::-webkit-scrollbar-track { background: var(--color-ui-background); border-radius: 8px; }
            .dark .custom-scrollbar::-webkit-scrollbar-track { background: var(--color-ui-background-dark); }
            
            .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 8px; border: 3px solid transparent; background-clip: content-box; }
            .dark .custom-scrollbar::-webkit-scrollbar-thumb { background: #4b5563; }
            
            .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
            .dark .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #6b7280; }
            
            .custom-scrollbar { scrollbar-width: auto; scrollbar-color: #cbd5e1 transparent; }
            .dark .custom-scrollbar { scrollbar-color: #4b5563 transparent; }
            `}
        </style>

        {/* Filter indicator */}
        {hasActiveFilters && (
            <div className="bg-container-info-muted dark:bg-container-info-muted-dark px-4 py-2 border-b border-border dark:border-border-dark flex-shrink-0">
                 <div className="flex justify-between items-center">
                    <span className="text-body-sm text-brand-primary dark:text-brand-primary-dark font-inter">
                        Filters applied - showing {totalVisibleRows} visible rows
                    </span>
                    <button
                        onClick={() => {
                            setDimensionFilters([]);
                            setMetricFilters([]);
                            setCurrentPage(1);
                        }}
                        className="text-body-xs text-brand-primary dark:text-brand-primary-dark hover:text-brand-primary-hover dark:hover:text-brand-primary-hover-dark underline font-inter"
                    >
                        Clear all filters
                    </button>
                </div>
            </div>
        )}

        {/* Scrollable Table Container */}
        <div className="flex-grow overflow-auto border border-border dark:border-border-dark rounded-md custom-scrollbar">
            <table className="w-full border-collapse min-w-[800px]" style={{ fontSize: `${fontSize}px` }}>
                <thead className="sticky top-0 z-20 bg-container-grey dark:bg-ui-sidebar-dark">
                    <PivotTableHeaderRow
                      includedDimensions={includedDimensions}
                      includedMetrics={includedMetrics}
                      columnWidths={columnWidths}
                      showComparison={showComparison}
                      sortConfig={sortConfig}
                      dimensionFilters={dimensionFilters}
                      onSort={onSort}
                      onResizeStart={onResizeStart}
                      onFilterDimension={handleFilterDimension} 
                      onFilterMetric={handleFilterMetric}    
                    />
                </thead>
                <tbody className="bg-ui-background dark:bg-ui-background-dark divide-y divide-border dark:divide-border-dark">
                {flatVisibleRows.length > 0 ? (
                  flatVisibleRows.map(({ row, level }) => (
                      <PivotTableRow
                          key={row.id}
                          row={row}
                          level={level}
                          includedDimensions={includedDimensions}
                          includedMetrics={includedMetrics}
                          columnWidths={columnWidths}
                          showComparison={showComparison}
                          fontSize={fontSize}
                          onRowExpand={onRowExpand}
                          formatCellValue={formatCellValue} 
                          formatPercentChange={formatPercentChange} 
                          renderChildRows={() => null}
                      />
                  ))
                ) : (
                  <tr>
                    <td
                        colSpan={includedDimensions.length + includedMetrics.length * (showComparison ? 2 : 1)}
                        className="py-16 text-center text-text-subtitle dark:text-text-subtitle-dark font-inter"
                    >
                        {hasActiveFilters ? 'No rows match the current filters' : (totalVisibleRows === 0 && rows.length > 0 ? 'All rows are currently collapsed or filtered out' : 'No data available')}
                    </td>
                  </tr>
                )}
                </tbody>
            </table>
        </div>

        {/* Pagination controls */}
        <div className="flex-shrink-0 border-t border-border dark:border-border-dark p-4 flex justify-between items-center bg-ui-background dark:bg-ui-background-dark">
            <button
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1 || totalPages === 0}
                className="px-3 py-1 bg-brand-primary text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
            >
                <ChevronLeft className="w-4 h-4 mr-1" /> Previous
            </button>

            <div className="flex items-center space-x-4">
              {topLevelRows > itemsPerPage ? (
                <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  <span>Showing {displayStartIndex}-{displayEndIndex} of {topLevelRows} rows</span>
                </div>
              ) : (
                <div className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  <span>Showing {topLevelRows} {topLevelRows === 1 ? 'row' : 'rows'}</span>
                </div>
              )}

              <div className="relative">
                <select
                    value={itemsPerPage}
                    onChange={(e) => {
                        setItemsPerPage(Number(e.target.value));
                        setCurrentPage(1);
                    }}
                    disabled={totalVisibleRows === 0}
                    className="appearance-none bg-container-grey dark:bg-ui-sidebar-dark border border-border dark:border-border-dark rounded px-3 py-1 pr-8 focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark text-text-primary dark:text-text-primary-dark cursor-pointer text-body-sm font-inter disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {[10, 20, 50].map((size) => (
                        <option key={size} value={size}>{size} per page</option>
                    ))}
                </select>
                <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-icon-inactive dark:text-icon-inactive" />
              </div>
            </div>

            <button
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages || totalPages === 0}
                className="px-3 py-1 bg-brand-primary text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center transition-colors font-inter text-body-sm"
            >
                Next <ChevronRight className="w-4 h-4 ml-1" />
            </button>
        </div>
    </div>
  );
};

export default PivotTableContent;