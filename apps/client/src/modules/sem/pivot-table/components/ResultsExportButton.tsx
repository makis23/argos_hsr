// apps/client/src/modules/sem/pivot-table/components/ResultsExportButton.tsx
import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { PivotRow, PivotDimension, PivotMetric } from '@argos/types';

interface ResultsExportButtonProps {
  rows: PivotRow[];
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  showComparison: boolean;
}

const ResultsExportButton: React.FC<ResultsExportButtonProps> = ({
  rows,
  includedDimensions,
  includedMetrics,
  showComparison
}) => {
  const [isLoading, setIsLoading] = useState(false);

  // Flatten the hierarchical rows structure for CSV export
  const flattenRows = (rowsToFlatten: PivotRow[], parentDimensions: Record<string, string> = {}): any[] => {
    let flatRows: any[] = [];
    
    rowsToFlatten.forEach(row => {
      const rowDimensions = {
        ...parentDimensions,
        ...row.dimensionValues
      };
      
      const rowData: Record<string, any> = {};
      
      includedDimensions.forEach(dimension => {
        rowData[dimension.name] = rowDimensions[dimension.id] || '';
      });
      
      includedMetrics.forEach(metric => {
        const cell = row.metrics[metric.id];
        rowData[metric.name] = cell?.value !== undefined ? cell.value : '';
        
        if (showComparison) {
          rowData[`${metric.name} % Change`] = cell?.percentChange !== undefined ? cell.percentChange : '';
        }
      });
      
      flatRows.push(rowData);
      
      if (row.children && row.children.length > 0) {
        const childRows = flattenRows(row.children, rowDimensions);
        flatRows = flatRows.concat(childRows);
      }
    });
    
    return flatRows;
  };

  const formatCellValue = (value: any, format?: string): string => {
    if (value === undefined || value === null || value === '') {
      return '';
    }
    
    if (typeof value === 'number') {
      switch (format) {
        case 'currency':
          return value.toFixed(2);
        case 'percent':
          return (value * 100).toFixed(2) + '%';
        default:
          return value.toString();
      }
    }
    
    if (typeof value === 'string') {
      return value.includes(',') ? `"${value.replace(/"/g, '""')}"` : value;
    }
    
    return String(value);
  };

  const convertToCSV = (data: any[]): string => {
    if (data.length === 0) return '';
    const headers = Object.keys(data[0]);
    const headerRow = headers.join(',');
    const dataRows = data.map(row => {
      return headers.map(header => {
        const metric = includedMetrics.find(m => m.name === header);
        return formatCellValue(row[header], metric?.format);
      }).join(',');
    });
    return [headerRow, ...dataRows].join('\n');
  };

  const handleExportResults = () => {
    try {
      setIsLoading(true);
      const flatData = flattenRows(rows);
      
      if (flatData.length === 0) {
        alert('No data to export');
        setIsLoading(false);
        return;
      }
      
      const csvContent = convertToCSV(flatData);
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `pivot-results-${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
    } catch (error) {
      console.error('Error exporting results:', error);
      alert('Failed to export results. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <button
      onClick={handleExportResults}
      disabled={isLoading}
      className="flex items-center px-3 py-1.5 bg-brand-primary text-white rounded hover:bg-opacity-90 disabled:bg-container-grey disabled:text-text-inactive transition-colors text-body-sm font-inter"
    >
      {isLoading ? (
        <span>Exporting...</span>
      ) : (
        <>
          <Download className="w-4 h-4 mr-1" />
          <span>Export Results</span>
        </>
      )}
    </button>
  );
};

export default ResultsExportButton;