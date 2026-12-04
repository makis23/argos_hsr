// apps/server/src/modules/sem/shared/utils/StreamUtils.ts
import { Transform, TransformCallback } from 'stream';
import { ProcessingProgress, ProgressCallback, StreamConfig } from '@argos/types';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

// Default configuration with values from environment variables - reduced chunk size
export const defaultStreamConfig: StreamConfig = {
  chunkSize: parseInt(process.env.STREAM_CHUNK_SIZE || '500', 10), // Smaller chunks for better memory management
  maxMemoryUsage: parseInt(process.env.STREAM_MAX_MEMORY_MB || '512', 10) * 1024 * 1024, // MB to bytes
  progressInterval: parseInt(process.env.STREAM_PROGRESS_INTERVAL_MS || '500', 10),
  bufferSize: parseInt(process.env.STREAM_BUFFER_SIZE_MB || '50', 10) * 1024 * 1024, // MB to bytes
};

/**
 * Custom error class for stream processing failures
 */
export class StreamError extends Error {
  constructor(
    message: string,
    public stage: string,
    public details?: any
  ) {
    super(message);
    this.name = 'StreamError';
    
    // Capture stack trace
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, StreamError);
    }
  }
}

/**
 * Memory usage tracking and optimization
 */
export class MemoryManager {
  private lastCheck: number = 0;
  private checkInterval: number = 2000; // Check memory more frequently (every 2 seconds)
  private warningThreshold: number;
  private criticalThreshold: number;
  private lastGcTime: number = 0;
  private gcMinInterval: number = 10000; // Minimum time between forced GC calls (10 seconds)

  constructor(private maxMemoryUsage: number) {
    // Warning at 70% of max allowed memory
    this.warningThreshold = maxMemoryUsage * 0.7;
    // Critical at 85% of max allowed memory
    this.criticalThreshold = maxMemoryUsage * 0.85;
    log.info('shared', `MemoryManager initialized with max ${Math.round(maxMemoryUsage / (1024*1024))}MB, warning at ${Math.round(this.warningThreshold / (1024*1024))}MB, critical at ${Math.round(this.criticalThreshold / (1024*1024))}MB`);
  }

  /**
   * Get current heap usage
   */
  public getCurrentUsage(): number {
    const memoryUsage = process.memoryUsage();
    return memoryUsage.heapUsed;
  }

  /**
   * Check if memory usage is nearing the warning threshold
   */
  public isMemoryWarning(): boolean {
    const now = Date.now();
    
    // Only check periodically to reduce overhead
    if (now - this.lastCheck < this.checkInterval) {
      return false;
    }
    
    this.lastCheck = now;
    const currentUsage = this.getCurrentUsage();
    const isWarning = currentUsage > this.warningThreshold;
    
    if (isWarning) {
      log.info('shared', `Memory warning: ${Math.round(currentUsage / (1024*1024))}MB used, threshold is ${Math.round(this.warningThreshold / (1024*1024))}MB`);
    }
    
    // Check if we're at critical level and need an emergency GC
    if (currentUsage > this.criticalThreshold) {
      log.info('shared', `CRITICAL memory usage: ${Math.round(currentUsage / (1024*1024))}MB used!`);
      this.forceGC(true); // Force GC even if recently called
    }
    
    // Return true if we're above the warning threshold
    return isWarning;
  }

