// packages/types/seo/exec-summary/index.ts

export type ViolationType = 'Limit' | 'Trend' | 'Medium Shift' | 'Small Shift';

export interface ProcessedRevenueDataPoint {
  date: string;
  revenue: number | null;
  forecast: number | null;
  ucl: number | null;
  lcl: number | null;
  isForecastPeriod: boolean;
  violation: ViolationType | null;
  residual?: number | null; // Added to store the difference between actual and forecast
}

export interface ProgressBarProps {
  currentValue: number;
  qtdTargetValue: number;
  fullQuarterTargetValue: number;
  maxValue?: number; 
  statusText?: string;
  status?: 'on-forecast' | 'above-forecast' | 'below-forecast';
}


export interface RevenueChartProps {
  data: ProcessedRevenueDataPoint[];
  title?: string;
  subtitle?: string;
  isLoading?: boolean;
}


export interface FirstTouchConversionData {
   conversion_date: string;
  medium: string;
  conversionsFirstTouch: number; 
  revenueFirstTouch: number;  
}