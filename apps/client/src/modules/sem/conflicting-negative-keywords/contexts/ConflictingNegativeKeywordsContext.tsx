// apps/client/src/modules/sem/conflicting-negative-keywords/contexts/ConflictingNegativeKeywordsContext.tsx
import React, { createContext, useContext, useReducer, useCallback, ReactNode } from 'react';
import { KeywordConflict } from '@argos/types';
import env from '@/config/env';

interface State {
  rows: KeywordConflict[];
  loading: boolean;
  error: string | null;
}

type Action =
  | { type: 'SET_ROWS'; payload: KeywordConflict[] }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null };

const initialState: State = {
  rows: [],
  loading: false,
  error: null,
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'SET_ROWS':
      return { ...state, rows: action.payload, loading: false, error: null };
    case 'SET_LOADING':
      return { ...state, loading: action.payload, error: null };
    case 'SET_ERROR':
      return { ...state, loading: false, error: action.payload };
    default:
      return state;
  }
}

interface ContextType {
  state: State;
  fetchConflicts: (websiteId: string) => Promise<void>;
}

const ConflictingNegativeKeywordsContext = createContext<ContextType | undefined>(undefined);

export function ConflictingNegativeKeywordsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  const fetchConflicts = useCallback(async (websiteId: string) => {
    dispatch({ type: 'SET_LOADING', payload: true });
    try {
      const res = await fetch(
        `${env.API_URL}/api/sem/conflicting-negatives?websiteId=${encodeURIComponent(websiteId)}`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(`Request failed: ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to load data');
      dispatch({ type: 'SET_ROWS', payload: json.data });
    } catch (err) {
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : 'An error occurred',
      });
    }
  }, []);

  return (
    <ConflictingNegativeKeywordsContext.Provider value={{ state, fetchConflicts }}>
      {children}
    </ConflictingNegativeKeywordsContext.Provider>
  );
}

export function useConflictingNegativeKeywords() {
  const ctx = useContext(ConflictingNegativeKeywordsContext);
  if (!ctx) throw new Error('useConflictingNegativeKeywords must be used within ConflictingNegativeKeywordsProvider');
  return ctx;
}
