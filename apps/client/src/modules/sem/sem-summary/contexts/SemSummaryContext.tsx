// apps/client/src/modules/sem/sem-summary/contexts/SemSummaryContext.tsx
import React, { createContext, useContext, useReducer, ReactNode } from 'react';

interface SemSummaryState {
  useLag: boolean;
  googleData: any[];
  microsoftData: any[];
  isLoading: boolean;
  error: string | null;
  lastFetchParams: string;
}

type SemSummaryAction = 
  | { type: 'SET_USE_LAG'; payload: boolean }
  | { type: 'SET_GOOGLE_DATA'; payload: any[] }
  | { type: 'SET_MICROSOFT_DATA'; payload: any[] }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_LAST_FETCH_PARAMS'; payload: string }
  | { type: 'CLEAR_DATA' };

const initialState: SemSummaryState = {
  useLag: false,
  googleData: [],
  microsoftData: [],
  isLoading: false,
  error: null,
  lastFetchParams: ''
};

function semSummaryReducer(state: SemSummaryState, action: SemSummaryAction): SemSummaryState {
  switch (action.type) {
    case 'SET_USE_LAG':
      return { ...state, useLag: action.payload };
    case 'SET_GOOGLE_DATA':
      return { ...state, googleData: action.payload };
    case 'SET_MICROSOFT_DATA':
      return { ...state, microsoftData: action.payload };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_LAST_FETCH_PARAMS':
      return { ...state, lastFetchParams: action.payload };
    case 'CLEAR_DATA':
      return { ...state, googleData: [], microsoftData: [], error: null };
    default:
      return state;
  }
}

interface SemSummaryContextType {
  state: SemSummaryState;
  dispatch: React.Dispatch<SemSummaryAction>;
}

const SemSummaryContext = createContext<SemSummaryContextType | undefined>(undefined);

export function SemSummaryProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(semSummaryReducer, initialState);

  return (
    <SemSummaryContext.Provider value={{ state, dispatch }}>
      {children}
    </SemSummaryContext.Provider>
  );
}

export function useSemSummary() {
  const context = useContext(SemSummaryContext);
  if (context === undefined) {
    throw new Error('useSemSummary must be used within a SemSummaryProvider');
  }
  return context;
}