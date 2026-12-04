// packages/types/src/sem/pmax-channel-performance/index.ts

export type PmaxProductDataFilter = 'all' | 'product_data' | 'no_product_data';
export type PmaxVideoFilter = 'all' | 'video' | 'no_video';

// API constraint (verified): segments.ad_using_product_data and segments.ad_using_video are both
// incompatible with the asset_group resource, so asset-group/product-data/video detail are
// separate views.
export type PmaxViewMode = 'asset_group' | 'product_data' | 'video';

export interface PmaxChannelModuleFilters {
  viewMode: PmaxViewMode;
  campaignIds: string[];        // numeric strings; empty = all
  assetGroupIds: string[];      // numeric strings; empty = all; asset_group mode only
  networkTypes: string[];       // AdNetworkType enum names; empty = all
  productData: PmaxProductDataFilter; // product_data mode only
  videoData: PmaxVideoFilter;   // video mode only
  conversionActions: string[];  // conversion action names; empty = all (no recount)
  reportingLabels: string[];    // stripped reporting_ label names; empty = all
}

export interface PmaxChannelPerformanceRequest extends PmaxChannelModuleFilters {
  clientId: string;
  websiteId: string;            // supports 'ALL'
  startDate: string;            // YYYY-MM-DD
  endDate: string;              // YYYY-MM-DD
  comparison: string;           // 'year' | 'week' | 'month' | 'two_years' | 'prev_period' | 'matching_weekday'
  showComparison: boolean;
}

export interface PmaxChannelMetricSet {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  roas: number;
  cpa: number;
}

export interface PmaxChannelTableRow {
  campaignId: string;
  campaignName: string;
  assetGroupId?: string;        // asset_group mode only
  assetGroupName?: string;      // asset_group mode only
  networkType: string;          // decoded enum name
  usingProductData?: boolean;   // product_data mode only
  usingVideo?: boolean;         // video mode only
  reportingLabels?: string[];   // stripped reporting_ label names for this row's campaign; absent/empty = none
  metrics: PmaxChannelMetricSet;
  comparisonMetrics?: PmaxChannelMetricSet;
}

// One row per date x network, current period only. The client pivots these
// into stacked series and switches the charted metric without refetching.
export interface PmaxChannelChartRow {
  date: string;                 // YYYY-MM-DD
  networkType: string;
  usingProductData?: boolean;   // product_data mode only
  usingVideo?: boolean;         // video mode only
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
}

export interface PmaxChannelPerformanceResponse {
  tableRows: PmaxChannelTableRow[];
  chartRows: PmaxChannelChartRow[];
  notices: string[];
}

export interface PmaxCampaignOption { id: string; name: string; }
export interface PmaxAssetGroupOption { id: string; name: string; campaignId: string; }

export interface PmaxFilterOptions {
  campaigns: PmaxCampaignOption[];
  assetGroups: PmaxAssetGroupOption[];
  conversionActions: string[];
  networkTypes: string[];       // enum names observed/supported
  reportingLabels: string[];    // stripped reporting_ label names available
}

export interface PmaxConversionActionRow {
  conversionActionName: string;
  conversions: number;
  conversionValue: number;
}

// Drilldown request: the report's own filters, plus optional row-scope constraints that narrow
// the breakdown to a single table row's context. Row bucket constraints (rowUsingProductData /
// rowUsingVideo) can't combine with segments.conversion_action_name at the API level (same
// constraint as the main recount), so when present the returned breakdown represents the row's
// campaign x network scope rather than the exact bucket — see service implementation notes.
export interface PmaxConversionActionDrilldownRequest {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  campaignIds: string[];
  assetGroupIds: string[];
  networkTypes: string[];
  productData: PmaxProductDataFilter;
  videoData: PmaxVideoFilter;
  viewMode: PmaxViewMode;
  conversionActions: string[];
  reportingLabels: string[];
  rowCampaignId?: string;
  rowAssetGroupId?: string;
  rowNetworkType?: string;
  rowUsingProductData?: boolean;
  rowUsingVideo?: boolean;
  rowReportingLabel?: string;
}

export const PMAX_CHANNEL_DATA_START = '2025-06-01';

// Sentinel rowReportingLabel value for the frontend's "No Label" group: real reporting_ label
// names can't collide with this, and the backend interprets it as "campaigns with no
// reporting_ label" rather than trying to match it as a literal label name.
export const PMAX_NO_LABEL_SENTINEL = '__NO_LABEL__';

export const PMAX_CHART_METRICS = [
  { id: 'cost', name: 'Cost' },
  { id: 'conversions', name: 'Conversions' },
  { id: 'conversionValue', name: 'Conv. Value' },
  { id: 'clicks', name: 'Clicks' },
] as const;
export type PmaxChartMetricId = typeof PMAX_CHART_METRICS[number]['id'];

// Moved from apps/client/src/modules/sem/pmax-channel-performance/lib/exportCsv.ts

export interface PmaxLabelGroupRow {
  reportingLabel: string;
  networkType: string;
  usingProductData?: boolean;
  usingVideo?: boolean;
  metrics: PmaxChannelMetricSet;
  comparisonMetrics?: PmaxChannelMetricSet;
}

export interface PmaxNetworkGroupRow {
  networkType: string;
  usingProductData?: boolean;
  usingVideo?: boolean;
  metrics: PmaxChannelMetricSet;
  comparisonMetrics?: PmaxChannelMetricSet;
}
