// packages/types/src/feed-analyzer/search-terms.ts
import { FeedItem } from './index';


export interface SearchTermMatch {
  id: string;
  productName: string;
}
 

export interface KeywordMetrics {
  avgMonthlySearches: number;
  competition: 'HIGH' | 'MEDIUM' | 'LOW';
  competitionIndex: number;
  lowTopPageBid?: number;
  highTopPageBid?: number;
}

export interface SearchTerm {
  id: string;
  searchTerm: string;
  pattern: string;
  matchingProducts: SearchTermMatch[];
  estimatedVolume: number;
  keywordMetrics?: KeywordMetrics;
}

export interface ProcessingProgress {
  stage: 'input' | 'processing' | 'output';
  processed: number;
  total?: number;
  timestamp: number;
  elapsedTime?: number;
  memoryUsage?: number;
  message?: string;
  partialResults?: SearchTermsResult;
}

export interface AttributePattern {
  name: string;
  attributes: string[];
  priority?: number;
}
  
  export interface SearchTermsProgress {
    stage: 'attribute' | 'description';
    current: number;
    total: number;
    message?: string;
  }
  
  export interface SearchTermsConfig {
    attributePatterns: AttributePattern[];
    minMatchingProducts: number;
    useSearchVolumes: boolean;
    maxCombinationSize?: number; 
    chunkSize?: number;
    maxMemoryUsage?: number;
  }
  
  export interface SearchTermsResult {
    terms: SearchTerm[];
    totalProducts: number;
    processingTime: number;
    isPartial?: boolean;
  }
  
  
  export type SearchTermsProgressCallback = (
    progress: SearchTermsProgress
  ) => void;
  

  
  export interface SearchTermMap {
    products: Set<any>;
    originalTerm: string;
    pattern: string;
  }

  export interface Product {
    id: string;
    productName: string;
}