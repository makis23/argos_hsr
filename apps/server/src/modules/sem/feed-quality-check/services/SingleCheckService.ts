// apps/server/src/modules/sem/feed-quality-check/services/SingleCheckService.ts
import { EventEmitter } from 'events';
import fs from 'fs';
import {
  FeedItem,
  ErrorResult,
  AnalysisResult,
  ProcessingProgress,
  ProgressCallback,
  StreamConfig,
} from '@argos/types';
import { MemoryManager, StreamError, defaultStreamConfig } from '../../shared/utils/StreamUtils';
import { CheckerId, checkerMap } from '../checkers';
import { feedParserService } from './FeedParserService';
import { log } from '../../../../utils/log';

export class FeedQualitySingleCheckService extends EventEmitter {
  private memoryManager: MemoryManager;
  private config: StreamConfig;
  private checker: (item: FeedItem, idCounts?: Map<string, number>) => ErrorResult | null | ErrorResult[];
  private checkId: CheckerId;
  private batchSize: number = 500; // Process items in smaller batches to reduce memory pressure
  private batchDelay: number = 10; // Small delay between batches in ms

  constructor(checkId: CheckerId) {
    super();
    this.config = { ...defaultStreamConfig };
    this.memoryManager = new MemoryManager(this.config.maxMemoryUsage);
    this.checkId = checkId;
    
    // Get the specific checker function
    if (!checkerMap[checkId]) {
      throw new Error(`Invalid check ID: ${checkId}`);
    }
    
    this.checker = checkerMap[checkId];
    log.info('feed-quality-check', `SingleCheckService initialized for check: ${checkId}`);
  }

 
public async analyzeSingleCheck(
  fileName: string
): Promise<AnalysisResult> {
  log.info('feed-quality-check', `Starting file processing for check ${this.checkId}: ${fileName}`);
  const startTime = Date.now();
  
  try {
    // Step 1: Parse the file and collect all items - now uses the shared parser service
    const { feedItems, totalProducts } = await feedParserService.parseFeedFile(
      fileName, 
      (progress: ProcessingProgress) => this.emit('progress', progress)
    );
    
    log.info('feed-quality-check', `Using ${feedItems.length} items from file for check ${this.checkId}`);
    
    // Force garbage collection before processing the check
    try {
      if ((global as any).gc) {
        log.info('feed-quality-check', 'Running garbage collection before check');
        (global as any).gc();
      }
    } catch (e) {
      log.info('feed-quality-check', 'Could not force garbage collection, continuing anyway');
    }
    
    // Step 2: Process all items for this specific check in batches
    const errorResults = await this.processItemsInBatches(feedItems, 
      (progress: ProcessingProgress) => this.emit('progress', progress));
    
    log.info('feed-quality-check', `Found ${errorResults.length} errors for check ${this.checkId}`);
    
    // Step 3: Aggregate error counts
    const errorCounts = this.countErrors(errorResults);
    
    // Calculate processing time
    const processingTime = Date.now() - startTime;
    
    // Force final GC
    try {
      if ((global as any).gc) {
        log.info('feed-quality-check', 'Running final garbage collection after check');
        (global as any).gc();
      }
    } catch (e) {
      log.info('feed-quality-check', 'Could not force garbage collection');
    }
    
    // Return analysis results for just this check
    return {
      totalProducts,
      errorCounts,
      errors: errorResults,
      processingTime
    };
  } catch (error) {
    log.error('feed-quality-check', `Error processing file for check ${this.checkId}:`, error);
    if (error instanceof StreamError) {
      throw error;
    }
    throw new StreamError(
      'Failed to process file', 
      'unknown',
      { message: error instanceof Error ? error.message : String(error) }
    );
  }
}

