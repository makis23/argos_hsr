// apps/client/src/modules/dev-tools/category-performance/contexts/CategoryPerformanceContext.tsx
import React, { createContext, useContext, useReducer, useCallback, useEffect, ReactNode } from 'react';
import { useBaseFilters } from '@/contexts/BaseFiltersContext';
import { CategoryPerformanceData } from '@argos/types';
import env from '@/config/env';

interface CategoryPerformanceState {
  data: CategoryPerformanceData[];
  isLoading: boolean;
  error: string | null;
}

type CategoryPerformanceAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_DATA'; payload: CategoryPerformanceData[] };

const initialState: CategoryPerformanceState = {
  data: [],
  isLoading: false,
  error: null,
};

const CategoryPerformanceReducer = (
  state: CategoryPerformanceState,
  action: CategoryPerformanceAction
): CategoryPerformanceState => {
  switch (action.type) {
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
    case 'SET_DATA':
      return {
        ...state,
        data: action.payload
      };
    default:
      return state;
  }
};

interface CategoryPerformanceContextType {
  state: CategoryPerformanceState;
  dispatch: React.Dispatch<CategoryPerformanceAction>;
  fetchData: () => Promise<void>;
}

const CategoryPerformanceContext = createContext<CategoryPerformanceContextType | undefined>(undefined);

export const CategoryPerformanceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(CategoryPerformanceReducer, initialState);
  const { state: baseState } = useBaseFilters();

  console.log('[CategoryPerformanceProvider] Render with baseState:', {
    clientId: baseState?.clientId,
    websiteId: baseState?.websiteId,
    startDate: baseState?.startDate,
    endDate: baseState?.endDate,
    hasDateRange: !!baseState?.startDate && !!baseState?.endDate
  });

  const fetchData = useCallback(async () => {
    console.log('[CategoryPerformanceProvider] fetchData called');
    
    if (!baseState?.clientId) {
      console.log('[CategoryPerformanceProvider] No clientId, skipping fetch');
      dispatch({ type: 'SET_ERROR', payload: 'Please select a client' });
      return;
    }

    if (!baseState?.startDate || !baseState?.endDate) {
      console.log('[CategoryPerformanceProvider] No date range, skipping fetch');
      dispatch({ type: 'SET_ERROR', payload: 'Please select a date range' });
      return;
    }

    dispatch({ type: 'SET_ERROR', payload: null });
    
    try {
      console.log('[CategoryPerformanceProvider] Starting API call...');
      dispatch({ type: 'SET_LOADING', payload: true });
      
      const requestBody = {
        clientId: baseState.clientId,
        websiteId: baseState.websiteId === 'ALL' ? null : baseState.websiteId,
        startDate: baseState.startDate,
        endDate: baseState.endDate
      };
      
      console.log('[CategoryPerformanceProvider] Request body:', requestBody);
      
      const response = await fetch(`${env.API_URL}/api/dev-tools/category-performance/data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });
      
      console.log('[CategoryPerformanceProvider] Response status:', response.status);
      
      if (!response.ok) {
        throw new Error(`Failed to fetch data: ${response.status} ${response.statusText}`);
      }
      
      const data = await response.json();
      console.log('[CategoryPerformanceProvider] Response data:', data);
      
      if (data.success) {
        console.log('[CategoryPerformanceProvider] Setting data:', data.data?.length || 0, 'items');
        dispatch({ type: 'SET_DATA', payload: data.data });
      } else {
        throw new Error(data.error || 'Failed to fetch category performance data');
      }
    } catch (error) {
      console.error('[CategoryPerformanceProvider] Error:', error);
      dispatch({
        type: 'SET_ERROR',
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [baseState?.clientId, baseState?.websiteId, baseState?.startDate, baseState?.endDate]);

  useEffect(() => {
    console.log('[CategoryPerformanceProvider] useEffect triggered with dependencies:', {
      clientId: baseState?.clientId,
      websiteId: baseState?.websiteId,
      startDate: baseState?.startDate,
      endDate: baseState?.endDate
    });
    
    if (baseState?.clientId && baseState?.startDate && baseState?.endDate) {
      console.log('[CategoryPerformanceProvider] Conditions met, calling fetchData');
      fetchData();
    } else {
      console.log('[CategoryPerformanceProvider] Conditions not met, not fetching data');
    }
  }, [baseState?.clientId, baseState?.websiteId, baseState?.startDate, baseState?.endDate, fetchData]);

  return (
    <CategoryPerformanceContext.Provider value={{ state, dispatch, fetchData }}>
      {children}
    </CategoryPerformanceContext.Provider>
  );
};

export const useCategoryPerformance = () => {
  const context = useContext(CategoryPerformanceContext);
  if (context === undefined) {
    throw new Error('useCategoryPerformance must be used within a CategoryPerformanceProvider');
  }
  return context;
};