// apps/client/src/modules/sem/gmc-differential/components/GMCFiltersPanel.tsx
import React from 'react';
import SingleDateSelector from './SingleDateSelector';
import CompareDataSelector from './CompareDataSelector';
import BreakdownSelector from './BreakdownSelector';
import { CompareDataOption, BreakdownDimension } from '@argos/types';
import { useGMCDifferential } from '../contexts/GMCDifferentialContext';

interface GMCFiltersPanelProps {
  className?: string;
}

const GMCFiltersPanel: React.FC<GMCFiltersPanelProps> = ({ 
  className = '' 
}) => {
  const { state, dispatch } = useGMCDifferential();
  const { filters } = state;

  // Handle date changes
  const handleCurrentDateChange = (date: string) => {
    dispatch({ type: 'SET_CURRENT_DATE', payload: date });
  };

  const handleComparisonDateChange = (date: string) => {
    dispatch({ type: 'SET_COMPARISON_DATE', payload: date });
  };

  // Handle compare data option change
  const handleCompareDataOptionChange = (option: CompareDataOption) => {
    dispatch({ type: 'SET_COMPARE_DATA_OPTION', payload: option });
  };

  // Handle breakdown dimension change
  const handleBreakdownDimensionChange = (dimension: BreakdownDimension) => {
    dispatch({ type: 'SET_BREAKDOWN_DIMENSION', payload: dimension });
  };

  return (
    <div className={`bg-white dark:bg-gray-800 rounded-lg shadow-sm mb-6 p-6 ${className}`}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <SingleDateSelector
          label="Select a day"
          value={filters.currentDate}
          onChange={handleCurrentDateChange}
        />
        <SingleDateSelector
          label="Compare to"
          value={filters.comparisonDate}
          onChange={handleComparisonDateChange}
        />
        <CompareDataSelector
          value={filters.compareDataOption}
          onChange={handleCompareDataOptionChange}
        />
        <BreakdownSelector
          value={filters.breakdownDimension}
          onChange={handleBreakdownDimensionChange}
        />
      </div>
    </div>
  );
};

export default GMCFiltersPanel;