// packages/types/src/sem/metrics-vitals/index.ts


export interface AdAccount {
    id: string;
    name: string;
    accountNumber: string;
    platform: 'google' | 'microsoft';
    status: 'active' | 'inactive';
  }
  
  export interface AdMetrics {
    accountId: any;
    date: string;
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    conversionValue: number;
    ctr?: number;
    cpc?: number;
    cpm?: number;
    convRate?: number;
    aov?: number;
    vpc?: number;
    cpa?: number;
    cos?: number;
    roas?: number;
  }

  export const platformOptions = [
    { value: 'google', label: 'Google Ads' },
    { value: 'microsoft', label: 'Microsoft Ads' }
  ];

  
  export interface AdPlatformFilters {
    startDate: string;
    endDate: string;
    comparison: 'year' | 'month' | 'week' | 'two_years' | 'prev_period' | 'matching_weekday';
    platform: 'google' | 'microsoft' | 'both';
    clientId?: string;
    websiteId?: string;
    labels?: string[];
    adFormats?: string[];
    metrics?: string[];
    rollingAverage?: number | null;
    /** When true, conversions and conversion value are grossed up for conversion lag */
    useLag?: boolean;
  }
  
  export interface ChartData {
    currentPeriod: AdMetrics[];
    comparisonPeriod: AdMetrics[];
    dateMapping: { [key: string]: string };
    targets?: { date: string; target: number }[];
  }

  export type ViewMode = 'aggregate' | 'brand-nonbrand' | 'per-label';

  export interface SeriesData extends ChartData {
    name: string;
  }
  
  export interface MetricDefinition {
    id: string;
    name: string;
    description: string;
    format: 'number' | 'currency' | 'percent';
    calculation?: (metrics: AdMetrics) => number;
  }
  
  export interface AdPlatformState {
    filters: AdPlatformFilters;
    isLoading: boolean;
    error: string | null;
    chartData: ChartData | null;
  }
  
  // Export the available metrics for selection
  export const availableMetrics: MetricDefinition[] = [
    { id: 'impressions', name: 'Impressions', description: 'Number of times your ads were shown', format: 'number' },
    { id: 'clicks', name: 'Clicks', description: 'Number of clicks on your ads', format: 'number' },
    { id: 'cost', name: 'Cost', description: 'Total cost of your ads', format: 'currency' },
    { id: 'conversions', name: 'Conversions', description: 'Number of conversions', format: 'number' },
    { id: 'conversionValue', name: 'Conversion Value', description: 'Total value of conversions', format: 'currency' },
    { id: 'ctr', name: 'CTR', description: 'Click-through rate', format: 'percent', calculation: (m) => m.clicks / m.impressions },
    { id: 'cpc', name: 'CPC', description: 'Cost per click', format: 'currency', calculation: (m) => m.cost / m.clicks },
    { id: 'cpm', name: 'CPM', description: 'Cost per thousand impressions', format: 'currency', calculation: (m) => (m.cost / m.impressions) * 1000 },
    { id: 'convRate', name: 'Conv. Rate', description: 'Conversion rate', format: 'percent', calculation: (m) => m.conversions / m.clicks },
    { id: 'aov', name: 'AOV', description: 'Average order value', format: 'currency', calculation: (m) => m.conversionValue / m.conversions },
    { id: 'vpc', name: 'VPC', description: 'Value per click', format: 'currency', calculation: (m) => m.conversionValue / m.clicks },
    { id: 'cpa', name: 'CPA', description: 'Cost per acquisition', format: 'currency', calculation: (m) => m.cost / m.conversions },
    { id: 'cos', name: 'COS', description: 'Cost of sale', format: 'percent', calculation: (m) => m.cost / m.conversionValue },
    { id: 'roas', name: 'ROAS', description: 'Return on ad spend', format: 'number', calculation: (m) => m.conversionValue / m.cost }
  ];
  
  export const adFormatOptions = [
    { value: 'SHOPPING', label: 'Shopping' },
    { value: 'SEARCH', label: 'Text' },
    { value: 'DISPLAY', label: 'Display' },
    { value: 'VIDEO', label: 'Video' },
    { value: 'PERFORMANCE_MAX', label: 'PMax (non-PLA)' }
  ];
  
  export const googleAdFormatOptions = [
    { value: 'SHOPPING', label: 'Shopping' },
    { value: 'SEARCH', label: 'Text' },
    { value: 'DISPLAY', label: 'Display' },
    { value: 'VIDEO', label: 'Video' },
    { value: 'PERFORMANCE_MAX', label: 'PMax (non-PLA)' }
  ];
  
  export const microsoftAdFormatOptions = [
    { value: 'SHOPPING', label: 'Shopping' },
    { value: 'TEXT/OTHER', label: 'Text/Other' }
  ];



  export const tierOptions = [
    { value: 'Brand', label: 'Brand' },
    { value: 'COS Tier A', label: 'COS Tier A' },
    { value: 'COS Tier B', label: 'COS Tier B' },
    { value: 'COS Tier C', label: 'COS Tier C' },
    { value: 'ExCOS', label: 'ExCOS' },
    { value: 'Non StatBid', label: 'Non StatBid' }
  ];
  
  export const rollingAverageOptions = [
    { value: null, label: 'None' },
    { value: 3, label: '3 days' },
    { value: 7, label: '7 days' },
    { value: 14, label: '14 days' },
    { value: 30, label: '30 days' }
  ];
  
  export const comparisonOptions = [
    { value: 'year', label: 'Year over Year' },
    { value: 'month', label: 'Month over Month' },
    { value: 'week', label: 'Week over Week' },
    { value: 'two_years', label: 'Two Years Ago' },
    { value: 'prev_period', label: 'Previous Period' },
    { value: 'matching_weekday', label: 'YoY (Matching Weekday)' }
  ];