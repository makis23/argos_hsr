// packages/types/src/seo/keyword-performance.ts

export interface KeywordPerformanceData {
  searchQuery: string;
  landingPage: string;
  impressions: number;
  clicks: number;
  avgPosition?: number;
  awrRank?: number;
  googleAdsCost?: number;
  googleAdsConversionValue?: number;
  cos?: number;
}
  
  export interface KeywordPerformanceResponse {
    success: boolean;
    data?: KeywordPerformanceData[];
    error?: string;
  }

  /**
 * Response type for subsequent chunks of keyword data
 */
export interface NextKeywordDataResponse {
  success: boolean;
  data: KeywordPerformanceData[];
  hasMore: boolean;
  error?: string;
  details?: string;
}


/**
 * Response type for the initial chunk of keyword data
 */
export interface InitialKeywordDataResponse {
  success: boolean;
  data: KeywordPerformanceData[];
  streamId: string;
  hasMore: boolean;
  error?: string;
  details?: string;
}



/**
 * Type definition for the async generator used to stream keyword data
 */
export type KeywordDataStream = AsyncGenerator<KeywordPerformanceData[], void, unknown>;
