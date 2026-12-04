// apps/client/src/modules/dev-tools/search-term-grader/contexts/SearchTermGraderContext.tsx

import React, { createContext, useContext, useReducer, ReactNode, useCallback, useEffect, useRef } from 'react';
import env from '@/config/env';

import { NgramData, SearchTermGraderConfig as BaseSearchTermGraderConfig, Campaign, GranularNgramData } from '@argos/types';

interface SearchTermGraderConfig extends Omit<BaseSearchTermGraderConfig, 'campaignName' | 'campaignConditions'> {
  selectedCampaigns: string[];
}

interface SearchTermGraderState {
  campaigns: Campaign[]; 
  ngramData: GranularNgramData[];
  filteredData: NgramData[];
  aggregatedData: NgramData[];
  previewData: NgramData[];
  previewTotalCount: number;
  exportUrl: string | null;
  analysisId: string | null;
  totalServerRows: number;
  isLoading: boolean;
  isExporting: boolean;
  error: string | null;
  analysisDurationMs: number | null;
  loadingProgress: {
    currentPart: number;
    totalParts: number;
  } | null;
  sortConfig: {
    key: keyof NgramData | null;
    direction: 'asc' | 'desc';
  };
  filters: {
    ngram: string;
    impressions: { min: string; max: string };
    clicks: { min: string; max: string };
    conversions: { min: string; max: string };
    revenue: { min: string; max: string };
    cost: { min: string; max: string };
    ctr: { min: string; max: string };
    cpc: { min: string; max: string };
    vpc: { min: string; max: string };
    cos: { min: string; max: string };
    grossProfit: { min: string; max: string };
  };
  pagination: {
    currentPage: number;
    pageSize: number;
  };
  config: SearchTermGraderConfig;
  customDateRange: string;
  aggregationVersion: number;
  serverPage: number;
  serverTotalRows: number;
  serverPageRows: NgramData[];
  serverSortKey: keyof NgramData | null;
  serverSortDirection: 'asc' | 'desc';
}

type SearchTermGraderAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_EXPORTING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_ANALYSIS_DURATION'; payload: number | null }
  | { type: 'SET_CAMPAIGNS'; payload: Campaign[] } 
  | { type: 'SET_WEBSITE_ID_CLEAR' } 
  | { type: 'SET_NGRAM_DATA'; payload: GranularNgramData[] }
  | { type: 'SET_FILTERED_DATA'; payload: NgramData[] }
  | { type: 'SET_AGGREGATED_DATA'; payload: NgramData[] }
  | { type: 'SET_PREVIEW_DATA'; payload: { preview: NgramData[]; totalCount: number } }
  | { type: 'SET_SORT'; payload: { key: keyof NgramData | null; direction: 'asc' | 'desc' } }
  | { type: 'SET_TEXT_FILTER'; payload: { field: 'ngram'; value: string } }
  | { type: 'SET_NUMERIC_FILTER'; payload: { field: keyof Omit<SearchTermGraderState['filters'], 'ngram'>; min?: string; max?: string } }
  | { type: 'CLEAR_FILTERS' }
  | { type: 'SET_PAGE'; payload: number }
  | { type: 'SET_PAGE_SIZE'; payload: number }
  | { type: 'SET_CONFIG'; payload: Partial<SearchTermGraderConfig> }
  | { type: 'SET_CUSTOM_DATE_RANGE'; payload: string }
  | { type: 'SET_LOADING_PROGRESS'; payload: { currentPart: number; totalParts: number } | null }
  | { type: 'TRIGGER_AGGREGATION' }
  | { type: 'RESET_ALL' }
  | { type: 'SET_EXPORT_INFO'; payload: { url: string | null; totalRows: number } }
  | { type: 'SET_ANALYSIS_ID'; payload: string | null }
  | { type: 'SET_EXPORT_URL'; payload: string | null }
  | { type: 'SET_SERVER_PAGE'; payload: number }
  | { type: 'SET_SERVER_PAGE_ROWS'; payload: { rows: NgramData[]; totalRows: number } }
  | { type: 'SET_SERVER_SORT'; payload: { key: keyof NgramData | null; direction: 'asc' | 'desc' } }
  | { type: 'RESET_SERVER_PAGINATION' };

  const initialState: SearchTermGraderState = {
    campaigns: [], 
    ngramData: [],
    filteredData: [],
    aggregatedData: [],
    previewData: [],
    previewTotalCount: 0,
    exportUrl: null,
    analysisId: null,
    totalServerRows: 0,
    isLoading: false,
    isExporting: false,
    error: null,
    analysisDurationMs: null,
    loadingProgress: null,
    sortConfig: {
      key: null,
      direction: 'desc'
    },
    filters: {
      ngram: '',
      impressions: { min: '', max: '' },
      clicks: { min: '', max: '' },
      conversions: { min: '', max: '' },
      revenue: { min: '', max: '' },
      cost: { min: '', max: '' },
      ctr: { min: '', max: '' },
      cpc: { min: '', max: '' },
      vpc: { min: '', max: '' },
      cos: { min: '', max: '' },
      grossProfit: { min: '', max: '' }
    },
    pagination: {
      currentPage: 1,
      pageSize: 50
    },
    config: {
      nGramSize: 2,
      minCos: 0,
      minClicks: 1,
      blacklist: [],
      selectedCampaigns: [] 
    },
    customDateRange: '90days',
    aggregationVersion: 0,
    serverPage: 1,
    serverTotalRows: 0,
    serverPageRows: [],
    serverSortKey: 'cost',
    serverSortDirection: 'desc'
  };

