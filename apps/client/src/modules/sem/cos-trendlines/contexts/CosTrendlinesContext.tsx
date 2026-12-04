// apps/client/src/modules/sem/cos-trendlines/contexts/CosTrendlinesContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';
import { ChartData, LabelDataMap } from '@argos/types';

// Feature-specific state
interface CosTrendlinesState {
  adFormats: string[];
  platform: 'google' | 'microsoft' | 'both';
  rollingAverage: number | null;
  isLoading: boolean;
  error: string | null;
  labelData: LabelDataMap | null;
}

// Initial state with default values
const initialState: CosTrendlinesState = {
  adFormats: ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'],
  platform: 'google',
  rollingAverage: 3,
  isLoading: false,
  error: null,
  labelData: null
};

type CosTrendlinesAction =
  | { type: 'SET_AD_FORMATS'; payload: string[] }
  | { type: 'SET_PLATFORM'; payload: 'google' | 'microsoft' | 'both' }
  | { type: 'SET_ROLLING_AVERAGE'; payload: number | null }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_LABEL_DATA'; payload: LabelDataMap | null };

// Reducer
function cosTrendlinesReducer(state: CosTrendlinesState, action: CosTrendlinesAction): CosTrendlinesState {
  switch (action.type) {
    case 'SET_AD_FORMATS':
      return { ...state, adFormats: action.payload };
    case 'SET_PLATFORM':
      // When platform changes, update ad formats to platform defaults
      let adFormats: string[] = [];
      if (action.payload === 'google') {
        adFormats = ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'];
      } else if (action.payload === 'microsoft') {
        adFormats = ['SHOPPING', 'TEXT/OTHER'];
      } else if (action.payload === 'both') {
        adFormats = ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX', 'TEXT/OTHER'];
      }
      return { ...state, platform: action.payload, adFormats };
    case 'SET_ROLLING_AVERAGE':
      return { ...state, rollingAverage: action.payload };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_LABEL_DATA':
      return { ...state, labelData: action.payload };
    default:
      return state;
  }
}
// Context
interface CosTrendlinesContextType {
  state: CosTrendlinesState;
  dispatch: React.Dispatch<CosTrendlinesAction>;
}

const CosTrendlinesContext = createContext<CosTrendlinesContextType | undefined>(undefined);

// Provider component
interface CosTrendlinesProviderProps {
  children: ReactNode;
}

export const CosTrendlinesProvider: React.FC<CosTrendlinesProviderProps> = ({ children }) => {
  const [state, dispatch] = useReducer(cosTrendlinesReducer, initialState);

  return (
    <CosTrendlinesContext.Provider value={{ state, dispatch }}>
      {children}
    </CosTrendlinesContext.Provider>
  );
};

// Hook to use the context
export const useCosTrendlines = (): CosTrendlinesContextType => {
  const context = useContext(CosTrendlinesContext);
  if (!context) {
    throw new Error('useCosTrendlines must be used within a CosTrendlinesProvider');
  }
  return context;
};