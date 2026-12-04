// packages/types/src/reality-check.ts
export interface OverspendTier {
    clientName: string;
    website: string;
    channel: string;
    tier: string;
    cost: number;
    conversions: number;
    revenue: number;
    target: number;
    cos: number;
    overspend: number;
  }
  
  export interface CampaignData {
    clientName: string; 
    website: string;
    channel: string;
    tier: string;
    campaign: string;
    data_date: string;
    cost: number;
    clicks: number;
    conversions: number;
    revenue: number;
    target: number;
    cos: number;
    overspend: number;
  }
  
  export interface DailyOverspend {
    date: string;
    overspend: number;
    cumulativeOverspend: number;
  }
  
  export interface RealityCheckResponse {
    tierData: OverspendTier[];
    campaignData: CampaignData[];
    dailyTrend: DailyOverspend[];
  }