function searchTermGraderReducer(
  state: SearchTermGraderState,
  action: SearchTermGraderAction
): SearchTermGraderState {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_EXPORTING':
      return { ...state, isExporting: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_ANALYSIS_DURATION':
      return { ...state, analysisDurationMs: action.payload };
    case 'SET_LOADING_PROGRESS':
      return { ...state, loadingProgress: action.payload };
    case 'SET_CAMPAIGNS':
      const allCampaignNames = action.payload.map(c => c.name);
      return { 
        ...state, 
        campaigns: action.payload,
        config: {
          ...state.config,
          selectedCampaigns: allCampaignNames
        }
      };
    case 'SET_WEBSITE_ID_CLEAR':
      return {
        ...initialState,
        config: { ...initialState.config, nGramSize: state.config.nGramSize },
        customDateRange: state.customDateRange
      };
    case 'SET_NGRAM_DATA':
      return {
        ...state,
        ngramData: action.payload,
        filteredData: [],
        previewData: [],
        previewTotalCount: 0,
        exportUrl: null,
        analysisId: null,
        totalServerRows: 0,
        analysisDurationMs: null,
        pagination: { ...state.pagination, currentPage: 1 }
      };
    case 'SET_EXPORT_INFO':
      return {
        ...state,
        exportUrl: action.payload.url,
        totalServerRows: action.payload.totalRows
      };
    case 'SET_ANALYSIS_ID':
      return {
        ...state,
        analysisId: action.payload,
        // A new analysis invalidates any previously generated export URL.
        exportUrl: null,
      };
    case 'SET_EXPORT_URL':
      return {
        ...state,
        exportUrl: action.payload,
      };
    case 'SET_FILTERED_DATA':
      return { 
        ...state, 
        filteredData: action.payload,
        pagination: {
          ...state.pagination,
          currentPage: 1
        }
      };
    case 'SET_AGGREGATED_DATA':
      return {
        ...state,
        aggregatedData: action.payload,
        pagination: { ...state.pagination, currentPage: 1 }
      };
    case 'SET_PREVIEW_DATA':
      return {
        ...state,
        previewData: action.payload.preview,
        previewTotalCount: action.payload.totalCount,
      };
    case 'SET_SORT':
      return { 
        ...state, 
        sortConfig: action.payload
      };
    case 'SET_TEXT_FILTER':
      return {
        ...state,
        filters: {
          ...state.filters,
          [action.payload.field]: action.payload.value
        }
      };
    case 'SET_NUMERIC_FILTER':
      return {
        ...state,
        filters: {
          ...state.filters,
          [action.payload.field]: {
            min: action.payload.min !== undefined ? action.payload.min : state.filters[action.payload.field].min,
            max: action.payload.max !== undefined ? action.payload.max : state.filters[action.payload.field].max
          }
        }
      };
    case 'CLEAR_FILTERS':
      const allCampaigns = state.campaigns.map(c => c.name);
      return {
        ...state,
        filters: initialState.filters,
        config: { 
          ...state.config, 
          blacklist: [], 
          selectedCampaigns: allCampaigns,
          nGramSize: 2,
          minCos: 0,
          minClicks: 1
        }
      };
    case 'SET_PAGE':
      return {
        ...state,
        pagination: { ...state.pagination, currentPage: action.payload }
      };
    case 'SET_PAGE_SIZE':
      return {
        ...state,
        pagination: { currentPage: 1, pageSize: action.payload }
      };
    case 'SET_CONFIG':
      return {
        ...state,
        config: { ...state.config, ...action.payload }
      };
    case 'SET_CUSTOM_DATE_RANGE':
      return {
        ...state,
        customDateRange: action.payload
      };
    case 'TRIGGER_AGGREGATION':
      return {
        ...state,
        aggregationVersion: state.aggregationVersion + 1
      };
    case 'RESET_ALL':
      return {
        ...initialState,
        campaigns: state.campaigns,
        customDateRange: state.customDateRange,
        config: {
          ...initialState.config,
          selectedCampaigns: state.campaigns.map(c => c.name)
        }
      };
    case 'SET_SERVER_PAGE':
      return { ...state, serverPage: Math.max(1, action.payload) };
    case 'SET_SERVER_PAGE_ROWS':
      return {
        ...state,
        serverPageRows: action.payload.rows,
        serverTotalRows: action.payload.totalRows,
      };
    case 'SET_SERVER_SORT':
      return {
        ...state,
        serverSortKey: action.payload.key,
        serverSortDirection: action.payload.direction,
        serverPage: 1,
      };
    case 'RESET_SERVER_PAGINATION':
      return {
        ...state,
        serverPage: 1,
        serverTotalRows: 0,
        serverPageRows: [],
      };
    default:
      return state;
  }
}

