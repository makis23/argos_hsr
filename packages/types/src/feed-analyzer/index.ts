// packages/types/src/feed-analyzer/index.ts


import * as StreamModule from './stream';
export * from './search-terms';
export * from './google-ads';
export * from './feed-item';

export type {
  StreamConfig,
  ChunkResult,
  StreamProcessorOptions,
  ProgressCallback,
  StreamResult,
} from './stream';


export type StreamProcessingProgress = StreamModule.ProcessingProgress;

export interface FeedItem {
  id: string;
  title?: string;
  description?: string;
  brand?: string;
  size?: string;
  color?: string;
  material?: string;
  google_product_category?: string;
  product_type?: string;
  gender?: string;
  age_group?: string;
  gtin?: string;
  mpn?: string;
  condition?: string;
  availability?: string;
  price?: string;
  link?: string;
  image_link?: string;
  [key: string]: string | undefined;
}
  
export interface ErrorResult {
  id: string;
  errorType: string;
  details: string;
  affectedField: string;
  value: string;
  isFlagged?: boolean; 
}
  
export interface AnalysisResult {
  totalProducts: number;
  errorCounts: { [key: string]: number };
  errors: ErrorResult[];
  processingTime: number;
}
  
export interface UploadResponse {
  success: boolean;
  message?: string;
  fileName?: string;
  generatedFileName?: string;
  originalFileName?: string;
  totalItems?: number;
  fileType?: 'csv' | 'tsv' | 'zip' | 'unknown';
  needsExtraction?: boolean;
  error?: string;
  useGcs?: boolean; 
}
  
export interface CheckItem {
  id: string;
  name: string;
  category: string;
  enabled: boolean;
}
  
export interface CheckCategory {
  name: string;
  order: number;
  checks: CheckItem[];
}