  /**
   * Process items in batches to reduce memory pressure   
   */
  private async processItemsInBatches(
    feedItems: FeedItem[],
    onProgress: ProgressCallback
  ): Promise<ErrorResult[]> {
    log.info('feed-quality-check', `Processing ${feedItems.length} items in batches of ${this.batchSize} for check ${this.checkId}`);
    const startTime = Date.now();
    const errors: ErrorResult[] = [];
    
    // Track unique product IDs to handle duplicates
    const idCounts = new Map<string, number>();
    
    // Calculate total batches
    const totalBatches = Math.ceil(feedItems.length / this.batchSize);
    
    // Process in batches
    for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
      const start = batchIndex * this.batchSize;
      const end = Math.min(start + this.batchSize, feedItems.length);
      const batchItems = feedItems.slice(start, end);
      
      // Report batch progress
      onProgress({
        stage: 'processing',
        processed: start,
        total: feedItems.length,
        timestamp: Date.now(),
        elapsedTime: Date.now() - startTime,
        message: `Processing batch ${batchIndex + 1}/${totalBatches} (items ${start + 1}-${end}) for check ${this.checkId}`
      });
      
      // Process each item in the batch
      const batchErrors = await this.processBatch(batchItems, idCounts);
      
      // Add batch errors to total errors - avoid concat for large arrays
      for (const error of batchErrors) {
        errors.push(error);
      }
      
      // Check memory after each batch and run GC if needed
      if (this.memoryManager.isMemoryWarning()) {
        this.memoryManager.forceGC();
      }
      
      // Small delay between batches to allow other operations and GC
      if (batchIndex < totalBatches - 1) {
        await new Promise(resolve => setTimeout(resolve, this.batchDelay));
      }
      
      // Run GC after every 5 batches regardless of memory warning
      if (batchIndex % 5 === 0 && batchIndex > 0) {
        try {
          if ((global as any).gc) {
        
            (global as any).gc();
          }
        } catch (e) {
          // Ignore GC errors
        }
      }
    }
    
    // Report completion
    onProgress({
      stage: 'output',
      processed: feedItems.length,
      total: feedItems.length,
      timestamp: Date.now(),
      elapsedTime: Date.now() - startTime,
      message: `Completed analyzing ${feedItems.length} items, found ${errors.length} errors for check ${this.checkId}`
    });
    
    return errors;
  }
  
  /**
   * Process a single batch of items
   */
  private async processBatch(
    batchItems: FeedItem[],
    idCounts: Map<string, number>
  ): Promise<ErrorResult[]> {
    return new Promise((resolve) => {
      // Use setImmediate to avoid blocking the event loop
      setImmediate(() => {
        const batchErrors: ErrorResult[] = [];
        
        for (let i = 0; i < batchItems.length; i++) {
          const item = batchItems[i];
          
          // Skip if item is undefined or null
          if (!item) continue;
          
          try {
            // Run the specific checker on this item
            const result = this.checker(item, idCounts);
            if (result) {
              if (Array.isArray(result)) {
                for (const r of result) {
                  batchErrors.push(r);
                }
              } else {
                batchErrors.push(result);
              }
            }
          } catch (err) {
            log.error('feed-quality-check', `Checker error for ${this.checkId}:`, err);
            // Add an error about the failed checker
            if (item.id) {
              batchErrors.push({
                id: item.id,
                errorType: `Checker Error (${this.checkId})`,
                details: `Error running checker: ${err instanceof Error ? err.message : String(err)}`,
                affectedField: 'unknown',
                value: 'unknown'
              });
            }
          }
        }
        
        resolve(batchErrors);
      });
    });
  }

  /**
   * Count errors by type
   */
  private countErrors(errors: ErrorResult[]): { [key: string]: number } {
    const errorCounts: { [key: string]: number } = {};
    
    for (const error of errors) {
      const { errorType } = error;
      if (errorCounts[errorType]) {
        errorCounts[errorType]++;
      } else {
        errorCounts[errorType] = 1;
      }
    }
    
    return errorCounts;
  }
}