  /**
   * Force garbage collection if available
   */
  public forceGC(emergency: boolean = false): void {
    const now = Date.now();
    
    // Don't run GC too frequently unless it's an emergency
    if (!emergency && now - this.lastGcTime < this.gcMinInterval) {
      log.info('shared', `Skipping GC, last run was ${Math.round((now - this.lastGcTime)/1000)}s ago`);
      return;
    }
    
    if ((global as any).gc) {
      const currentUsage = this.getCurrentUsage();
      log.info('shared', `Running garbage collection at ${Math.round(currentUsage / (1024*1024))}MB heap usage`);
      
      // Set last GC time before running GC
      this.lastGcTime = now;
      
      try {
        (global as any).gc();
        
        // Log memory usage after GC
        const afterGcUsage = this.getCurrentUsage();
        const freed = currentUsage - afterGcUsage;
        log.info('shared', `After GC: ${Math.round(afterGcUsage / (1024*1024))}MB heap usage (freed ${Math.round(freed / (1024*1024))}MB)`);
        
        // If we freed very little memory, try running GC again with different flags
        if (freed < 1024 * 1024 * 10) { // Less than 10MB freed
          log.info('shared', 'First GC pass had minimal effect, trying more aggressive collection...');
          setTimeout(() => {
            try {
              // Use a second GC pass with more aggressive parameters
              (global as any).gc(true); // Full garbage collection
              
              const finalUsage = this.getCurrentUsage();
              log.info('shared', `After aggressive GC: ${Math.round(finalUsage / (1024*1024))}MB heap usage (total freed ${Math.round((currentUsage - finalUsage) / (1024*1024))}MB)`);
            } catch (error) {
              log.error('shared', 'Error during aggressive garbage collection:', error);
            }
          }, 100); // Small delay before aggressive GC
        }
      } catch (error) {
        log.error('shared', 'Error during garbage collection:', error);
      }
    } else {
      log.info('shared', 'Garbage collection not available. Start with --expose-gc flag.');
    }
  }
}

/**
 * Transform stream that processes items in batches
 */
export class ChunkTransform<T> extends Transform {
  private chunk: T[] = [];
  private totalProcessed: number = 0;
  private lastProgressUpdate: number = 0;
  private startTime: number = Date.now();
  private memoryManager: MemoryManager;
  private batchCount: number = 0; // Track batch count for periodic GC

  constructor(
    private config: StreamConfig,
    private onProgress: ProgressCallback
  ) {
    super({ objectMode: true });
    this.memoryManager = new MemoryManager(config.maxMemoryUsage);
  }

  _transform(item: T, _encoding: string, callback: TransformCallback): void {
    try {
      // Add item to current chunk
      this.chunk.push(item);
      this.totalProcessed++;
      
      // Report progress at configured intervals with rate limiting
      const now = Date.now();
      // Only send progress updates every progressInterval milliseconds
      if (now - this.lastProgressUpdate >= this.config.progressInterval) {
        this.lastProgressUpdate = now;
        
        this.onProgress({
          stage: 'input',
          processed: this.totalProcessed,
          timestamp: now,
          elapsedTime: now - this.startTime,
          memoryUsage: this.memoryManager.getCurrentUsage(),
          message: `Processing item ${this.totalProcessed}`
        });
        
        // Check memory usage and handle if necessary
        if (this.memoryManager.isMemoryWarning()) {
          this.memoryManager.forceGC();
        }
      }
      
      // Process chunks when they reach the configured size
      if (this.chunk.length >= this.config.chunkSize) {
        const currentChunk = this.chunk;
        this.chunk = [];
        this.batchCount++;
        
        // Perform GC after every 5 batches to prevent memory buildup
        if (this.batchCount % 5 === 0) {
          setImmediate(() => this.memoryManager.forceGC());
        }
        
        callback(null, currentChunk);
      } else {
        callback();
      }
    } catch (error) {
      log.error('shared', 'Error in transform:', error);
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  }

  _flush(callback: TransformCallback): void {
    try {
      // Process any remaining items in the final chunk
      if (this.chunk.length > 0) {
        const finalChunk = this.chunk;
        this.chunk = [];
        
        // Final progress update
        this.onProgress({
          stage: 'input',
          processed: this.totalProcessed,
          timestamp: Date.now(),
          elapsedTime: Date.now() - this.startTime,
          memoryUsage: this.memoryManager.getCurrentUsage(),
          message: `Completed processing ${this.totalProcessed} items`
        });
        
        callback(null, finalChunk);
      } else {
        callback();
      }
      
      // Force GC after flush to clean up resources
      setImmediate(() => this.memoryManager.forceGC());
    } catch (error) {
      log.error('shared', 'Error in flush:', error);
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  }
}