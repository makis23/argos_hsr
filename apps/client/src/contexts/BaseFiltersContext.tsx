// apps/client/src/contexts/BaseFiltersContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useEffect } from 'react';
import type { BaseFilterState } from '@argos/types';


// Initial state
const initialState: BaseFilterState = {
  clientId: '',
  websiteId: '',
  startDate: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!, // 31 days ago (30 days + yesterday)
  endDate: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!, // yesterday
  comparison: 'year',
  labelsCache: {},
  isLoadingLabels: false,
};

// Action types
type BaseFilterAction =
  | { type: 'SET_CLIENT'; payload: string }
  | { type: 'SET_WEBSITE'; payload: string }
  | { type: 'SET_DATE_RANGE'; payload: { startDate: string; endDate: string } }
  | { type: 'SET_COMPARISON'; payload: string }
  | { type: 'RESET_FILTERS' }
  | { type: 'LOAD_PERSISTED_CLIENT'; payload: string }
  | { type: 'LOAD_PERSISTED_WEBSITE'; payload: string }
  | { type: 'LOAD_PERSISTED_DATE_RANGE'; payload: { startDate: string; endDate: string } }
  | { type: 'SET_LABELS_CACHE'; payload: { key: string; labels: { google: string[]; microsoft: string[]; both: string[] } } }
  | { type: 'SET_LOADING_LABELS'; payload: boolean };

// Reducer
function baseFilterReducer(state: BaseFilterState, action: BaseFilterAction): BaseFilterState {
  switch (action.type) {
    case 'SET_CLIENT':
      return {
        ...state,
        clientId: action.payload,
        websiteId: '' // Reset website when client changes
      };
    case 'SET_WEBSITE':
      return {
        ...state,
        websiteId: action.payload
      };
    case 'SET_DATE_RANGE':
      return {
        ...state,
        startDate: action.payload.startDate,
        endDate: action.payload.endDate
      };
    case 'SET_COMPARISON':
      return {
        ...state,
        comparison: action.payload
      };
    case 'RESET_FILTERS':
      return initialState;
    case 'LOAD_PERSISTED_CLIENT':
      return {
        ...state,
        clientId: action.payload
      };
    case 'LOAD_PERSISTED_WEBSITE':
      return {
        ...state,
        websiteId: action.payload
      };
    case 'LOAD_PERSISTED_DATE_RANGE':
      return {
        ...state,
        startDate: action.payload.startDate,
        endDate: action.payload.endDate
      };
    case 'SET_LABELS_CACHE':
      return {
        ...state,
        labelsCache: {
          ...state.labelsCache,
          [action.payload.key]: {
            ...action.payload.labels,
            timestamp: Date.now()
          }
        }
      };
    case 'SET_LOADING_LABELS':
      return {
        ...state,
        isLoadingLabels: action.payload
      };
    default:
      return state;
  }
}

// Create context
interface BaseFiltersContextType {
  state: BaseFilterState;
  dispatch: React.Dispatch<BaseFilterAction>;
  getLabels: (clientId: string, websiteId: string) => { google: string[]; microsoft: string[]; both: string[] } | null;
}

const BaseFiltersContext = createContext<BaseFiltersContextType | undefined>(undefined);

// Provider component
export function BaseFiltersProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(baseFilterReducer, initialState);

  // Load persisted values on mount
  useEffect(() => {
    const persistedClientId = localStorage.getItem('argos-selected-client');
    if (persistedClientId) {
      dispatch({ type: 'LOAD_PERSISTED_CLIENT', payload: persistedClientId });
    }

    const persistedWebsiteId = localStorage.getItem('argos-selected-website');
    if (persistedWebsiteId) {
      dispatch({ type: 'LOAD_PERSISTED_WEBSITE', payload: persistedWebsiteId });
    }

    const persistedStartDate = localStorage.getItem('argos-selected-start-date');
    const persistedEndDate = localStorage.getItem('argos-selected-end-date');
    if (persistedStartDate && persistedEndDate) {
      dispatch({ 
        type: 'LOAD_PERSISTED_DATE_RANGE', 
        payload: { 
          startDate: persistedStartDate, 
          endDate: persistedEndDate 
        } 
      });
    }
  }, []);

  // Persist client selection when it changes
  useEffect(() => {
    if (state.clientId) {
      localStorage.setItem('argos-selected-client', state.clientId);
    } else {
      localStorage.removeItem('argos-selected-client');
    }
  }, [state.clientId]);

  // Persist website selection when it changes
  useEffect(() => {
    if (state.websiteId) {
      localStorage.setItem('argos-selected-website', state.websiteId);
    } else {
      localStorage.removeItem('argos-selected-website');
    }
  }, [state.websiteId]);

  // Persist date range when it changes
  useEffect(() => {
    if (state.startDate && state.endDate) {
      localStorage.setItem('argos-selected-start-date', state.startDate);
      localStorage.setItem('argos-selected-end-date', state.endDate);
    }
  }, [state.startDate, state.endDate]);

  // Helper function to get labels from cache
  const getLabels = (clientId: string, websiteId: string) => {
    const key = `${clientId}-${websiteId}`;
    const cached = state.labelsCache[key];
    
    if (!cached) return null;
    
    const CACHE_DURATION = 25 * 60 * 1000;
    const isExpired = Date.now() - cached.timestamp > CACHE_DURATION;
    
    if (isExpired) return null;
    
    return {
      google: cached.google,
      microsoft: cached.microsoft,
      both: cached.both
    };
  };

  return (
    <BaseFiltersContext.Provider value={{ state, dispatch, getLabels }}>
      {children}
    </BaseFiltersContext.Provider>
  );
}

// Custom hook for using the context
export function useBaseFilters() {
  const context = useContext(BaseFiltersContext);
  if (context === undefined) {
    throw new Error('useBaseFilters must be used within a BaseFiltersProvider');
  }
  return context;
}