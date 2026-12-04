// apps/client/src/modules/sem/sem-diagnostics/contexts/SemDiagnosticsContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';

interface WaterfallData {
  combinedData: any[];
  currentData: any[];
  comparisonData: any[];
  labels: string[];
  adTypes: string[];
  processedComponents: any;
  metrics: any;
  [key: string]: any;
}

interface SemDiagnosticsState {
  waterfallData: WaterfallData | null;
  availableLabels: {
    google: string[];
    microsoft: string[];
    both: string[];
  };
  selectedLabels: string[];
  platform: 'google' | 'microsoft' | 'both';
  isLoading: boolean;
  error: string | null;
}

type SemDiagnosticsAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_DATA_SUCCESS'; payload: WaterfallData }
  | { type: 'SET_SELECTED_LABELS'; payload: string[] }
  | { type: 'SET_PLATFORM'; payload: 'google' | 'microsoft' | 'both' }
  | { type: 'SET_AVAILABLE_LABELS'; payload: { google: string[]; microsoft: string[]; both: string[] } }
  | { type: 'CLEAR_DATA' };

const initialState: SemDiagnosticsState = {
  waterfallData: null,
  availableLabels: {
    google: [],
    microsoft: [],
    both: []
  },
  selectedLabels: [],
  platform: 'both',
  isLoading: false,
  error: null,
};

function semDiagnosticsReducer(state: SemDiagnosticsState, action: SemDiagnosticsAction): SemDiagnosticsState {
  switch (action.type) {
    case 'SET_LOADING':
      return { 
        ...state, 
        isLoading: action.payload, 
        error: null
      };
      
    case 'SET_ERROR':
      return { 
        ...state, 
        isLoading: false, 
        error: action.payload 
      };
      
    case 'SET_DATA_SUCCESS':
      return {
        ...state,
        isLoading: false,
        error: null,
        waterfallData: action.payload,
      };
      
    case 'SET_SELECTED_LABELS':
      return { 
        ...state, 
        selectedLabels: action.payload 
      };

    case 'SET_PLATFORM':
      let newLabels = state.selectedLabels;
      if (action.payload === 'google') {
        newLabels = state.availableLabels.google;
      } else if (action.payload === 'microsoft') {
        newLabels = state.availableLabels.microsoft;
      } else if (action.payload === 'both') {
        newLabels = state.availableLabels.both;
      }
      
      return { 
        ...state, 
        platform: action.payload,
        selectedLabels: newLabels
      };

    case 'SET_AVAILABLE_LABELS':
      return { 
        ...state, 
        availableLabels: action.payload 
      };
      
    case 'CLEAR_DATA':
      return { 
        ...initialState,
        error: state.error 
      };
      
    default:
      return state;
  }
}

interface SemDiagnosticsContextType {
  state: SemDiagnosticsState;
  dispatch: React.Dispatch<SemDiagnosticsAction>;
}

const SemDiagnosticsContext = createContext<SemDiagnosticsContextType | undefined>(undefined);

export function SemDiagnosticsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(semDiagnosticsReducer, initialState);

  return (
    <SemDiagnosticsContext.Provider value={{ state, dispatch }}>
      {children}
    </SemDiagnosticsContext.Provider>
  );
}

export function useSemDiagnostics() {
  const context = useContext(SemDiagnosticsContext);
  if (context === undefined) {
    throw new Error('useSemDiagnostics must be used within a SemDiagnosticsProvider');
  }
  return context;
}