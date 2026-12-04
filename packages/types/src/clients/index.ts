// packages/types/src/portfolio-performance/index.ts

export * from './gmc';
export * from './alfred-dashboard';
export * from './performance-overview';
export * from './team-directory';
export * from './forecasts';
export * from './website-roles';


export type PortfolioViewLevel = 'client' | 'website';

export type PortfolioMetric = 
  | 'sessions' 
  | 'transactions' 
  | 'revenue' 
  | 'impressions' 
  | 'clicks' 
  | 'conversions' 
  | 'convValue' 
  | 'cost'
  | 'engagedSessions'
  | 'ecommercePurchases';

export type PortfolioCalculation = 'percentChange' | 'totalDifference';
export type PortfolioDataSource = 'googleAnalytics' | 'googleAds';

export interface SourceMediumFilter {
  type: 'contains' | 'doesNotContain';
  value: string;
}

export interface PortfolioFilters {
  viewLevel: PortfolioViewLevel;
  metric: PortfolioMetric;
  calculation: PortfolioCalculation;
  dataSource: PortfolioDataSource;
  startDate: string;
  endDate: string;
  comparison: string;
  sourceMediumFilter?: SourceMediumFilter;
}

export interface PortfolioDataPoint {
  name: string;
  value: number | null; // Allow null for cases where % change is not applicable
  color?: string;
  status?: 'no_previous_data' | null;
  accountIds?: string[];
}

export interface PortfolioChartData {
  data: PortfolioDataPoint[];
}
export * from './portfolio-over-time';
