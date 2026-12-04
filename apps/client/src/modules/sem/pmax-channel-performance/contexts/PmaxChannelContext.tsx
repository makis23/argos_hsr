// apps/client/src/modules/sem/pmax-channel-performance/contexts/PmaxChannelContext.tsx
import React, { createContext, useContext, useReducer } from 'react';
import {
  PmaxChannelModuleFilters,
  PmaxChannelPerformanceRequest,
  PmaxChannelPerformanceResponse,
  PmaxFilterOptions,
  PmaxChartMetricId,
} from '@argos/types';

type PmaxTableGroupBy = 'label' | 'network' | 'detail';

interface PmaxChannelState {
  filters: PmaxChannelModuleFilters;
  filterOptions: PmaxFilterOptions | null;
  data: PmaxChannelPerformanceResponse | null;
  lastRequest: PmaxChannelPerformanceRequest | null;
  chartMetric: PmaxChartMetricId;
  tableGroupBy: PmaxTableGroupBy;
  tableCombineBuckets: boolean;
  isLoading: boolean;
  error: string | null;
}

type PmaxChannelAction =
  | { type: 'SET_FILTERS'; payload: Partial<PmaxChannelModuleFilters> }
  | { type: 'SET_FILTER_OPTIONS'; payload: PmaxFilterOptions | null }
  | { type: 'SET_DATA'; payload: { data: PmaxChannelPerformanceResponse | null; request: PmaxChannelPerformanceRequest | null } }
  | { type: 'SET_CHART_METRIC'; payload: PmaxChartMetricId }
  | { type: 'SET_TABLE_GROUP_BY'; payload: PmaxTableGroupBy }
  | { type: 'SET_TABLE_COMBINE_BUCKETS'; payload: boolean }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null };

const initialState: PmaxChannelState = {
  filters: { viewMode: 'product_data', campaignIds: [], assetGroupIds: [], networkTypes: [], productData: 'all', videoData: 'all', conversionActions: [], reportingLabels: [] },
  filterOptions: null,
  data: null,
  lastRequest: null,
  chartMetric: 'cost',
  tableGroupBy: 'label',
  tableCombineBuckets: false,
  isLoading: false,
  error: null,
};

function reducer(state: PmaxChannelState, action: PmaxChannelAction): PmaxChannelState {
  switch (action.type) {
    case 'SET_FILTERS': {
      const filters = { ...state.filters, ...action.payload };
      // Deselecting campaigns must drop asset groups that no longer belong.
      if (action.payload.campaignIds && state.filterOptions) {
        const allowed = new Set(
          state.filterOptions.assetGroups
            .filter(ag => filters.campaignIds.length === 0 || filters.campaignIds.includes(ag.campaignId))
            .map(ag => ag.id)
        );
        filters.assetGroupIds = filters.assetGroupIds.filter(id => allowed.has(id));
      }
      return { ...state, filters };
    }
    case 'SET_FILTER_OPTIONS': {
      if (!action.payload) return { ...state, filterOptions: action.payload };
      const allowedCampaignIds = new Set(action.payload.campaigns.map(c => c.id));
      const allowedAssetGroupIds = new Set(action.payload.assetGroups.map(ag => ag.id));
      const allowedConversionActions = new Set(action.payload.conversionActions);
      const allowedReportingLabels = new Set(action.payload.reportingLabels);
      return {
        ...state,
        filterOptions: action.payload,
        filters: {
          ...state.filters,
          campaignIds: state.filters.campaignIds.filter(id => allowedCampaignIds.has(id)),
          assetGroupIds: state.filters.assetGroupIds.filter(id => allowedAssetGroupIds.has(id)),
          conversionActions: state.filters.conversionActions.filter(ca => allowedConversionActions.has(ca)),
          reportingLabels: state.filters.reportingLabels.filter(rl => allowedReportingLabels.has(rl)),
        },
      };
    }
    case 'SET_DATA': return { ...state, data: action.payload.data, lastRequest: action.payload.request };
    case 'SET_CHART_METRIC': return { ...state, chartMetric: action.payload };
    case 'SET_TABLE_GROUP_BY': return { ...state, tableGroupBy: action.payload };
    case 'SET_TABLE_COMBINE_BUCKETS': return { ...state, tableCombineBuckets: action.payload };
    case 'SET_LOADING': return { ...state, isLoading: action.payload };
    case 'SET_ERROR': return { ...state, error: action.payload };
    default: return state;
  }
}

const PmaxChannelContext = createContext<{ state: PmaxChannelState; dispatch: React.Dispatch<PmaxChannelAction> } | undefined>(undefined);

export const PmaxChannelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(reducer, initialState);
  return <PmaxChannelContext.Provider value={{ state, dispatch }}>{children}</PmaxChannelContext.Provider>;
};

export function usePmaxChannel() {
  const ctx = useContext(PmaxChannelContext);
  if (!ctx) throw new Error('usePmaxChannel must be used within PmaxChannelProvider');
  return ctx;
}
