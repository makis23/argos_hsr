// apps/client/src/modules/sem/metrics-vitals/contexts/MetricsVitalsContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { ChartData, SeriesData, ViewMode } from '@argos/types';

interface MetricsVitalsState {
  metrics: string[];
  labels: string[];
  adFormats: string[];
  platform: 'google' | 'microsoft' | 'both';
  rollingAverage: number | null;
  viewMode: ViewMode;
  useLag: boolean;
  isLoading: boolean;
  error: string | null;
  chartData: ChartData | null;
  multiSeriesData: SeriesData[] | null;
  availableLabels: {
    google: string[];
    microsoft: string[];
    both: string[];
  };
}

const initialState: MetricsVitalsState = {
  metrics: ['clicks', 'cost', 'convRate', 'cpc'],
  labels: [],
  adFormats: [],
  platform: 'google',
  rollingAverage: null,
  viewMode: 'aggregate',
  useLag: false,
  isLoading: false,
  error: null,
  chartData: null,
  multiSeriesData: null,
  availableLabels: {
    google: [],
    microsoft: [],
    both: []
  }
};

type MetricsVitalsAction =
  | { type: 'SET_METRICS'; payload: string[] }
  | { type: 'SET_LABELS'; payload: string[] }
  | { type: 'SET_AD_FORMATS'; payload: string[] }
  | { type: 'SET_PLATFORM'; payload: 'google' | 'microsoft' | 'both' }
  | { type: 'SET_ROLLING_AVERAGE'; payload: number | null }
  | { type: 'SET_VIEW_MODE'; payload: ViewMode }
  | { type: 'SET_USE_LAG'; payload: boolean }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_CHART_DATA'; payload: ChartData | null }
  | { type: 'SET_MULTI_SERIES_DATA'; payload: SeriesData[] | null }
  | { type: 'SET_AVAILABLE_LABELS'; payload: { google: string[]; microsoft: string[]; both: string[] } };

function metricsVitalsReducer(state: MetricsVitalsState, action: MetricsVitalsAction): MetricsVitalsState {
  switch (action.type) {
    case 'SET_METRICS':
      return { ...state, metrics: action.payload };
    case 'SET_LABELS':
      return { ...state, labels: action.payload };
    case 'SET_AD_FORMATS':
      return { ...state, adFormats: action.payload };
    case 'SET_PLATFORM': {
      let newLabels = state.labels;
      if (action.payload === 'google') {
        newLabels = state.availableLabels.google;
      } else if (action.payload === 'microsoft') {
        newLabels = state.availableLabels.microsoft;
      } else if (action.payload === 'both') {
        newLabels = state.availableLabels.both;
      }

      let adFormats: string[] = [];
      if (action.payload === 'google') {
        adFormats = ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'];
      } else if (action.payload === 'microsoft') {
        adFormats = ['SHOPPING', 'TEXT/OTHER'];
      } else if (action.payload === 'both') {
        adFormats = ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX', 'TEXT/OTHER'];
      }

      return {
        ...state,
        platform: action.payload,
        labels: newLabels,
        adFormats
      };
    }
    case 'SET_ROLLING_AVERAGE':
      return { ...state, rollingAverage: action.payload };
    case 'SET_VIEW_MODE':
      return { ...state, viewMode: action.payload };
    case 'SET_USE_LAG':
      return { ...state, useLag: action.payload };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_CHART_DATA':
      return { ...state, chartData: action.payload };
    case 'SET_MULTI_SERIES_DATA':
      return { ...state, multiSeriesData: action.payload };
    case 'SET_AVAILABLE_LABELS':
      return { ...state, availableLabels: action.payload };
    default:
      return state;
  }
}

interface MetricsVitalsContextType {
  state: MetricsVitalsState;
  dispatch: React.Dispatch<MetricsVitalsAction>;
}

const MetricsVitalsContext = createContext<MetricsVitalsContextType | undefined>(undefined);

interface MetricsVitalsProviderProps {
  children: ReactNode;
}

export const MetricsVitalsProvider: React.FC<MetricsVitalsProviderProps> = ({ children }) => {
  const [state, dispatch] = useReducer(metricsVitalsReducer, initialState);

  return (
    <MetricsVitalsContext.Provider value={{ state, dispatch }}>
      {children}
    </MetricsVitalsContext.Provider>
  );
};

export const useMetricsVitals = () => {
  const context = useContext(MetricsVitalsContext);
  if (context === undefined) {
    throw new Error('useMetricsVitals must be used within a MetricsVitalsProvider');
  }
  return context;
};
