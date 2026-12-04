// packages/types/src/search-term-grader.ts

export interface Campaign {
    id: string;
    name: string;
  }

  
  export interface SearchTermGraderConfig {
    nGramSize: number;
    minCos: number;
    minClicks: number;
    campaignName?: string;
    campaignConditions?: string;
    blacklist: string[];
  }
  

  export interface NgramData {
    ngram: string;
    impressions: number;
    clicks: number;
    conversions: number;
    revenue: number;
    cost: number;
    campaigns: string[];
    ctr: number;
    cpc: number;
    vpc: number;
    cos: number;
    grossProfit: number;
  }
  
  export interface SearchTermGraderResponse {
    success: boolean;
    data?: NgramData[];
    count?: number;
    error?: string;
  }