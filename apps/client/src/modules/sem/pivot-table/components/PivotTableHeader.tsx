// apps/client/src/modules/sem/pivot-table/components/PivotTableHeader.tsx
import React from 'react';
import { Table, ChevronDown, Eye, EyeOff, Sliders, Calendar, PlayCircle } from 'lucide-react';
import { PivotTableSettings } from '@argos/types';
import { PivotDimension, PivotMetric, PivotRow } from '@argos/types';
import ResultsExportButton from './ResultsExportButton';
import { Button } from '@/components/ui';

interface PivotTableHeaderProps {
  settings: PivotTableSettings;
  dateRange: { startDate: string; endDate: string };
  rows: PivotRow[];
  includedDimensions: PivotDimension[];
  includedMetrics: PivotMetric[];
  onFontSizeChange: (fontSize: number) => void;
  onToggleComparison: () => void;
  onToggleWeekStart: () => void;
  onResetFilters: () => void;
  onRunAnalysis: () => void;
  isClientSelected: boolean;
  conversionLagEnabled: boolean;
  onToggleLag: (enabled: boolean) => void;
}

const PivotTableHeader: React.FC<PivotTableHeaderProps> = ({
  settings,
  dateRange,
  rows,
  includedDimensions,
  includedMetrics,
  onFontSizeChange,
  onToggleComparison,
  onToggleWeekStart,
  onResetFilters,
  onRunAnalysis,
  isClientSelected,
  conversionLagEnabled,
  onToggleLag
}) => {
   // Format date for display
   const formatDate = (dateStr: string): string => {
    if (!dateStr) return '';
    const date = new Date(`${dateStr}T00:00:00`);
    return date.toLocaleDateString();
  };

  const hasValidDimensions = includedDimensions.length > 0;
  const hasValidMetrics = includedMetrics.length > 0;

  return (
    <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-md-2 pb-2 border-b border-border dark:border-border-dark gap-4">
      <div className="flex items-center space-x-3">
        <Table className="w-5 h-5 text-brand-primary dark:text-brand-primary-dark mr-2 flex-shrink-0" />
        <h2 className="text-heading-sm font-semibold text-text-primary dark:text-text-primary-dark font-inter">Results</h2>
        {dateRange.startDate && dateRange.endDate && (
          <div className="flex items-center text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
            <Calendar className="w-4 h-4 mr-1" />
            <span>{formatDate(dateRange.startDate)} - {formatDate(dateRange.endDate)}</span>
          </div>
        )}
        {conversionLagEnabled && (
          <span className="px-2 py-1 text-xs bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark rounded font-inter">
            Google Ads: Lag Adjusted
          </span>
        )}
      </div>
      
      {/* Integrated Settings */}
      <div className="flex items-center space-x-4">
        {/* Run Analysis Button */}
        <Button
          onClick={onRunAnalysis}
          disabled={!isClientSelected || !hasValidDimensions || !hasValidMetrics}
          variant="primary"
          leftIcon={<PlayCircle className="w-4 h-4" />}
          className="text-body-sm"
        >
          Run Analysis
        </Button>

        {/* Font Size Selector */}
        <div className="flex items-center space-x-2">
          <Sliders className="w-4 h-4 text-icon-inactive dark:text-icon-inactive" />
          <div className="relative">
            <select
              value={settings.fontSize}
              onChange={(e) => onFontSizeChange(parseInt(e.target.value, 10))}
              className="appearance-none w-20 px-2 py-1 text-body-sm border border-border dark:border-border-dark rounded-md 
                focus:outline-none focus:ring-2 focus:ring-brand-primary dark:focus:ring-brand-primary-dark
                bg-ui-background dark:bg-ui-background-dark text-text-primary dark:text-text-primary-dark font-inter"
            >
              {[10, 12, 14, 16, 18, 20].map((size) => (
                <option key={size} value={size}>
                  {size}px
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 transform -translate-y-1/2 w-4 h-4 text-icon-inactive dark:text-icon-inactive" />
          </div>
        </div>

        {/* Comparison Toggle */}
        <button
          onClick={onToggleComparison}
          className={`flex items-center space-x-1 px-2 py-1 rounded-md text-body-sm transition-colors font-inter ${
            settings.showComparison
              ? 'bg-container-info-muted dark:bg-container-info-muted-dark text-brand-primary dark:text-brand-primary-dark'
              : 'bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark'
          }`}
        >
          {settings.showComparison ? (
            <>
              <Eye className="w-4 h-4" />
              <span>Comparison</span>
            </>
          ) : (
            <>
              <EyeOff className="w-4 h-4" />
              <span>Comparison</span>
            </>
          )}
        </button>

        {/* Week Start Toggle */}
        <button
          onClick={onToggleWeekStart}
          className="flex items-center space-x-1 px-2 py-1 rounded-md text-body-sm transition-colors font-inter bg-container-grey dark:bg-ui-sidebar-dark text-text-primary dark:text-text-primary-dark hover:bg-container-info-muted dark:hover:bg-container-info-muted-dark"
        >
          <span>Week: {settings.weekStartDay === 'sunday' ? 'Sun–Sat' : 'Mon–Sun'}</span>
        </button>

         {/* Export Results Button */}
         <ResultsExportButton 
          rows={rows}
          includedDimensions={includedDimensions}
          includedMetrics={includedMetrics}
          showComparison={settings.showComparison}
        />
      </div>
    </div>
  );
};

export default PivotTableHeader;