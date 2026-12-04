// apps/client/src/modules/sem/pivot-table/components/PivotTableHeaderRow.tsx
import React, { useRef } from 'react';
import { ArrowUpDown, Search } from 'lucide-react';
import { PivotDimension, PivotMetric, Operator, DimensionFilter } from '@argos/types';
import TextFilter from './filters/TextFilter';
import NumericFilter from './filters/NumericFilter';

interface PivotTableHeaderRowProps {
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  columnWidths: number[];
  showComparison: boolean;
  sortConfig: { key: string; direction: 'asc' | 'desc' } | null;
  dimensionFilters: DimensionFilter[]; 
  onSort: (metricId: string) => void;
  onResizeStart: (columnIndex: number, e: React.MouseEvent) => void;
  onFilterDimension: (dimensionId: string, value: string) => void;
  onFilterMetric: (metricId: string, operator: Operator, value1: number | null, value2?: number | null) => void;
}

const PivotTableHeaderRow: React.FC<PivotTableHeaderRowProps> = ({
  includedDimensions,
  includedMetrics,
  columnWidths,
  showComparison,
  sortConfig,
  dimensionFilters, 
  onSort,
  onResizeStart,
  onFilterDimension,
  onFilterMetric
}) => {
  const filterRefs = useRef<Record<string, React.RefObject<HTMLDivElement>>>({});
  
  includedDimensions.forEach(dimension => {
    if (!filterRefs.current[dimension.id]) {
      filterRefs.current[dimension.id] = React.createRef();
    }
  });

  return (
    <tr className="bg-container-grey dark:bg-ui-sidebar-dark text-left border-b border-border dark:border-border-dark">
      {/* Dimension headers */}
      {includedDimensions.map((dimension, index) => {
        const activeFilter = dimensionFilters.find(f => f.id === dimension.id);
        const activeFilterValue = activeFilter?.value; 

        const handleColumnClick = () => {
          const filterDiv = filterRefs.current[dimension.id]?.current;
          const searchIcon = filterDiv?.querySelector('.search-icon');
          if (searchIcon) {
            (searchIcon as HTMLElement).click();
          }
        };

        return (
          <th
            key={dimension.id}
            className="py-3 px-4 font-semibold text-body-sm text-text-primary dark:text-text-primary-dark relative whitespace-nowrap cursor-pointer font-inter hover:bg-container-grey-hover dark:hover:bg-ui-sidebar-hover-dark transition-colors"
            style={{
              width: columnWidths[index] ? `${columnWidths[index]}px` : 'auto',
              minWidth: '150px' 
            }}
            onClick={handleColumnClick}
          >
            <div className="flex items-center justify-between">
              <span className="mr-1">{dimension.name}</span>

              <div 
                ref={filterRefs.current[dimension.id]}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="relative inline-block ml-1 align-middle">
                  <div className="flex items-center space-x-1">
                    {activeFilterValue && (
                      <span
                        className="text-xs bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark px-1.5 py-0.5 rounded max-w-[80px] truncate whitespace-nowrap"
                        title={`Filtered by: ${activeFilterValue}`}
                      >
                        {activeFilterValue}
                      </span>
                    )}
                    <button
                      className="search-icon p-1 text-icon-inactive hover:text-text-primary dark:hover:text-text-primary-dark focus:outline-none transition-colors"
                      title={`Filter ${dimension.name}`}
                    >
                      <Search size={14} />
                    </button>
                  </div>
                  <TextFilter
                    activeValue={activeFilterValue}
                    onFilter={(value) => onFilterDimension(dimension.id, value)}
                    columnName={dimension.name}
                  />
                </div>
              </div>
            </div>

            <div
              className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize group z-10"
              onMouseDown={(e) => {
                e.stopPropagation(); 
                onResizeStart(index, e);
              }}
              title={`Resize ${dimension.name} column`}
            >
              <div className="h-full w-px bg-border dark:bg-border-dark group-hover:bg-brand-primary group-active:bg-brand-primary transition-colors" />
            </div>
          </th>
        );
      })}

      {/* Metrics and comparison columns interleaved */}
      {includedMetrics.map((metric, index) => {
         const metricColIndex = includedDimensions.length + (index * (showComparison ? 2 : 1));
         const comparisonColIndex = metricColIndex + 1;

         return (
           <React.Fragment key={metric.id}>
             {/* Metric column */}
             <th
               className="py-3 px-4 font-semibold text-body-sm text-text-primary dark:text-text-primary-dark text-right relative whitespace-nowrap hover:bg-container-grey-hover dark:hover:bg-ui-sidebar-hover-dark transition-colors font-inter"
                style={{
                  width: columnWidths[metricColIndex] ? `${columnWidths[metricColIndex]}px` : 'auto',
                  minWidth: '100px'
                }}
                title={`Sort by ${metric.name}`}
             >
                 <div className="flex items-center justify-end space-x-1">
                
                   <NumericFilter
                     onFilter={(operator, value1, value2) =>
                       onFilterMetric(metric.id, operator, value1, value2)
                     }
                     columnName={metric.name}
                     format={metric.format}
                    
                   />
                   <span onClick={() => onSort(metric.id)} className="cursor-pointer">{metric.name}</span>
                   <span className="inline-block w-4 h-4 cursor-pointer" onClick={() => onSort(metric.id)}>
                     {sortConfig?.key === metric.id ? (
                       sortConfig.direction === 'asc' ? '↑' : '↓'
                     ) : (
                       <ArrowUpDown size={14} className="text-icon-inactive dark:text-icon-inactive" />
                     )}
                   </span>
                 </div>
                  <div
                    className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize group z-10"
                    onMouseDown={(e) => onResizeStart(metricColIndex, e)}
                    title={`Resize ${metric.name} column`}
                  >
                    <div className="h-full w-px bg-border dark:bg-border-dark group-hover:bg-brand-primary group-active:bg-brand-primary transition-colors" />
                  </div>
             </th>

             {/* Comparison column */}
             {showComparison && (
               <th
                 className="py-3 px-4 font-semibold text-xs text-text-subtitle dark:text-text-subtitle-dark text-right relative whitespace-nowrap font-inter"
                 style={{
                   width: columnWidths[comparisonColIndex] ? `${columnWidths[comparisonColIndex]}px` : 'auto',
                   minWidth: '80px'
                 }}
                 title={`Percentage change for ${metric.name}`}
               >
                 % Change
                 <div
                    className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize group z-10"
                    onMouseDown={(e) => onResizeStart(comparisonColIndex, e)}
                    title={`Resize % Change column for ${metric.name}`}
                 >
                    <div className="h-full w-px bg-border dark:bg-border-dark group-hover:bg-brand-primary group-active:bg-brand-primary transition-colors" />
                 </div>
               </th>
             )}
           </React.Fragment>
         );
      })}
    </tr>
  );
};

export default PivotTableHeaderRow;