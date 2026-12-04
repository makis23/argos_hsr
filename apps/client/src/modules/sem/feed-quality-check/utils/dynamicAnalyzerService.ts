// apps/client/src/modules/sem/feed-quality-check/utils/dynamicAnalyzerService.ts
import type { AnalysisResult, ErrorResult, UploadResponse } from '@argos/types';
import env from '@/config/env';

type ProgressCallback = (message: string, currentCheck?: number, totalChecks?: number) => void;







type ResultCallback = (partialResults: Partial<AnalysisResult>) => void;

/**
 * Dynamic analyzer service that processes checks one by one with memory optimization
 */
export class DynamicAnalyzerService {
  private eventSource: EventSource | null = null;
  private readonly checks: string[];
  private readonly fileName: string;
  private readonly useGcs: boolean;
  private onProgress: ProgressCallback;
  private onResult: ResultCallback;
  private processingStartTime: number = 0;
  private currentCheckIndex: number = 0;
  private isAnalyzing: boolean = false;
  private totalErrors: ErrorResult[] = [];
  private errorCounts: { [key: string]: number } = {};
  private totalProducts: number = 0;
  private abortController: AbortController | null = null;
  private firstCheck: boolean = true; // Track if this is the first check being processed
  private checkResultsCache = new Map<string, any>(); // Cache check results to reduce memory pressure
  
  // <-- ADDED: Store the promise's resolve/reject functions
  private resolve: (value: AnalysisResult | PromiseLike<AnalysisResult>) => void;
  private reject: (reason?: any) => void;

  constructor(
    fileName: string, 
    checks: string[], 
    onProgress: ProgressCallback,
    onResult: ResultCallback,
    useGcs: boolean = false,
    // <-- ADDED: Accept resolve/reject in the constructor
    resolve: (value: AnalysisResult | PromiseLike<AnalysisResult>) => void,
    reject: (reason?: any) => void
  ) {
    this.fileName = fileName;
    this.checks = checks;
    this.onProgress = onProgress;
    this.onResult = onResult;
    this.useGcs = useGcs;
    // <-- ADDED: Assign them
    this.resolve = resolve;
    this.reject = reject;
  }

  /**
   * Start the analysis process
   */
  public async start(): Promise<void> {
    if (this.isAnalyzing) {
      // <-- MODIFIED: Use the stored reject
      this.reject(new Error('Analysis already in progress'));
      return;
    }

    this.isAnalyzing = true;
    this.processingStartTime = Date.now();
    this.currentCheckIndex = 0;
    this.totalErrors = [];
    this.errorCounts = {};
    this.firstCheck = true;
    this.checkResultsCache.clear();

    // Process the first check
    await this.processNextCheck();
  }






/**
 * Process the next check in the queue
 */
private async processNextCheck(): Promise<void> {
  if (this.currentCheckIndex >= this.checks.length) {
    // All checks completed
    this.finish();
    return;
  }

  const currentCheck = this.checks[this.currentCheckIndex];
  if (!currentCheck) {
    this.currentCheckIndex++;
    await this.processNextCheck();
    return;
  }
  
  // Update progress with check index
  this.onProgress(
    `Running check ${this.currentCheckIndex + 1}/${this.checks.length}: ${currentCheck}`,
    this.currentCheckIndex + 1,
    this.checks.length
  );

  try {
    // Wait 1 second between check executions to allow resources to be freed
    if (this.currentCheckIndex > 0) {
      this.onProgress(
        `Giving the system time to release resources...`,
        this.currentCheckIndex,
        this.checks.length
      );
      await new Promise(resolve => setTimeout(resolve, 1000));

      // Force browser garbage collection indirectly by emptying arrays, etc.
      this.freeMemory();
    }

    await this.runSingleCheck(currentCheck);
  } catch (error) {
    console.error(`Error running check ${currentCheck}:`, error);
    
    this.onProgress(
      `Check ${currentCheck} failed. Continuing with next check...`,
      this.currentCheckIndex + 1,
      this.checks.length
    );
    this.currentCheckIndex++;
    await this.processNextCheck();
  }
}



















