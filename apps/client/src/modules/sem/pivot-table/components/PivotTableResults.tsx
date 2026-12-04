// apps/client/src/modules/sem/pivot-table/components/PivotTableResults.tsx
import React, { useEffect, useState, useRef } from 'react';
import { usePivotTable } from '../contexts/PivotTableContext';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { PivotRow, PivotDimension, PivotMetric } from '@argos/types';
import env from '@/config/env';

// Import our new components
import PivotTableHeader from './PivotTableHeader';
import LoadingOverlay from './LoadingOverlay';
import ErrorDisplay from './ErrorDisplay';
import EmptyState from './EmptyState';
import PivotTableContent from './PivotTableContent';

interface ColumnResizeInfo {
  columnIndex: number;
  startX: number;
  startWidth: number;
}

interface PivotTableResultsProps {
  onRunAnalysis: () => void;  
  conversionLagEnabled: boolean;
  onToggleLag: (enabled: boolean) => void;
}

const PivotTableResults: React.FC<PivotTableResultsProps> = ({ onRunAnalysis, conversionLagEnabled, onToggleLag }) => {
  // Hooks and State
  const { state: pivotState, dispatch } = usePivotTable();
  const { rows, dimensions, metrics, settings, isLoading, error } = pivotState;
  const { state: filters } = useBaseFilters();

  const [latchedDimensions, setLatchedDimensions] = useState(dimensions);
  const [latchedMetrics, setLatchedMetrics] = useState(metrics);
  const [latchedSettings, setLatchedSettings] = useState(settings);

  const [rawRows, setRawRows] = useState<PivotRow[]>([]);
  const [processedRows, setProcessedRows] = useState<PivotRow[]>([]);

  const tableRef = useRef<HTMLDivElement>(null);
  const [columnResizeInfo, setColumnResizeInfo] = useState<ColumnResizeInfo | null>(null);
  const [columnWidths, setColumnWidths] = useState<number[]>([]);
  const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

  const prevIsLoading = useRef(isLoading);
  useEffect(() => {
    if (prevIsLoading.current === true && isLoading === false) {
      setLatchedDimensions(dimensions);
      setLatchedMetrics(metrics);
      setLatchedSettings(settings);
    }
    prevIsLoading.current = isLoading;
  }, [isLoading, dimensions, metrics, settings]);

  useEffect(() => {
    setRawRows(rows);
  }, [rows]);

  const getIncludedIds = (items: (PivotDimension | PivotMetric)[]) => {
    return JSON.stringify(items.filter(item => item.included).map(item => item.id));
  };
 
  useEffect(() => {
    if (isLoading) return;

    const liveDimensions = getIncludedIds(dimensions);
    const latchedDimensionsStr = getIncludedIds(latchedDimensions);
    const liveMetrics = getIncludedIds(metrics);
    const latchedMetricsStr = getIncludedIds(latchedMetrics);
    const liveComparison = settings.showComparison;
    const latchedComparison = latchedSettings.showComparison;

    if (
      liveDimensions !== latchedDimensionsStr ||
      liveMetrics !== latchedMetricsStr ||
      liveComparison !== latchedComparison
    ) {
      if (rawRows.length > 0) {
        dispatch({ type: 'SET_ROWS', payload: [] });
      }
    }
  }, [
    dimensions, 
    metrics, 
    settings.showComparison, 
    latchedDimensions, 
    latchedMetrics, 
    latchedSettings.showComparison,
    rawRows.length,
    isLoading,
    dispatch
  ]);

  useEffect(() => {
    const applyLagAdjustments = async () => {
      if (!conversionLagEnabled || rawRows.length === 0) {
        setProcessedRows(rawRows);
        return;
      }

      try {
        const lagResponse = await fetch(`${env.API_URL}/api/shared/lag/google-accounts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          credentials: 'include',
          body: JSON.stringify({
            clientId: filters.clientId,
            websiteId: filters.websiteId
          }),
        });

        if (!lagResponse.ok) {
          throw new Error('Failed to fetch lag data');
        }

        const lagData = await lagResponse.json();
        
        if (lagData.success && lagData.data) {
          const adjustedRows = applyLagToRows(rawRows, lagData.data);
          setProcessedRows(adjustedRows);
        } else {
          setProcessedRows(rawRows);
        }
      } catch (error) {
        console.error('Error applying lag adjustments:', error);
        setProcessedRows(rawRows);
      }
    };

    applyLagAdjustments();
  }, [rawRows, conversionLagEnabled, filters.clientId, filters.websiteId]);

  const applyLagToRows = (rows: PivotRow[], lagMap: any): PivotRow[] => {
    const adjustRowMetrics = (row: PivotRow): PivotRow => {
      const adjustedMetrics = { ...row.metrics };
      
      ['conversions', 'conversionValue'].forEach(metricId => {
        const cell = adjustedMetrics[metricId];
        if (cell && cell.value !== undefined) {
          const isGoogleAds = row.dimensionValues?.channel === 'Google Ads' || 
                             row.dimensionValues?.platform === 'google';
          
          if (isGoogleAds) {
            const lagFactor = 0.9;
            adjustedMetrics[metricId] = {
              ...cell,
              value: cell.value / lagFactor,
              comparisonValue: cell.comparisonValue ? cell.comparisonValue / lagFactor : cell.comparisonValue
            };
            
            if (adjustedMetrics[metricId]!.comparisonValue) {
              const newValue = adjustedMetrics[metricId]!.value!;
              const compValue = adjustedMetrics[metricId]!.comparisonValue!;
              adjustedMetrics[metricId]!.percentChange = compValue > 0 ? (newValue - compValue) / compValue : undefined;
            }
          }
        }
      });

      const adjustedRow: PivotRow = {
        ...row,
        metrics: adjustedMetrics
      };

      if (row.children && row.children.length > 0) {
        adjustedRow.children = row.children.map(child => adjustRowMetrics(child));
      }
      return adjustedRow;
    };

    return rows.map(row => adjustRowMetrics(row));
  };

  const handleFontSizeChange = (fontSize: number) => {
    dispatch({ type: 'UPDATE_SETTINGS', payload: { fontSize } });
  };

  const toggleShowComparison = () => {
    dispatch({
      type: 'UPDATE_SETTINGS',
      payload: { showComparison: !settings.showComparison }
    });
  };

  const toggleWeekStart = () => {
    dispatch({
      type: 'UPDATE_SETTINGS',
      payload: { weekStartDay: settings.weekStartDay === 'sunday' ? 'monday' : 'sunday' }
    });
  };

  const handleResetFilters = () => {
    dispatch({ type: 'UPDATE_SETTINGS', payload: { fontSize: 14, showComparison: false, weekStartDay: 'sunday' } });
    dispatch({ type: 'RESET_DIMENSIONS' });
    dispatch({ type: 'RESET_METRICS' });
  };
  
  const handleResizeStart = (columnIndex: number, e: React.MouseEvent) => {
    if (!tableRef.current) return;
    const columnElements = tableRef.current.querySelectorAll('th');
    if (!columnElements[columnIndex]) return;
    const columnWidth = columnElements[columnIndex]!.getBoundingClientRect().width;

    setColumnResizeInfo({
      columnIndex,
      startX: e.clientX,
      startWidth: columnWidth
    });

    document.addEventListener('mousemove', handleResizeMove);
    document.addEventListener('mouseup', handleResizeEnd);
  };

  const handleResizeMove = (e: MouseEvent) => {
    if (!columnResizeInfo) return;
    const { columnIndex, startX, startWidth } = columnResizeInfo;
    const newWidth = Math.max(80, startWidth + (e.clientX - startX));
    setColumnWidths(prev => {
      const newWidths = [...prev];
      newWidths[columnIndex] = newWidth;
      return newWidths;
    });
  };

  const handleResizeEnd = () => {
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
    setColumnResizeInfo(null);
  };

  const handleRowExpand = (rowId: string) => {
    dispatch({ type: 'TOGGLE_ROW_EXPANSION', payload: rowId });
  };

  const handleSort = (metricId: string) => {
    setSortConfig(current => {
      if (current?.key === metricId) {
        return {
          key: metricId,
          direction: current.direction === 'asc' ? 'desc' : 'asc'
        };
      }
      return { key: metricId, direction: 'desc' };
    });
  };

  const sortRows = (rowsToSort: PivotRow[]): PivotRow[] => {
    if (!sortConfig) return rowsToSort;
    const sorted = [...rowsToSort].sort((a, b) => {
      const aValue = a.metrics[sortConfig.key]?.value;
      const bValue = b.metrics[sortConfig.key]?.value;
      if (aValue === undefined && bValue === undefined) return 0;
      if (aValue === undefined) return sortConfig.direction === 'asc' ? 1 : -1;
      if (bValue === undefined) return sortConfig.direction === 'asc' ? -1 : 1;
      const compareResult = aValue - bValue;
      return sortConfig.direction === 'asc' ? compareResult : -compareResult;
    });

    return sorted.map(row => {
      if (row.children && row.children.length > 0) {
        return { ...row, children: sortRows(row.children) };
      }
      return row;
    });
  };

  useEffect(() => {
    const includedDimensions = latchedDimensions.filter(d => d.included);
    const includedMetrics = latchedMetrics.filter(m => m.included);
    const dimensionWidths = includedDimensions.map(() => 200);
    const metricAndComparisonWidths = [];
    
    for (let i = 0; i < includedMetrics.length; i++) {
      metricAndComparisonWidths.push(120);
      if (latchedSettings.showComparison) {
        metricAndComparisonWidths.push(80);
      }
    }
    const newWidths = [...dimensionWidths, ...metricAndComparisonWidths];
    setColumnWidths(newWidths);
  }, [latchedDimensions, latchedMetrics, latchedSettings.showComparison]);

  const isClientSelected = Boolean(filters.clientId);

  useEffect(() => {
    dispatch({ type: 'SET_ROWS', payload: [] });
  }, [
    filters.clientId,
    filters.websiteId,
    filters.startDate,
    filters.endDate,
    filters.comparison,
    dispatch
  ]);
  
  const sortedRows = sortConfig ? sortRows(processedRows) : processedRows;
  const includedDimensions = latchedDimensions.filter(d => d.included);
  const includedMetrics = latchedMetrics.filter(m => m.included);
  const hasSelection = includedDimensions.length > 0 && includedMetrics.length > 0;
  const hasData = processedRows.length > 0;
  const pendingDimensions = dimensions.filter(d => d.included);
  const pendingMetrics = metrics.filter(m => m.included);
  const hasPendingSelection = pendingDimensions.length > 0 && pendingMetrics.length > 0;

  return (
    <div 
      className="relative bg-ui-background dark:bg-ui-background-dark p-4 rounded-lg shadow-sm min-h-[400px] max-h-[1200px] flex flex-col" 
      ref={tableRef}
    >
      <PivotTableHeader
        settings={settings}
        dateRange={{startDate: filters.startDate, endDate: filters.endDate}}
        rows={sortedRows}
        includedDimensions={includedDimensions}
        includedMetrics={includedMetrics}
        onFontSizeChange={handleFontSizeChange}
        onToggleComparison={toggleShowComparison}
        onToggleWeekStart={toggleWeekStart}
        onToggleLag={onToggleLag}
        onResetFilters={handleResetFilters}
        onRunAnalysis={onRunAnalysis}
        isClientSelected={isClientSelected}
        conversionLagEnabled={conversionLagEnabled}
      />
        
      <div className="flex-grow flex flex-col relative overflow-hidden">
        <LoadingOverlay isLoading={isLoading} />
        <ErrorDisplay error={error} isLoading={isLoading} />
        <EmptyState
          hasSelection={hasPendingSelection}
          hasData={hasData} 
          isLoading={isLoading}
          error={error}
          includedDimensions={pendingDimensions} 
          includedMetrics={pendingMetrics} 
          filters={filters}
        />
        
        {!isLoading && !error && hasSelection && hasData && (
          <div className="flex-grow overflow-auto">
            <PivotTableContent
              rows={sortedRows}
              includedDimensions={includedDimensions}
              includedMetrics={includedMetrics}
              columnWidths={columnWidths}
              showComparison={latchedSettings.showComparison}
              fontSize={latchedSettings.fontSize}
              sortConfig={sortConfig}
              onSort={handleSort}
              onRowExpand={handleRowExpand}
              onResizeStart={handleResizeStart}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default PivotTableResults;