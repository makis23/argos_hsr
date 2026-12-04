// packages/types/src/sem/pivot-tables/index.ts
import type { CampaignRowInput, CombinedReportRequest, ProductRowInput } from '../../index';

import { AdPlatformFilters } from '../metrics-vitals';

export interface PivotTableSettings {
  fontSize: number;
  showComparison: boolean;
  weekStartDay: 'sunday' | 'monday';
}

export interface PivotDimension {
  id: string;
  name: string;
  included: boolean;
}

export interface PivotMetric {
  id: string;
  name: string;
  included: boolean;
  format: 'number' | 'decimal' | 'currency' | 'percent';
}

export interface PivotTableFilters extends Omit<AdPlatformFilters, 'metrics'> {
  dimensions: PivotDimension[];
  metrics: PivotMetric[];
  settings: PivotTableSettings;

  metricIds?: string[];
}

// This represents a cell 

export interface PivotCell {
  value: number;
  comparisonValue?: number;
  percentChange?: number;
}

// This represents a row in the pivot table
export interface PivotRow {
  id: string;
  parentId?: string;
  dimensionValues: { [key: string]: string };
  metrics: { [key: string]: PivotCell };
  level: number;
  hasChildren: boolean;
  isExpanded?: boolean;
  children?: PivotRow[];
}

// The server response with pivot data
export interface PivotTableResponse {
  rows: PivotRow[];
  dimensions: PivotDimension[];
  metrics: PivotMetric[];
}

export type Operator = '=' | '>' | '<' | '>=' | '<=' | 'between';

export interface DimensionFilter {
  id: string;
  value: string;
}

export interface MetricFilter {
  id: string;
  operator: Operator;
  value1: number | null;
  value2?: number | null;
}

export const AVAILABLE_DIMENSIONS: PivotDimension[] = [
  { id: 'client', name: 'Client', included: true },
  { id: 'website', name: 'Website', included: true },
  { id: 'channel', name: 'Channel', included: false },
  { id: 'campaign', name: 'Campaign', included: false },
  { id: 'adGroup', name: 'Ad Group', included: false },
  { id: 'tier', name: 'Tier', included: false },
  { id: 'advertisingChannelType', name: 'Advertising Channel Type', included: false },
  { id: 'adNetworkType', name: 'Ad Network Type', included: false },
  { id: 'device', name: 'Device', included: false },
  { id: 'labels', name: 'Labels', included: false },
  { id: 'week', name: 'Week', included: false },
  { id: 'month', name: 'Month', included: false },
  { id: 'dayOfWeek', name: 'Day of Week', included: false }
];

// Define available metrics for SEM pivot
export const AVAILABLE_METRICS: PivotMetric[] = [
  { id: 'cost', name: 'Cost', included: true, format: 'currency' },
  { id: 'clicks', name: 'Clicks', included: true, format: 'number' },
  { id: 'revenue', name: 'Revenue', included: true, format: 'currency' },
  { id: 'conversions', name: 'Conversions', included: false, format: 'number' },
  { id: 'cpc', name: 'CPC', included: false, format: 'currency' },
  { id: 'conversionRate', name: 'Conv. Rate', included: false, format: 'percent' },
  { id: 'aov', name: 'AOV', included: false, format: 'currency' },
  { id: 'cpa', name: 'CPA', included: false, format: 'currency' },
  { id: 'cos', name: 'COS', included: false, format: 'percent' },
  { id: 'roas', name: 'ROAS', included: false, format: 'decimal' }
];

// Moved from apps/server/src/modules/sem/pivot-tables/services/CombinedProductCampaignService.ts, apps/server/src/modules/sem/pivot-tables/services/productAttributeQuery.ts

export type AccountRowsFetcher = (
  googleAccountId: string,
  attribute: CombinedReportRequest['attribute'],
  startDate: string,
  endDate: string,
) => Promise<AccountRows>;

export interface AccountRows {
  productRows: ProductRowInput[];
  campaignRows: CampaignRowInput[];
  /**
   * A query that failed returns no rows, which is indistinguishable from an account that
   * genuinely spent nothing. Without these flags a quota error or a rejected segment renders as
   * a complete-looking report of zeroes. The caller surfaces them; it never silently proceeds.
   */
  productQueryFailed: boolean;
  campaignQueryFailed: boolean;
}