  /**
   * Free memory between checks
   */
  private freeMemory(): void {
    // Clear any cached data from previous checks that's no longer needed
    if (this.currentCheckIndex > 1) {
      const previousCheck = this.checks[this.currentCheckIndex - 2];
      if (previousCheck) {
        this.checkResultsCache.delete(previousCheck);
      }
    }

    // Request garbage collection indirectly by creating pressure
    if (this.checkResultsCache.size > 5) {
      this.checkResultsCache.clear();
    }
  }

 

/**
 * Run a single check
 */
private async runSingleCheck(check: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const uniqueId = Date.now();
    const url = `${env.API_URL}/api/product-data/feed-quality-check/analyze-single-check?fileName=${encodeURIComponent(this.fileName)}&check=${encodeURIComponent(check)}&uniqueId=${uniqueId}&useGcs=${this.useGcs}`;
    
    try {
      this.abortController = new AbortController();
      
      this.eventSource = new EventSource(url, { withCredentials: true });
      
      const timeout = setTimeout(() => {
        if (this.eventSource) {
          this.closeEventSource();
          reject(new Error(`Timeout while processing check: ${check}`));
        }
      }, 120000);
      
      this.eventSource.onopen = () => {
        this.onProgress(
          `Running check: ${check}...`,
          this.currentCheckIndex + 1,
          this.checks.length
        );
      };
      
      this.eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          
          if (data.progress) {
            if (data.progress.message && data.progress.message.includes("cached")) {
              if (this.firstCheck) {
                this.onProgress(
                  `First parse completed, using cached data for remaining checks`,
                  this.currentCheckIndex + 1,
                  this.checks.length
                );
              } else {
                this.onProgress(
                  `Using cached data for check: ${check}`,
                  this.currentCheckIndex + 1,
                  this.checks.length
                );
              }
            } else if (data.progress.message) {
              this.onProgress(
                data.progress.message,
                this.currentCheckIndex + 1,
                this.checks.length
              );
            }
            
            if (data.progress.total && this.totalProducts === 0) {
              this.totalProducts = data.progress.total;
            }
          }
          
          if (data.completed && data.results) {
            clearTimeout(timeout);
            
            this.checkResultsCache.set(check, data.results);
            
            this.processCheckResults(data.results);
            this.closeEventSource();
            this.currentCheckIndex++;
            this.firstCheck = false;
            resolve();
            
            setTimeout(() => {
              this.processNextCheck();
            }, 200);
          }
          
          if (data.error) {
            clearTimeout(timeout);
            this.closeEventSource();
            reject(new Error(data.error));
          }
        } catch (error) {
          clearTimeout(timeout);
          this.closeEventSource();
          reject(new Error('Error processing server response'));
        }
      };
      
