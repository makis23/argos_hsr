// apps/client/src/modules/sem/pivot-table/components/PivotTableRow.tsx
import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { PivotRow, PivotDimension, PivotMetric } from '@argos/types';

interface PivotTableRowProps {
  row: PivotRow;
  level: number;
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  columnWidths: number[];
  showComparison: boolean;
  fontSize: number;
  onRowExpand: (rowId: string) => void;
  formatCellValue: (value: number | undefined | null, format: string) => React.ReactNode; 
  formatPercentChange: (value: number | undefined | null) => React.ReactNode;
  renderChildRows: (children: PivotRow[], level: number) => React.ReactNode;
}

const PivotTableRow: React.FC<PivotTableRowProps> = ({
  row,
  level,
  includedDimensions,
  includedMetrics,
  columnWidths,
  showComparison,
  fontSize,
  onRowExpand,
  formatCellValue,
  formatPercentChange,
}) => {
  const hasChildren = row.children && row.children.length > 0;
  const isExpanded = row.isExpanded ?? false;
  
  // Background logic for nested levels
  const bgClass = level > 0 
    ? 'bg-container-grey/50 dark:bg-ui-sidebar-dark/30' 
    : 'bg-ui-background dark:bg-ui-background-dark';

  return (
    <React.Fragment>
      <tr
        className={`border-b border-border dark:border-border-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors ${bgClass}`}
        style={{ fontSize: `${fontSize}px` }}
      >
        {/* Dimension cells */}
        {includedDimensions.map((dimension, dimIndex) => {
          const isCurrentLevelColumn = dimIndex === level;
          const isExpandableColumn = isCurrentLevelColumn && hasChildren;
          const indentStyle = isCurrentLevelColumn ? { paddingLeft: `${level * 24 + 16}px` } : {};
          
          let dimensionValue = '-';
          let displayCount = '';
          
          if (dimIndex === level) {
            dimensionValue = row.dimensionValues[dimension.id] || '-';
            const countKey = `${dimension.id}_count`;
            if (row.dimensionValues[countKey]) {
              displayCount = ` (${row.dimensionValues[countKey]})`;
            }
          } else if (dimIndex < level && hasChildren && row.level === dimIndex) {
            dimensionValue = row.dimensionValues[dimension.id] || '-';
            const countKey = `${dimension.id}_count`;
            if (row.dimensionValues[countKey]) {
              displayCount = ` (${row.dimensionValues[countKey]})`;
            }
          }

          return (
            <td
              key={dimension.id}
              className="py-2 px-4 text-text-primary dark:text-text-primary-dark whitespace-nowrap font-inter"
              style={{
                ...indentStyle,
                width: columnWidths[dimIndex] ? `${columnWidths[dimIndex]}px` : 'auto',
                minWidth: '150px'
              }}
            >
              <div className="flex items-center">
                {isExpandableColumn && (
                  <button
                    onClick={() => onRowExpand(row.id)}
                    className="mr-2 p-1 rounded-md text-icon-inactive hover:bg-gray-200 dark:hover:bg-gray-700 focus:outline-none focus:ring-1 focus:ring-brand-primary transition-colors"
                    aria-label={isExpanded ? "Collapse row" : "Expand row"}
                    aria-expanded={isExpanded}
                  >
                    {isExpanded ? (
                      <ChevronDown size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                )}
                {dimensionValue !== '-' ? (
                  <span>
                    {dimensionValue}{displayCount}
                  </span>
                ) : (
                  <span className="block w-full text-center text-text-caption dark:text-text-subtitle-dark">-</span>
                  )}
              </div>
            </td>
          );
        })}

        {/* Metric and comparison cells interleaved */}
        {includedMetrics.map((metric, index) => {
          const cell = row.metrics[metric.id];
          const numDimensionCols = includedDimensions.length;
          const metricColIndex = numDimensionCols + (index * (showComparison ? 2 : 1));
          const comparisonColIndex = metricColIndex + 1;

          return (
            <React.Fragment key={metric.id}>
              {/* Metric value cell */}
              <td
                className="py-2 px-4 text-right text-text-primary dark:text-text-primary-dark whitespace-nowrap font-inter"
                style={{
                  width: columnWidths[metricColIndex] ? `${columnWidths[metricColIndex]}px` : 'auto',
                  minWidth: '100px'
                }}
              >
                {formatCellValue(cell?.value, metric.format)}
              </td>

              {/* Comparison percentage cell */}
              {showComparison && (
                <td
                  className="py-2 px-4 text-right whitespace-nowrap font-inter"
                  style={{
                    width: columnWidths[comparisonColIndex] ? `${columnWidths[comparisonColIndex]}px` : 'auto',
                    minWidth: '80px'
                  }}
                >
                  {cell?.percentChange !== undefined ? 
                    formatPercentChange(cell.percentChange) : 
                    <span className="text-text-caption dark:text-text-subtitle-dark">-</span>}
                </td>
              )}
            </React.Fragment>
          );
        })}
      </tr>
    </React.Fragment>
  );
};

export default PivotTableRow;