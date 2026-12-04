// apps/client/src/modules/dev-tools/ab-testing/contexts/AbTestingContext.tsx
import React, { createContext, useContext, useReducer, ReactNode, useCallback } from 'react';
import env from '@/config/env';
import type { AbTestingPayload, AcquisitionMetricsRow, CampaignSummaryRow } from '@argos/types';

interface ProductDataRow {
  date: string;
  itemName: string;
  itemRevenue: number;
  itemsPurchased: number;
}

interface AbTestResults {
  report: any;
  plots: Record<string, string>;
  csvFiles: Record<string, string>;
  clientName: string; 
}

interface AbTestingState {
  payload: AbTestingPayload | null;
  productData: ProductDataRow[] | null;
  baselineAcquisitionMetrics: AcquisitionMetricsRow[] | null;
  testAcquisitionMetrics: AcquisitionMetricsRow[] | null;
  campaignSummary: CampaignSummaryRow[] | null;
  results: AbTestResults | null;
  isLoading: boolean;
  loadingStates: {
    productData: boolean;
    baselineAcquisition: boolean;
    testAcquisition: boolean;
    campaignSummary: boolean;
    runningAnalysis: boolean;
  };
  error: string | null;
  clientName: string | null; 
}

type AbTestingAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_LOADING_STATE'; payload: { key: keyof AbTestingState['loadingStates']; value: boolean } }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_PAYLOAD'; payload: AbTestingPayload }
  | { type: 'SET_PRODUCT_DATA'; payload: ProductDataRow[] }
  | { type: 'SET_BASELINE_ACQUISITION'; payload: AcquisitionMetricsRow[] }
  | { type: 'SET_TEST_ACQUISITION'; payload: AcquisitionMetricsRow[] }
  | { type: 'SET_CAMPAIGN_SUMMARY'; payload: CampaignSummaryRow[] }
  | { type: 'SET_RESULTS'; payload: AbTestResults };



const initialState: AbTestingState = {
  payload: null,
  productData: null,
  baselineAcquisitionMetrics: null,
  testAcquisitionMetrics: null,
  campaignSummary: null,
  results: null,
  isLoading: false,
  loadingStates: {
    productData: false,
    baselineAcquisition: false,
    testAcquisition: false,
    campaignSummary: false,
    runningAnalysis: false,
  },
  error: null,
  clientName: null, 
};


interface AbTestingContextType {
  state: AbTestingState;
  preparePayload: (
    clientId: string,
    websiteId: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string
  ) => Promise<void>;
  fetchProductData: (
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo' // Added splitType
  ) => Promise<void>;
  fetchBaselineAcquisitionMetrics: (
    websiteId: string,
    baselineStartDate: string,
    baselineEndDate: string
  ) => Promise<void>;
  fetchTestAcquisitionMetrics: (
    websiteId: string,
    testStartDate: string,
    testEndDate: string
  ) => Promise<void>;
  fetchCampaignSummary: (
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string
  ) => Promise<void>;
  runAnalysis: (
    clientId: string,
    websiteId: string,
    clientName: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo' // Added splitType
  ) => Promise<void>;
}

const AbTestingContext = createContext<AbTestingContextType | undefined>(undefined);

const abTestingReducer = (state: AbTestingState, action: AbTestingAction): AbTestingState => {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload, error: null };
    case 'SET_LOADING_STATE':
      return {
        ...state,
        loadingStates: {
          ...state.loadingStates,
          [action.payload.key]: action.payload.value,
        },
      };
    case 'SET_ERROR':
      return { ...state, isLoading: false, error: action.payload };
    case 'SET_PAYLOAD':
      return { ...state, isLoading: false, payload: action.payload };
    case 'SET_PRODUCT_DATA':
      return {
        ...state,
        productData: action.payload,
        loadingStates: { ...state.loadingStates, productData: false },
      };
    case 'SET_BASELINE_ACQUISITION':
      return {
        ...state,
        baselineAcquisitionMetrics: action.payload,
        loadingStates: { ...state.loadingStates, baselineAcquisition: false },
      };
    case 'SET_TEST_ACQUISITION':
      return {
        ...state,
        testAcquisitionMetrics: action.payload,
        loadingStates: { ...state.loadingStates, testAcquisition: false },
      };
    case 'SET_CAMPAIGN_SUMMARY':
      return {
        ...state,
        campaignSummary: action.payload,
        loadingStates: { ...state.loadingStates, campaignSummary: false },
      };
    case 'SET_RESULTS':
      return {
        ...state,
        results: action.payload,
        loadingStates: { ...state.loadingStates, runningAnalysis: false },
      };
    default:
      return state;
  }
};