      this.eventSource.onerror = (error) => {
        clearTimeout(timeout);
        this.closeEventSource();
        reject(new Error('Connection error'));
      };
      
    } catch (error) {
      this.closeEventSource();
      reject(error);
    }
  });
}







  /**
   * Process results from a single check
   */
  private processCheckResults(results: AnalysisResult): void {
    // Update total products if not set yet
    if (this.totalProducts === 0 && results.totalProducts) {
      this.totalProducts = results.totalProducts;
    }
    
    // Add new errors to total errors, ensuring no duplicates
    const errorIds = new Set(this.totalErrors.map(e => `${e.id}-${e.errorType}-${e.affectedField}`));
    const newErrors = results.errors.filter(error => 
      !errorIds.has(`${error.id}-${error.errorType}-${error.affectedField}`)
    );
    
    // Avoid array concatenation for large arrays - use push instead
    for (const error of newErrors) {
      this.totalErrors.push(error);
    }
    
    // Update error counts
    Object.entries(results.errorCounts).forEach(([errorType, count]) => {
      this.errorCounts[errorType] = (this.errorCounts[errorType] || 0) + count;
    });
    
    // Log progress (reduced logging to minimize overhead)
    console.log(`Added ${newErrors.length} errors. Total: ${this.totalErrors.length}`);
    
    // Send partial results to callback
    this.onResult({
      totalProducts: this.totalProducts,
      errors: this.totalErrors,
      errorCounts: { ...this.errorCounts },
      processingTime: Date.now() - this.processingStartTime
    });
  }

  /**
   * Close the event source connection
   */
  private closeEventSource(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

 
/**
 * Finish the analysis process
 */
private finish(): void {
  const finalErrorCounts: { [key: string]: number } = {};
  this.totalErrors.forEach(error => {
    finalErrorCounts[error.errorType] = (finalErrorCounts[error.errorType] || 0) + 1;
  });
  
  const errorCountsMatch = Object.keys(this.errorCounts).length === Object.keys(finalErrorCounts).length &&
    Object.keys(this.errorCounts).every(key => 
      this.errorCounts[key] === finalErrorCounts[key]
    );
    
  if (!errorCountsMatch) {
    console.warn('Error counts mismatch - using recalculated counts');
    this.errorCounts = finalErrorCounts;
  }
  
  const finalResults: AnalysisResult = {
    totalProducts: this.totalProducts,
    errors: this.totalErrors,
    errorCounts: this.errorCounts,
    processingTime: Date.now() - this.processingStartTime
  };
  
  this.onResult(finalResults);
  this.isAnalyzing = false;
  this.onProgress(
    `Analysis complete! Found ${this.totalErrors.length} errors across ${Object.keys(this.errorCounts).length} check(s).`,
    this.checks.length,
    this.checks.length
  );
  
  this.cleanupFile();
  this.checkResultsCache.clear();
  this.resolve(finalResults);
}













  private cleanupFile(): void {
    try {
      fetch(`${env.API_URL}/api/product-data/feed-quality-check/cleanup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          fileName: this.fileName,
          useGcs: this.useGcs
        }),
        credentials: 'include'
      }).then(response => {
        if (response.ok) {
          console.log(`Cleanup request sent successfully for file: ${this.fileName}`);
        } else {
          console.error(`Failed to send cleanup request for file: ${this.fileName}`);
        }
      }).catch(error => {
        console.error('Error sending cleanup request:', error);
      });
    } catch (error) {
      console.error('Error triggering file cleanup:', error);
    }
  }


  

/**
 * Cancel the analysis process
 */
public cancel(): void {
  this.closeEventSource();
  this.isAnalyzing = false;
  this.onProgress('Analysis cancelled', 0, this.checks.length);
  this.checkResultsCache.clear();
  this.reject(new Error('Analysis cancelled by user'));
}








}

/**
 * Analyzes a feed file on the server using dynamic analysis approach
 */
export async function analyzeFeedDynamically(
  fileName: string, 
  checks: string[],
  onProgress: ProgressCallback,
  onPartialResults: ResultCallback,
  useGcs: boolean = false
): Promise<AnalysisResult> {
  return new Promise((resolve, reject) => {
    try {
      const analyzer = new DynamicAnalyzerService(
        fileName,
        checks,
        onProgress,
        (partialResults) => {
          // <-- MODIFIED: This callback *only* sends partial results now.
          // The broken `resolve` logic has been removed.
          onPartialResults(partialResults);
        },
        useGcs, // Pass the useGcs flag to the analyzer
        resolve,  // <-- ADDED: Pass the main promise's resolve
        reject    // <-- ADDED: Pass the main promise's reject
      );
      
      analyzer.start().catch(error => {
        // This catch is for immediate errors during the *start* process
        reject(error);
      });
    } catch (error) {
      reject(error);
    }
  });
}