// packages/types/src/sem/sem-forecast/index.ts

// Moved from apps/client/src/modules/sem/sem-forecast/services/SemForecastApiService.ts

// The final, processed data structure the chart will use
import type { ViolationType } from '../../index';
export interface ProcessedForecastData extends RawForecastData {
  revenue_lcl?: number;
  revenue_ucl?: number;
  revenue_violation?: ViolationType | null;
  clicks_lcl?: number;
  clicks_ucl?: number;
  clicks_violation?: ViolationType | null;
  impressions_lcl?: number;
  impressions_ucl?: number;
  impressions_violation?: ViolationType | null;
  cost_lcl?: number;
  cost_ucl?: number;
  cost_violation?: ViolationType | null;
}

// The raw data structure from the backend
export interface RawForecastData {
  week: string;
  type: string; // 'Observed' or 'Plan'
  revenue?: number;
  impressions?: number;
  clicks?: number;
  cost?: number;
  revenue_fc?: number;
  impressions_fc?: number;
  clicks_fc?: number;
  cost_fc?: number;
}
