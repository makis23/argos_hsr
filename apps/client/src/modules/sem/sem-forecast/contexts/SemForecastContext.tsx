// apps/client/src/modules/sem/sem-forecast/contexts/SemForecastContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useCallback } from 'react';
import { semForecastApiService } from '../services/SemForecastApiService';
import type { ProcessedForecastData } from '@argos/types';

// The state now holds the fully processed data
interface SemForecastState {
  forecastData: ProcessedForecastData[];
  isLoading: boolean;
  error: string | null;
}

// Define the actions our reducer can handle
type SemForecastAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_FORECAST_DATA'; payload: ProcessedForecastData[] };

// Define the initial state
const initialState: SemForecastState = {
  forecastData: [],
  isLoading: false,
  error: null,
};


interface DateRangeOptions {
  historicalRange: string;
  forecastRange: string;
}


// Define the context type
interface SemForecastContextType {
  state: SemForecastState;
  fetchSemForecastData: (
    clientId: string, 
    websiteId: string, 
    dateRangeOptions?: DateRangeOptions,
    modelVersion?: string
  ) => Promise<void>;
}

// Create the context
const SemForecastContext = createContext<SemForecastContextType | undefined>(undefined);

// Reducer function to manage state changes
const SemForecastReducer = (state: SemForecastState, action: SemForecastAction): SemForecastState => {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload, error: null };
    case 'SET_ERROR':
      return { ...state, isLoading: false, error: action.payload };
    case 'SET_FORECAST_DATA':
      return { ...state, isLoading: false, forecastData: action.payload };
    default:
      return state;
  }
};

// Provider component that will wrap our feature
export const SemForecastProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(SemForecastReducer, initialState);

  const fetchSemForecastData = useCallback(async (
    clientId: string, 
    websiteId: string, 
    dateRangeOptions?: DateRangeOptions,
    modelVersion?: string
  ) => {
    if (!clientId || !websiteId) return;
  
    dispatch({ type: 'SET_LOADING', payload: true });
    try {
      // Use the new service method with date range options and model version
      const processedData = await semForecastApiService.getForecastData(
        clientId, 
        websiteId, 
        dateRangeOptions,
        modelVersion
      );
      dispatch({ type: 'SET_FORECAST_DATA', payload: processedData });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'An unknown error occurred' });
    }
  }, []);
  return (
    <SemForecastContext.Provider value={{ state, fetchSemForecastData }}>
      {children}
    </SemForecastContext.Provider>
  );
};

// Custom hook to easily access the context
export const useSemForecast = () => {
  const context = useContext(SemForecastContext);
  if (!context) {
    throw new Error('useSemForecast must be used within a SemForecastProvider');
  }
  return context;
};