export const AbTestingProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(abTestingReducer, initialState);

  const preparePayload = useCallback(async (
    clientId: string,
    websiteId: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string
  ) => {
    if (!clientId || !websiteId) return;

    dispatch({ type: 'SET_LOADING', payload: true });
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/prepare`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId,
          websiteId,
          baselineStartDate,
          baselineEndDate,
          testStartDate,
          testEndDate,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to prepare payload');
      }

      const data = await response.json();
      dispatch({ type: 'SET_PAYLOAD', payload: data.payload });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'An unknown error occurred' });
    }
  }, []);

  const fetchProductData = useCallback(async (
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo' // Use the new param in fetch
  ) => {
    dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'productData', value: true } });
    try {
      // Pass splitType to the backend service
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/fetch-product-data`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          baselineStartDate,
          testEndDate,
          splitType, // Pass new parameter
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch product data');
      }

      const result = await response.json();
      dispatch({ type: 'SET_PRODUCT_DATA', payload: result.data });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'Failed to fetch product data' });
      dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'productData', value: false } });
    }
  }, []);

  const fetchBaselineAcquisitionMetrics = useCallback(async (
    websiteId: string,
    baselineStartDate: string,
    baselineEndDate: string
  ) => {
    dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'baselineAcquisition', value: true } });
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/fetch-baseline-acquisition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          baselineStartDate,
          baselineEndDate,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch baseline acquisition metrics');
      }

      const result = await response.json();
      dispatch({ type: 'SET_BASELINE_ACQUISITION', payload: result.data });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'Failed to fetch baseline acquisition metrics' });
      dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'baselineAcquisition', value: false } });
    }
  }, []);

  const fetchTestAcquisitionMetrics = useCallback(async (
    websiteId: string,
    testStartDate: string,
    testEndDate: string
  ) => {
    dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'testAcquisition', value: true } });
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/fetch-test-acquisition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          testStartDate,
          testEndDate,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch test acquisition metrics');
      }

      const result = await response.json();
      dispatch({ type: 'SET_TEST_ACQUISITION', payload: result.data });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'Failed to fetch test acquisition metrics' });
      dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'testAcquisition', value: false } });
    }
  }, []);

  const fetchCampaignSummary = useCallback(async (
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string
  ) => {
    dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'campaignSummary', value: true } });
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/fetch-campaign-summary`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          websiteId,
          baselineStartDate,
          testEndDate,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to fetch campaign summary');
      }

      const result = await response.json();
      dispatch({ type: 'SET_CAMPAIGN_SUMMARY', payload: result.data });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'Failed to fetch campaign summary' });
      dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'campaignSummary', value: false } });
    }
  }, []);






  const runAnalysis = useCallback(async (
    clientId: string,
    websiteId: string,
    clientName: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo' // Receive new parameter
  ) => {
    dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'runningAnalysis', value: true } });
    dispatch({ type: 'SET_ERROR', payload: null });
    
    try {
      const response = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/run-analysis`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          clientId,
          websiteId,
          clientName,
          baselineStartDate,
          baselineEndDate,
          testStartDate,
          testEndDate,
          splitType, // Pass new parameter to Node.js backend
        }),
      });
  
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to run analysis');
      }
  
      const result = await response.json();
      
      if (!result.success) {
        throw new Error(result.error || 'Analysis failed');
      }
  
      dispatch({ 
        type: 'SET_RESULTS', 
        payload: {
          report: result.report,
          plots: result.plots || {},
          csvFiles: result.csvFiles || {},
          clientName: clientName 
        }
      });
    } catch (err) {
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'Failed to run analysis' });
      dispatch({ type: 'SET_LOADING_STATE', payload: { key: 'runningAnalysis', value: false } });
    }
  }, []);
  
  
  
  
  
  
  





  return (
    <AbTestingContext.Provider value={{
      state,
      preparePayload,
      fetchProductData,
      fetchBaselineAcquisitionMetrics,
      fetchTestAcquisitionMetrics,
      fetchCampaignSummary,
      runAnalysis,
    }}>
      {children}
    </AbTestingContext.Provider>
  );
};

export const useAbTesting = () => {
  const context = useContext(AbTestingContext);
  if (!context) {
    throw new Error('useAbTesting must be used within an AbTestingProvider');
  }
  return context;
};