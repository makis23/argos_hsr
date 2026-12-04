export interface SemAdsTable {
  data_date: string;
  site_id: number | string;
  website: string;
  account_id: string;
  campaign_name: string;
  campaign_type: string | null;
  campaign_id: number | string;
  label_names: string | null;
  impressions: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversion_value: number | null;
  lag: number;
  Tier: string | null;
  Period: string;
  target: number | null;
  channel?: string;
}

export interface Target {
  brand: number;
  a: number;
  b: number;
  c: number;
}

export interface DateRange {
  from: Date;
  to: Date;
}





export interface ISemSummaryProps {
  dateRange: { from: string; to: string } | undefined;
  website: string;
  clientId: string;
  comparison: string;
  loading?: boolean;
  useLag?: boolean;
}

// Moved from apps/client/src/types/sem-summary.ts

export interface AggregatedDataItem {
  date: string;
  period: string; 
  revenue: number;
  Tier: string;
}

export interface ISemRow {
  Tier: string;          
  Period: string;        
  cost: number;
  clicks: number;
  conversions: number;
  conversion_value: number;
  target: string;         
}

export interface IAggregatedRow {
  tier: string;      
  cost: number;       
  clicks: number;     
  conversions: number;
  revenue: number;    
  ratio: number;      
  cos: number;        
  target: string;     
}

export interface IPlatformData {
  type: string
  data: any[]
  Period: string
}
