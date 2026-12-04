// apps/client/src/modules/sem/reality-check/contexts/RealityCheckContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useCallback } from 'react';
import { OverspendTier, CampaignData, DailyOverspend, RealityCheckResponse } from '@argos/types';
import env from '@/config/env';

// Feature-specific state
interface RealityCheckState {
  tierData: OverspendTier[];
  campaignData: CampaignData[];
  dailyTrend: DailyOverspend[];
  selectedTier: OverspendTier | null;
  expandedCards: Set<string>;
  isLoading: boolean;
  progress: number;
  error: string | null;
}

// Initial state with default values
const initialState: RealityCheckState = {
  tierData: [],
  campaignData: [],
  dailyTrend: [],
  selectedTier: null,
  expandedCards: new Set(),
  isLoading: false,
  progress: 0,
  error: null
};

type RealityCheckAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_PROGRESS'; payload: number }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_DATA'; payload: RealityCheckResponse }
  | { type: 'SELECT_TIER'; payload: OverspendTier | null }
  | { type: 'TOGGLE_EXPAND_TIER'; payload: string };

// Reducer
function realityCheckReducer(state: RealityCheckState, action: RealityCheckAction): RealityCheckState {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_PROGRESS':
      return { ...state, progress: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_DATA':
      return { 
        ...state, 
        tierData: action.payload.tierData,
        campaignData: action.payload.campaignData,
        dailyTrend: action.payload.dailyTrend,
        selectedTier: action.payload.tierData.length > 0 ? action.payload.tierData[0]! : null,
        expandedCards: new Set(
          action.payload.tierData.length > 0 
            ? [`${action.payload.tierData[0]!.website}|${action.payload.tierData[0]!.channel}|${action.payload.tierData[0]!.tier}`]
            : []
        )
      };
    case 'SELECT_TIER':
      return { ...state, selectedTier: action.payload };
    case 'TOGGLE_EXPAND_TIER': {
      const newExpandedCards = new Set(state.expandedCards);
      if (newExpandedCards.has(action.payload)) {
        newExpandedCards.delete(action.payload);
      } else {
        newExpandedCards.add(action.payload);
      }
      return { ...state, expandedCards: newExpandedCards };
    }
    default:
      return state;
  }
}

// Context type
interface RealityCheckContextType {
  state: RealityCheckState;
  dispatch: React.Dispatch<RealityCheckAction>;
  fetchRealityCheckData: (clientId: string, websiteId?: string) => Promise<void>;
  selectTier: (tier: OverspendTier) => void;
  toggleExpandTier: (tierKey: string) => void;
  isTierExpanded: (tierKey: string) => boolean;
}

// Create context
const RealityCheckContext = createContext<RealityCheckContextType | undefined>(undefined);

// Provider component
export function RealityCheckProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(realityCheckReducer, initialState);

  // Generate a key for a tier
  const getTierKey = (tier: OverspendTier): string => {
    return `${tier.website}|${tier.channel}|${tier.tier}`;
  };

  // Poll for progress updates
  const pollProgress = useCallback(async (requestId: string): Promise<void> => {
    try {
      const response = await fetch(`${env.API_URL}/api/sem/reality-check/progress/${requestId}`, {
        credentials: 'include'
      });
      
      if (!response.ok) {
        throw new Error('Failed to fetch progress');
      }
      
      const result = await response.json();
      
      if (result.success) {
        dispatch({ type: 'SET_PROGRESS', payload: result.progress });
        
        // If progress is -1, there was an error
        if (result.progress === -1) {
          dispatch({ type: 'SET_LOADING', payload: false });
          dispatch({ type: 'SET_ERROR', payload: result.error || 'Processing failed' });
          return;
        }
        
        // If progress is 100 and we have data, we're done
        if (result.progress === 100 && result.data) {
          dispatch({ type: 'SET_DATA', payload: result.data });
          dispatch({ type: 'SET_LOADING', payload: false });
          return;
        }
        
        // Continue polling if not complete
        if (result.progress < 100) {
          setTimeout(() => pollProgress(requestId), 500);
        }
      }
    } catch (error) {
      console.error('[Reality Check] Progress polling error:', error);
      dispatch({ type: 'SET_LOADING', payload: false });
      dispatch({ 
        type: 'SET_ERROR', 
        payload: error instanceof Error ? error.message : 'Failed to fetch progress' 
      });
    }
  }, []);

  // Fetch reality check data from API
  const fetchRealityCheckData = useCallback(async (clientId: string, websiteId?: string) => {
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_PROGRESS', payload: 0 });
    dispatch({ type: 'SET_ERROR', payload: null });
  
    try {
      const response = await fetch(`${env.API_URL}/api/sem/reality-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId,
          websiteId
        }),
      });
  
      if (!response.ok) {
        throw new Error(`Failed to fetch reality check data: ${response.status} ${response.statusText}`);
      }
  
      const result = await response.json();
  
      if (result.success && result.requestId) {
        // Start polling for progress
        pollProgress(result.requestId);
      } else {
        throw new Error(result.error || 'Failed to initiate data fetch');
      }
    } catch (error) {
      console.error('Error fetching reality check data:', error);
      dispatch({ type: 'SET_LOADING', payload: false });
      dispatch({ 
        type: 'SET_ERROR', 
        payload: error instanceof Error ? error.message : 'An error occurred while fetching data' 
      });
    }
  }, [pollProgress]);

  // Select a tier to display details
  const selectTier = useCallback((tier: OverspendTier) => {
    dispatch({ type: 'SELECT_TIER', payload: tier });
    dispatch({ type: 'TOGGLE_EXPAND_TIER', payload: getTierKey(tier) });
  }, []);

  // Toggle the expanded state of a tier card
  const toggleExpandTier = useCallback((tierKey: string) => {
    dispatch({ type: 'TOGGLE_EXPAND_TIER', payload: tierKey });
  }, []);

  // Check if a tier is expanded
  const isTierExpanded = useCallback((tierKey: string): boolean => {
    return state.expandedCards.has(tierKey);
  }, [state.expandedCards]);

  return (
    <RealityCheckContext.Provider value={{ 
      state, 
      dispatch, 
      fetchRealityCheckData, 
      selectTier,
      toggleExpandTier,
      isTierExpanded
    }}>
      {children}
    </RealityCheckContext.Provider>
  );
}

// Hook for using this context
export function useRealityCheck() {
  const context = useContext(RealityCheckContext);
  if (!context) {
    throw new Error('useRealityCheck must be used within a RealityCheckProvider');
  }
  return context;
}