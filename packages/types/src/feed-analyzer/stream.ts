// packages/types/src/feed-analyzer/stream.ts

export interface StreamConfig {
  chunkSize: number;
  maxMemoryUsage: number;
  progressInterval: number;
  bufferSize: number;
}

export interface ProcessingProgress {
  stage: 'input' | 'processing' | 'output';
  processed: number;
  total?: number;
  timestamp: number;
  memoryUsage?: number;
  message?: string;
  elapsedTime?: number; 
}

export interface ChunkResult<T> {
  data: T[];
  errors: Error[];
  memoryUsage: number;
}

export interface StreamProcessorOptions {
  chunkSize?: number;
  maxMemoryUsage?: number;
  progressInterval?: number;
  bufferSize?: number;
}

export type ProgressCallback = (progress: ProcessingProgress) => void;

export interface StreamResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  progress?: ProcessingProgress;
}