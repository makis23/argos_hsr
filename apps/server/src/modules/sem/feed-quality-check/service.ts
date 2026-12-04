// apps/server/src/modules/sem/feed-quality-check/service.ts

import { EventEmitter } from 'events';
import { FeedQualityStreamProcessor } from './services/StreamProcessor';
import { AnalysisResult, ProcessingProgress } from '@argos/types';
import { CheckerId } from './checkers';
import { log } from '../../../utils/log';

export class FeedQualityService extends EventEmitter {
  private readonly streamProcessor: FeedQualityStreamProcessor;
  private lastProgressEmitted: number = 0;
  private readonly PROGRESS_THROTTLE_MS: number = 500; // Throttle to 500ms

  constructor(enabledChecks: CheckerId[]) {
    super();
    log.info('feed-quality-check', `Initializing FeedQualityService with ${enabledChecks.length} checks`);
    this.streamProcessor = new FeedQualityStreamProcessor(enabledChecks);
  }

  async analyzeFile(filePath: string): Promise<AnalysisResult> {
    log.info('feed-quality-check', `FeedQualityService: Starting analysis for ${filePath}`);
    
    try {
      // Reset progress tracking
      this.lastProgressEmitted = 0;
      
      return await this.streamProcessor.processFile(filePath, 
        (progress: ProcessingProgress) => {
          // Current time for throttling
          const now = Date.now();
          //
          // Always emit progress for stage changes, first update, or completion
          const isFirstUpdate = progress.processed === 0 || progress.processed === 1;
          const isCompletion = progress.total && progress.processed >= progress.total;
          const isStageChange = progress.stage === 'output'; // Final stage 
          
          // Check if we should throttle
          const shouldThrottle = now - this.lastProgressEmitted < this.PROGRESS_THROTTLE_MS;
          
          // Emit if it's an important update or if we're not currently throttling
          if (isFirstUpdate || isCompletion || isStageChange || !shouldThrottle) {
            this.lastProgressEmitted = now;
            
            // For logging purposes
            const percentComplete = progress.total 
              ? Math.floor((progress.processed / progress.total) * 100)
              : 'unknown';
            
            log.info('feed-quality-check', `Emitting progress: ${progress.processed}/${progress.total || '?'} (${percentComplete}%)`);
            
            // Forward progress events
            this.emit('progress', progress);
          }
        }
      );
    } catch (error) {
      log.error('feed-quality-check', 'Analysis failed:', error);
      throw error;
    }
  }
}