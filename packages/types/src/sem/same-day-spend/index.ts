// packages/types/src/same-day-spend/index.ts

export interface SameDaySpendFilters {
  clientId: string;
  websiteId: string;
  platform: 'google' | 'microsoft';
  selectedDay: string;
  labels: string[];  // Changed from tiers
  adFormats: string[];
  metric: 'cost' | 'impressions' | 'clicks' | 'cpc' | 'conversions' | 'conversionValue';
  compareTo: 'previous_day' | '2_days_ago' | '3_days_ago' | 'previous_week' | '2_weeks_ago' | 'previous_year' | '2_years_ago';
}



  export interface SameDayHourlyData {
    hour: number;
    current: number;
    previous: number;
    date: string;
    comparisonDate: string;
  }
  
  export interface SameDayCampaignData {
    channel: any;
    website: string;
    type: string;
    campaign: string;
    current: number;
    previous: number;
    difference: number;
    change: number;
    accountId: string;
    campaignId: string;
    level?: number;
    isExpanded?: boolean;
    hasChildren?: boolean;
    children?: SameDayCampaignData[];
  }
  
  export interface SameDaySpendResponse {
    success: boolean;
    data: {
      hourlyData: SameDayHourlyData[];
      campaignData: SameDayCampaignData[];
      currentDay: string;
      comparisonDay: string;
    };
    error?: string;
  }
  
  export const sameDayTierOptions = [
    { value: 'Brand', label: 'Brand' },
    { value: 'COS Tier A', label: 'COS Tier A' },
    { value: 'COS Tier B', label: 'COS Tier B' },
    { value: 'COS Tier C', label: 'COS Tier C' },
    { value: 'ExCOS', label: 'ExCOS' },
    { value: 'Non StatBid', label: 'Non StatBid' }
  ];
  
  export const sameDayAdFormatOptions = [
    { value: 'SHOPPING', label: 'Shopping' },
    { value: 'TEXT/OTHER', label: 'Search' },
    { value: 'DISPLAY', label: 'Display' },
    { value: 'VIDEO', label: 'Video' },
    { value: 'PERFORMANCE_MAX', label: 'Performance Max' }
  ];
  
  export const sameDayMetricOptions = [
    { value: 'cost', label: 'Cost' },
    { value: 'impressions', label: 'Impressions' },
    { value: 'clicks', label: 'Clicks' },
    { value: 'cpc', label: 'Avg. CPC' },
    // Separate options clearly in UI
    { value: 'conversions', label: 'Conversions' },
    { value: 'conversionValue', label: 'Conv. Value' },
    { value: 'conversionsByDate', label: 'Conversions (by conv. time)' },
    { value: 'conversionValueByDate', label: 'Conv. Value (by conv. time)' },
  ];
  
  export const sameDayComparisonOptions = [
    { value: 'previous_day', label: 'Previous Day' },
    { value: '2_days_ago', label: '2 Days Ago' },
    { value: '3_days_ago', label: '3 Days Ago' },
    { value: 'previous_week', label: 'Previous Week' },
    { value: '2_weeks_ago', label: '2 Weeks Ago' },
    { value: 'previous_year', label: 'Previous Year' },
    { value: '2_years_ago', label: '2 Years Ago' }
  ];