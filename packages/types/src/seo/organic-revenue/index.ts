// packages/types/src/organic-revenue.ts

export interface OrganicRevenueData {
    date: string;
    period: 'current' | 'comparison';
    impressions: number;
    clicks: number;
    sessions: number;
    transactions: number;
    revenue: number;
    conversionRate: number;
    averageOrderValue: number;
    position: number;
  }
  
  export interface OrganicWaterfallData {
    name: string;
    uv: number;
    pv: number;
    label: string;
  }
  
  export interface OrganicMetrics {
    totalRevenue: number;
    totalSessions: number;
    totalClicks: number;
    totalTransactions: number;
    averageConversionRate: number;
    averageOrderValue: number;
    averagePosition: number;
  }
  
  export interface ProcessedOrganicData {
    currentPeriod: OrganicRevenueData[];
    comparisonPeriod: OrganicRevenueData[];
    waterfallComponents: {
      previousRevenue: number;
      searchVisibilityChange: number;
      sessionChange: number;
      conversionRateChange: number;
      aovChange: number;
      totalRevenue: number;
      totalChangePercent: number;
    };
  }