interface SearchTermGraderContextType {
  state: SearchTermGraderState;
  dispatch: React.Dispatch<SearchTermGraderAction>;
  sortData: (key: keyof NgramData) => void;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  exportCsv: () => void;
}

const SearchTermGraderContext = createContext<SearchTermGraderContextType | undefined>(undefined);

const getSafeNumericValue = (value: unknown): number => {
  if (value === null || value === undefined) return Number.NEGATIVE_INFINITY;
  if (typeof value !== 'number') return Number.NEGATIVE_INFINITY;
  if (Number.isNaN(value)) return Number.NEGATIVE_INFINITY;
  return value;
};

const safeCompare = (
  a: NgramData,
  b: NgramData,
  key: keyof NgramData,
  direction: 'asc' | 'desc'
): number => {
  try {
    const valA = a[key];
    const valB = b[key];

    if (key === 'ngram') {
      const strA = String(valA || '').toLowerCase();
      const strB = String(valB || '').toLowerCase();
      const result = strA.localeCompare(strB);
      return direction === 'asc' ? result : -result;
    }

    if (key === 'campaigns') {
      const lenA = Array.isArray(valA) ? valA.length : 0;
      const lenB = Array.isArray(valB) ? valB.length : 0;
      const result = lenA - lenB;
      return direction === 'asc' ? result : -result;
    }

    if (key === 'cos') {
      const numA = getSafeNumericValue(valA);
      const numB = getSafeNumericValue(valB);
      if (numA === Infinity && numB === Infinity) return 0;
      if (numA === Infinity) return direction === 'asc' ? 1 : -1;
      if (numB === Infinity) return direction === 'asc' ? -1 : 1;
      if (numA < numB) return direction === 'asc' ? -1 : 1;
      if (numA > numB) return direction === 'asc' ? 1 : -1;
      return 0;
    }

    const numA = getSafeNumericValue(valA);
    const numB = getSafeNumericValue(valB);

    if (numA === Infinity && numB === Infinity) return 0;
    if (numA === Infinity) return direction === 'asc' ? 1 : -1;
    if (numB === Infinity) return direction === 'asc' ? -1 : 1;
    if (numA === Number.NEGATIVE_INFINITY && numB === Number.NEGATIVE_INFINITY) return 0;
    if (numA === Number.NEGATIVE_INFINITY) return 1; 
    if (numB === Number.NEGATIVE_INFINITY) return -1;
    if (numA < numB) return direction === 'asc' ? -1 : 1;
    if (numA > numB) return direction === 'asc' ? 1 : -1;
    return 0;
  } catch (error) {
    console.error('[SearchTermGrader] Sort comparison error:', error);
    return 0; 
  }
};

