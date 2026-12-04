// apps/client/src/modules/sem/gmc-differential/contexts/GMCDifferentialContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useCallback, useEffect } from 'react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { GMCDifferentialDataPoint, GMCFilters, CompareDataOption, BreakdownDimension } from '@argos/types';
import env from '@/config/env';

interface GMCDifferentialState {
  filters: GMCFilters;
  chartData: GMCDifferentialDataPoint[];
  isLoading: boolean;
  error: string | null;
}

type GMCDifferentialAction =
  | { type: 'SET_CURRENT_DATE'; payload: string }
  | { type: 'SET_COMPARISON_DATE'; payload: string }
  | { type: 'SET_COMPARE_DATA_OPTION'; payload: CompareDataOption }
  | { type: 'SET_BREAKDOWN_DIMENSION'; payload: BreakdownDimension }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_CHART_DATA'; payload: GMCDifferentialDataPoint[] };



  // Format date to YYYY-MM-DD format (needed for BigQuery queries)
const formatDateForBigQuery = (date: Date): string => {
  // Create date in YYYY-MM-DD format for BigQuery queries
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};


// Get current date and subtract one day (matching R's default: today - 1)
const getCurrentDate = () => {
  // Use current date without any adjustments
  const today = new Date();
  return formatDateForBigQuery(today);
};


// Get date 30 days before current
const get30DaysAgoDate = () => {
  const date = new Date();
  date.setDate(date.getDate() - 30);
  return formatDateForBigQuery(date);
};

const initialState: GMCDifferentialState = {
  filters: {
    currentDate: getCurrentDate()!,
    comparisonDate: get30DaysAgoDate()!,
    compareDataOption: 'In Stock Items', // Default matching R
    breakdownDimension: 'brand' // Default matching R
  },
  chartData: [],
  isLoading: false,
  error: null
};

const GMCDifferentialReducer = (state: GMCDifferentialState, action: GMCDifferentialAction): GMCDifferentialState => {
  switch (action.type) {
    case 'SET_CURRENT_DATE':
      return {
        ...state,
        filters: {
          ...state.filters,
          currentDate: action.payload
        }
      };
    case 'SET_COMPARISON_DATE':
      return {
        ...state,
        filters: {
          ...state.filters,
          comparisonDate: action.payload
        }
      };
    case 'SET_COMPARE_DATA_OPTION':
      return {
        ...state,
        filters: {
          ...state.filters,
          compareDataOption: action.payload
        }
      };
    case 'SET_BREAKDOWN_DIMENSION':
      return {
        ...state,
        filters: {
          ...state.filters,
          breakdownDimension: action.payload
        }
      };
    case 'SET_LOADING':
      return {
        ...state,
        isLoading: action.payload
      };
    case 'SET_ERROR':
      return {
        ...state,
        error: action.payload
      };
    case 'SET_CHART_DATA':
      return {
        ...state,
        chartData: action.payload
      };
    default:
      return state;
  }
};

interface GMCDifferentialContextType {
  state: GMCDifferentialState;
  dispatch: React.Dispatch<GMCDifferentialAction>;
  fetchChartData: () => Promise<void>;
}

const GMCDifferentialContext = createContext<GMCDifferentialContextType | undefined>(undefined);

export const GMCDifferentialProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(GMCDifferentialReducer, initialState);
  const { state: baseState } = useBaseFilters();

  const fetchChartData = useCallback(async () => {
    // Check if client is selected
    if (!baseState.clientId) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select a client' });
      return;
    }
  
    // Reset error
    dispatch({ type: 'SET_ERROR', payload: null });
    
    try {
      dispatch({ type: 'SET_LOADING', payload: true });
      
      // Log the exact dates being sent to the server
      console.log(`Fetching data with dates: currentDate=${state.filters.currentDate}, comparisonDate=${state.filters.comparisonDate}`);
      
      // Prepare request body
      const requestBody = {
        clientId: baseState.clientId,
        websiteId: baseState.websiteId === 'ALL' ? null : baseState.websiteId,
        currentDate: state.filters.currentDate,
        comparisonDate: state.filters.comparisonDate,
        compareDataOption: state.filters.compareDataOption,
        breakdownDimension: state.filters.breakdownDimension
      };
      
      // Make API call
      const response = await fetch(`${env.API_URL}/api/sem/gmc-differential/data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });
      
      if (!response.ok) {
        throw new Error(`Failed to fetch data: ${response.status} ${response.statusText}`);
      }
      
      const data = await response.json();
      
      if (data.success) {
        dispatch({ type: 'SET_CHART_DATA', payload: data.data });
      } else {
        throw new Error(data.error || 'Failed to fetch GMC differential data');
      }
    } catch (error) {
      dispatch({
        type: 'SET_ERROR',
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
      console.error('Error fetching GMC differential data:', error);
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [baseState.clientId, baseState.websiteId, state.filters]);


  // Fetch data when filters change
  useEffect(() => {
    if (baseState.clientId) {
      fetchChartData();
    }
  }, [
    baseState.clientId,
    baseState.websiteId,
    state.filters.currentDate,
    state.filters.comparisonDate,
    state.filters.compareDataOption,
    state.filters.breakdownDimension,
    fetchChartData
  ]);

  return (
    <GMCDifferentialContext.Provider value={{ state, dispatch, fetchChartData }}>
      {children}
    </GMCDifferentialContext.Provider>
  );
};

export const useGMCDifferential = () => {
  const context = useContext(GMCDifferentialContext);
  if (context === undefined) {
    throw new Error('useGMCDifferential must be used within a GMCDifferentialProvider');
  }
  return context;
};