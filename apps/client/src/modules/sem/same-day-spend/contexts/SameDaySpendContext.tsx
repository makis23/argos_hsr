// apps/client/src/modules/sem/same-day-spend/contexts/SameDaySpendContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { SameDayHourlyData, SameDayCampaignData } from '@argos/types';

// Feature-specific state
interface SameDaySpendState {
  platform: 'google' | 'microsoft' | 'both';
  selectedDay: string;
  labels: string[];
  adFormats: string[];
  metric: 'cost' | 'impressions' | 'clicks' | 'cpc' | 'conversions' | 'conversionValue';
  compareTo: 'previous_day' | '2_days_ago' | '3_days_ago' | 'previous_week' | '2_weeks_ago' | 'previous_year' | '2_years_ago';
  isLoading: boolean;
  error: string | null;
  hourlyData: SameDayHourlyData[];
  campaignData: SameDayCampaignData[];
  currentDay: string;
  comparisonDay: string;
  // NEW: Store backend-provided timing info
  isToday: boolean;
  maxCompletedHour: number;
  availableLabels: {
    google: string[];
    microsoft: string[];
    both: string[];
  };
}

// Initial state
const getInitialSelectedDay = () => {
  const nowPacific = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  return `${nowPacific.getFullYear()}-${String(nowPacific.getMonth() + 1).padStart(2, '0')}-${String(nowPacific.getDate()).padStart(2, '0')}`;
};

const initialState: SameDaySpendState = {
  platform: 'google',
  selectedDay: getInitialSelectedDay(),
  labels: [],
  adFormats: [],
  metric: 'cost',
  compareTo: 'previous_year',
  isLoading: false,
  error: null,
  hourlyData: [],
  campaignData: [],
  currentDay: '',
  comparisonDay: '',
  isToday: true, // Default
  maxCompletedHour: 23, // Default
  availableLabels: {
    google: [],
    microsoft: [],
    both: []
  }
};

type SameDaySpendAction =
  | { type: 'SET_PLATFORM'; payload: 'google' | 'microsoft' | 'both' }
  | { type: 'SET_SELECTED_DAY'; payload: string }
  | { type: 'SET_LABELS'; payload: string[] }
  | { type: 'SET_AD_FORMATS'; payload: string[] }
  | { type: 'SET_METRIC'; payload: 'cost' | 'impressions' | 'clicks' | 'cpc' | 'conversions' | 'conversionValue' }
  | { type: 'SET_COMPARE_TO'; payload: 'previous_day' | '2_days_ago' | '3_days_ago' | 'previous_week' | '2_weeks_ago' | 'previous_year' | '2_years_ago' }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_HOURLY_DATA'; payload: SameDayHourlyData[] }
  | { type: 'SET_CAMPAIGN_DATA'; payload: SameDayCampaignData[] }
  | { type: 'SET_CURRENT_DAY'; payload: string }
  | { type: 'SET_COMPARISON_DAY'; payload: string }
  | { type: 'SET_TIMING_INFO'; payload: { isToday: boolean; maxCompletedHour: number } } // NEW ACTION
  | { type: 'SET_AVAILABLE_LABELS'; payload: { google: string[]; microsoft: string[]; both: string[] } };

// Reducer
function sameDaySpendReducer(state: SameDaySpendState, action: SameDaySpendAction): SameDaySpendState {
  switch (action.type) {
    case 'SET_PLATFORM':
      // Get the appropriate labels for the new platform
      let newLabels = state.labels;
      if (action.payload === 'google') {
        newLabels = state.availableLabels.google;
      } else if (action.payload === 'microsoft') {
        newLabels = state.availableLabels.microsoft;
      } else if (action.payload === 'both') {
        newLabels = state.availableLabels.both;
      }

      // Get the appropriate ad formats for the new platform
      let adFormats: string[] = [];
      if (action.payload === 'google') {
        adFormats = ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'];
      } else if (action.payload === 'microsoft') {
        adFormats = ['SHOPPING', 'TEXT/OTHER'];
      } else if (action.payload === 'both') {
        adFormats = ['SHOPPING_GOOGLE', 'SHOPPING_MICROSOFT', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX', 'TEXT/OTHER'];
      }
      
      return { 
        ...state, 
        platform: action.payload, 
        labels: newLabels,
        adFormats 
      };
    case 'SET_SELECTED_DAY':
      return { ...state, selectedDay: action.payload };
    case 'SET_LABELS':
      return { ...state, labels: action.payload };
    case 'SET_AD_FORMATS':
      return { ...state, adFormats: action.payload };
    case 'SET_METRIC':
      return { ...state, metric: action.payload };
    case 'SET_COMPARE_TO':
      return { ...state, compareTo: action.payload };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_HOURLY_DATA':
      return { ...state, hourlyData: action.payload };
    case 'SET_CAMPAIGN_DATA':
      return { ...state, campaignData: action.payload };
    case 'SET_CURRENT_DAY':
      return { ...state, currentDay: action.payload };
    case 'SET_COMPARISON_DAY':
      return { ...state, comparisonDay: action.payload };
    case 'SET_TIMING_INFO': // Handle the new action
      return { 
        ...state, 
        isToday: action.payload.isToday, 
        maxCompletedHour: action.payload.maxCompletedHour 
      };
    case 'SET_AVAILABLE_LABELS':
      return { ...state, availableLabels: action.payload };
    default:
      return state;
  }
}

// Context
interface SameDaySpendContextType {
  state: SameDaySpendState;
  dispatch: React.Dispatch<SameDaySpendAction>;
}

const SameDaySpendContext = createContext<SameDaySpendContextType | undefined>(undefined);

// Provider
interface SameDaySpendProviderProps {
  children: ReactNode;
}

export const SameDaySpendProvider: React.FC<SameDaySpendProviderProps> = ({ children }) => {
  const [state, dispatch] = useReducer(sameDaySpendReducer, initialState);

  return (
    <SameDaySpendContext.Provider value={{ state, dispatch }}>
      {children}
    </SameDaySpendContext.Provider>
  );
};

// Custom hook
export const useSameDaySpend = () => {
  const context = useContext(SameDaySpendContext);
  if (context === undefined) {
    throw new Error('useSameDaySpend must be used within a SameDaySpendProvider');
  }
  return context;
};