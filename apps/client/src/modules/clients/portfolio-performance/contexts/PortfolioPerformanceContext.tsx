// apps/client/src/modules/clients/portfolio-performance/contexts/PortfolioPerformanceContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { PortfolioFilters, PortfolioChartData, PortfolioViewLevel, PortfolioMetric, PortfolioCalculation, PortfolioDataSource, SourceMediumFilter } from '@argos/types';

// Feature-specific state
interface PortfolioPerformanceState {
  filters: PortfolioFilters;

  appliedFilters: PortfolioFilters | null; 
  chartData: PortfolioChartData | null;

  comparisonDateRange: { startDate: string; endDate: string } | null;
  isLoading: boolean;
  error: string | null;
  shouldFetch: boolean;
  conversionLagEnabled: boolean;
}

const CONVERSION_METRICS: string[] = ['conversions', 'convValue'];

// Get date 30 days ago in YYYY-MM-DD format
const getThirtyDaysAgoFormatted = (): string => {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const year = thirtyDaysAgo.getFullYear();
  const month = String(thirtyDaysAgo.getMonth() + 1).padStart(2, '0');
  const day = String(thirtyDaysAgo.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Get yesterday's date in YYYY-MM-DD format
const getYesterdayFormatted = (): string => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const year = yesterday.getFullYear();
  const month = String(yesterday.getMonth() + 1).padStart(2, '0');
  const day = String(yesterday.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Initial state with default values
const initialState: PortfolioPerformanceState = {
  filters: {
    viewLevel: 'client',
    metric: 'revenue',
    calculation: 'percentChange',
    dataSource: 'googleAds',
    startDate: getThirtyDaysAgoFormatted(),
    endDate: getYesterdayFormatted(),
    comparison: 'year'
  },
  appliedFilters: null, // Initially null
  chartData: null,
  comparisonDateRange: null,
  isLoading: false,
  error: null,
  shouldFetch: false,
  conversionLagEnabled: false
};

type PortfolioPerformanceAction =
  | { type: 'SET_VIEW_LEVEL'; payload: PortfolioViewLevel }
  | { type: 'SET_METRIC'; payload: PortfolioMetric }
  | { type: 'SET_CALCULATION'; payload: PortfolioCalculation }
  | { type: 'SET_DATA_SOURCE'; payload: PortfolioDataSource }
  | { type: 'SET_DATE_RANGE'; payload: { startDate: string; endDate: string } }
  | { type: 'SET_COMPARISON'; payload: string }
  | { type: 'SET_SOURCE_MEDIUM_FILTER'; payload: SourceMediumFilter | undefined }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_CHART_DATA'; payload: PortfolioChartData | null }
  | { type: 'SET_APPLIED_FILTERS'; payload: PortfolioFilters }
  | { type: 'SET_COMPARISON_DATE_RANGE'; payload: { startDate: string; endDate: string } | null }
  | { type: 'SET_SHOULD_FETCH'; payload: boolean }
  | { type: 'SET_CONVERSION_LAG_ENABLED'; payload: boolean };

// Helper object to reset result-related state properties
// We use this in every filter change case to ensure the chart clears immediately
const clearResultsState = {
  appliedFilters: null,
  chartData: null,
  comparisonDateRange: null,
  error: null
};

// Reducer
function portfolioPerformanceReducer(state: PortfolioPerformanceState, action: PortfolioPerformanceAction): PortfolioPerformanceState {
  switch (action.type) {
    case 'SET_VIEW_LEVEL':
      return { 
        ...state, 
        ...clearResultsState,
        filters: { ...state.filters, viewLevel: action.payload } 
      };
    case 'SET_METRIC':
      return {
        ...state,
        ...clearResultsState,
        conversionLagEnabled: CONVERSION_METRICS.includes(action.payload) ? state.conversionLagEnabled : false,
        filters: { ...state.filters, metric: action.payload }
      };
    case 'SET_CALCULATION':
      return { 
        ...state, 
        ...clearResultsState,
        filters: { ...state.filters, calculation: action.payload } 
      };
    case 'SET_DATA_SOURCE':
      return {
        ...state,
        ...clearResultsState,
        conversionLagEnabled: false,
        filters: {
          ...state.filters,
          dataSource: action.payload,
          sourceMediumFilter: undefined
        }
      };
    case 'SET_DATE_RANGE':
      return { 
        ...state, 
        ...clearResultsState,
        filters: { 
          ...state.filters, 
          startDate: action.payload.startDate, 
          endDate: action.payload.endDate 
        } 
      };
    case 'SET_COMPARISON':
      return {
        ...state,
        ...clearResultsState,
        filters: { ...state.filters, comparison: action.payload }
      };
    case 'SET_SOURCE_MEDIUM_FILTER':
      return {
        ...state,
        ...clearResultsState,
        filters: { ...state.filters, sourceMediumFilter: action.payload }
      };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_CHART_DATA':
      return { ...state, chartData: action.payload };
    case 'SET_APPLIED_FILTERS':
      return { ...state, appliedFilters: action.payload };
    case 'SET_COMPARISON_DATE_RANGE':
      return { ...state, comparisonDateRange: action.payload };
    case 'SET_SHOULD_FETCH':
      return { ...state, shouldFetch: action.payload };
    case 'SET_CONVERSION_LAG_ENABLED':
      return { ...state, conversionLagEnabled: action.payload };
    default:
      return state;
  }
}

// Context type
interface PortfolioPerformanceContextType {
  state: PortfolioPerformanceState;
  dispatch: React.Dispatch<PortfolioPerformanceAction>;
}

// Create context
const PortfolioPerformanceContext = createContext<PortfolioPerformanceContextType | undefined>(undefined);

// Provider component
export function PortfolioPerformanceProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(portfolioPerformanceReducer, initialState);
  
  return (
    <PortfolioPerformanceContext.Provider value={{ state, dispatch }}>
      {children}
    </PortfolioPerformanceContext.Provider>
  );
}

// Hook for using this context
export function usePortfolioPerformance() {
  const context = useContext(PortfolioPerformanceContext);
  if (!context) {
    throw new Error('usePortfolioPerformance must be used within a PortfolioPerformanceProvider');
  }
  return context;
}