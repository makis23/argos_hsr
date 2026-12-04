// packages/types/src/seo/r-api/index.ts

export interface RApiForecastPoint {
    week: string;
    type: 'Observed' | 'Plan';
    impressions: number;
    clicks: number;
    ctr: number;
    revenue: number;
    rps: number;
    position: number;
    
    // Forecast columns (added by R API)
    impressions_fc?: number;
    clicks_fc?: number;
    ctr_fc?: number;
    revenue_fc?: number;
    rps_fc?: number;
    position_fc?: number;
    
    // Residual columns (added by R API)
    impressions_resid?: number;
    clicks_resid?: number;
    ctr_resid?: number;
    revenue_resid?: number;
    rps_resid?: number;
    position_resid?: number;
  }
  
  export interface RApiResponse {
    data: RApiForecastPoint[];
    summary?: any; // Optional summary data
  }