// packages/types/src/clients/performance-overview/index.ts

export interface PerformanceMetric {
    value: number;
    change: number;
    changeType: 'percentage' | 'absolute';
  }
  
  export interface PerformanceOverviewData {
    siteRevenue: PerformanceMetric;
    semRevenue?: PerformanceMetric;
    seoRevenue?: PerformanceMetric;
    clicks?: PerformanceMetric;
    organicSessions?: PerformanceMetric;
    impressions: PerformanceMetric;
    averageCos?: PerformanceMetric;
    roas?: PerformanceMetric;
    conversionRate?: PerformanceMetric;
  }
  
  export interface PerformanceOverviewFilters {
    clientId: string;
    websiteId: string;
    startDate: string;
    endDate: string;
    comparison: string;
  }