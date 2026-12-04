// apps/server/src/modules/sem/feed-quality-check/services/StreamProcessor.ts
import fs from 'fs';
import { parse, Options as ParseOptions } from 'csv-parse';
import {
  FeedItem,
  ErrorResult,
  AnalysisResult,
  ProcessingProgress,
  ProgressCallback,
  StreamConfig,
} from '@argos/types';
import { MemoryManager, StreamError, defaultStreamConfig } from '../../shared/utils/StreamUtils';
import { CheckerName, checkerMap } from '../checkers';
import { feedParserService } from './FeedParserService';
import { log } from '../../../../utils/log';

// Updated type definition for checker functions to accept optional idCounts parameter
type CheckerFunction = (item: FeedItem, idCounts?: Map<string, number>) => ErrorResult | null | ErrorResult[];

export class FeedQualityStreamProcessor {
  private memoryManager: MemoryManager;
  private config: StreamConfig;
  private checkers: CheckerFunction[];

  constructor(enabledChecks: CheckerName[] = []) {
    this.config = { ...defaultStreamConfig };
    this.memoryManager = new MemoryManager(this.config.maxMemoryUsage);
    
    // If no checks are specified, use all available checkers
    if (enabledChecks.length === 0) {
      this.checkers = Object.values(checkerMap) as CheckerFunction[];
    } else {
      this.checkers = enabledChecks.map(id => checkerMap[id] as CheckerFunction);
    }
    
    log.info('feed-quality-check', `StreamProcessor initialized with ${this.checkers.length} checkers`);
  }

  /**
   * Process a feed file and return analysis results
   */
  public async processFile(
    fileName: string, 
    onProgress: ProgressCallback
  ): Promise<AnalysisResult> {
    log.info('feed-quality-check', `Starting file processing: ${fileName}`);
    const startTime = Date.now();
    
    try {
      // Step 1: Parse the file and collect all items using feedParserService
      const { feedItems, totalProducts } = await feedParserService.parseFeedFile(fileName, onProgress);
      log.info('feed-quality-check', `Parsed ${feedItems.length} items from file`);
      
      // Step 2: Process all items through checkers
      const errorResults = this.processItems(feedItems, onProgress);
      log.info('feed-quality-check', `Found ${errorResults.length} errors across all items`);
      
      // Step 3: Aggregate error counts
      const errorCounts = this.countErrors(errorResults);
      
      // Calculate processing time
      const processingTime = Date.now() - startTime;
      
      // Return analysis results
      return {
        totalProducts,
        errorCounts,
        errors: errorResults,
        processingTime
      };
    } catch (error) {
      log.error('feed-quality-check', 'Error processing file:', error);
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
   * Process feed items through checkers
   */
  private processItems(
    feedItems: FeedItem[],
    onProgress: ProgressCallback
  ): ErrorResult[] {
    log.info('feed-quality-check', `Processing ${feedItems.length} items through ${this.checkers.length} checkers`);
    const startTime = Date.now();
    const allErrors: ErrorResult[] = [];
    
    // Track unique product IDs to handle duplicates
    const idCounts = new Map<string, number>();
    
    // Process each item
    for (let i = 0; i < feedItems.length; i++) {
      const item = feedItems[i];
      
      // Report progress periodically
      if (i % 100 === 0) {
        onProgress({
          stage: 'processing',
          processed: i,
          total: feedItems.length,
          timestamp: Date.now(),
          elapsedTime: Date.now() - startTime,
          message: `Analyzing item ${i} of ${feedItems.length}`
        });
      }
      
      // Skip if item is undefined or null (defensive)
      if (!item) continue;
      
      // Run all enabled checkers on this item
      for (const checker of this.checkers) {
        try {
          // Pass idCounts map to checker function
          const error = checker(item, idCounts);
          if (error) {
            if (Array.isArray(error)) {
              // Handle checkers that return arrays of errors
              allErrors.push(...error);
            } else {
              allErrors.push(error);
            }
          }
        } catch (err) {
          log.error('feed-quality-check', 'Checker error:', err);
          // Add an error about the failed checker (ensuring item.id exists first)
          if (item.id) {
            allErrors.push({
              id: item.id,
              errorType: 'Checker Error',
              details: `Error running checker: ${err instanceof Error ? err.message : String(err)}`,
              affectedField: 'unknown',
              value: 'unknown'
            });
          }
        }
      }
      
      // Periodically check memory usage
      if (i % 500 === 0 && this.memoryManager.isMemoryWarning()) {
        this.memoryManager.forceGC();
      }
    }
    
    // Report completion
    onProgress({
      stage: 'output',
      processed: feedItems.length,
      total: feedItems.length,
      timestamp: Date.now(),
      elapsedTime: Date.now() - startTime,
      message: `Completed analyzing ${feedItems.length} items, found ${allErrors.length} errors`
    });
    
    return allErrors;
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