export function SearchTermGraderProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(searchTermGraderReducer, initialState);

  const exportCsv = useCallback(async () => {
    if (!state.analysisId) return;
    // If we already fetched the signed URL during this analysis (user
    // clicking Download twice in a row), reuse it. GCS signed URLs are valid
    // for 1 hour, longer than any reasonable click gap.
    if (state.exportUrl) {
      const link = document.createElement('a');
      link.href = state.exportUrl;
      link.rel = 'noopener';
      link.click();
      return;
    }

    dispatch({ type: 'SET_EXPORTING', payload: true });

    try {
      const response = await fetch(
        `${env.API_URL}/api/dev-tools/search-term-grader/download`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ analysisId: state.analysisId }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success || !result.url) {
        throw new Error(result.error || 'Download failed');
      }

      dispatch({ type: 'SET_EXPORT_URL', payload: result.url });

      const link = document.createElement('a');
      link.href = result.url;
      link.rel = 'noopener';
      link.click();
    } catch (err) {
      console.error('[SearchTermGrader] Download failed:', err);
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : 'Download failed',
      });
    } finally {
      dispatch({ type: 'SET_EXPORTING', payload: false });
    }
  }, [state.analysisId, state.exportUrl]);

  const sortData = useCallback((key: keyof NgramData) => {
    let direction: 'asc' | 'desc' = 'desc';
    if (state.serverSortKey === key && state.serverSortDirection === 'desc') {
      direction = 'asc';
    } else if (state.serverSortKey === key && state.serverSortDirection === 'asc') {
      direction = 'desc';
    }
    dispatch({ type: 'SET_SERVER_SORT', payload: { key, direction } });
  }, [state.serverSortKey, state.serverSortDirection]);

  const setPage = useCallback((page: number) => {
    dispatch({ type: 'SET_SERVER_PAGE', payload: page });
  }, []);

  const setPageSize = useCallback((size: number) => {
    dispatch({ type: 'SET_PAGE_SIZE', payload: size });
  }, []);

  return (
    <SearchTermGraderContext.Provider value={{
      state,
      dispatch,
      sortData,
      setPage,
      setPageSize,
      exportCsv
    }}>
      {children}
    </SearchTermGraderContext.Provider>
  );
}

export function useSearchTermGrader() {
  const context = useContext(SearchTermGraderContext);
  if (!context) {
    throw new Error('useSearchTermGrader must be used within SearchTermGraderProvider');
  }
  return context;
}