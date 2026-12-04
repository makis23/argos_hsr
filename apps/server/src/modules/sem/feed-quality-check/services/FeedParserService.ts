// apps/server/src/modules/sem/feed-quality-check/services/FeedParserService.ts
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import os from 'os';
import env from '../../../../config/env';
import { v4 as uuidv4 } from 'uuid';
import { parse, Options as ParseOptions } from 'csv-parse';
import { FeedItem, ProcessingProgress, ProgressCallback, StreamConfig } from '@argos/types';
import { MemoryManager, StreamError, defaultStreamConfig } from '../../shared/utils/StreamUtils';
import { storageService } from '../../../../services/storageService';
import crypto from 'crypto';
import { log } from '../../../../utils/log';

export class FeedParserService extends EventEmitter {
  private memoryManager: MemoryManager;
  private config: StreamConfig;
  private tempDir: string;

  constructor() {
    super();
    this.config = { ...defaultStreamConfig };
    this.memoryManager = new MemoryManager(this.config.maxMemoryUsage);
    this.tempDir = path.join(os.tmpdir(), 'argos-parser-tmp');
    
    // Ensure temp directory exists
    if (!fs.existsSync(this.tempDir)) {
      fs.mkdirSync(this.tempDir, { recursive: true });
    }
  }

  /**
   * Parse a feed file from GCS into FeedItems
   */
  public async parseFeedFile(
    filePath: string,
    onProgress: ProgressCallback
  ): Promise<{ feedItems: FeedItem[]; totalProducts: number }> {
    const parsedFileId = this.generateParsedFileId(filePath);
    const parsedFileName = `parsed_${parsedFileId}.json`;
    let usedCache = false;
    
    // In production, try to use cached parsed results from GCS
    if (env.NODE_ENV === 'production') {
      try {
        const exists = await storageService.fileExists(parsedFileName);
        if (exists) {
          log.info('feed-quality-check', `Using existing parsed file from GCS: ${parsedFileName}`);
          
          const fileContent = await storageService.getFileContent(parsedFileName);
          const parsedResults = JSON.parse(fileContent);
          
          onProgress({
            stage: 'input',
            processed: parsedResults.totalProducts,
            total: parsedResults.totalProducts,
            timestamp: Date.now(),
            elapsedTime: 0,
            message: `Loaded ${parsedResults.totalProducts} products from cache`
          });
          
          usedCache = true;
          return parsedResults;
        }
      } catch (cacheError) {
        log.info('feed-quality-check', 'Failed to load cached parsed file, will parse from scratch:', cacheError);
      }
    }
  
    // Get the file path (download from GCS in production, use local in development)
    const tempFilePath = env.NODE_ENV === 'production' 
      ? await this.downloadToTemp(filePath)
      : path.join(env.UPLOADS_DIR, filePath);
    
    try {
      // Count lines for progress tracking
      const totalLines = await this.countFileLines(tempFilePath);
      log.info('feed-quality-check', `File has approximately ${totalLines} lines (including header)`);
      
      // Parse the file
      const result = await this.parseFile(tempFilePath, totalLines, onProgress);
      
      // Cache the parsed results only in production
      if (env.NODE_ENV === 'production' && !usedCache && result.totalProducts > 0) {
        try {
          const cacheData = JSON.stringify(result);
          const tempCacheFile = path.join(this.tempDir, parsedFileName);
          fs.writeFileSync(tempCacheFile, cacheData);
          await storageService.uploadFile(tempCacheFile, parsedFileName);
          fs.unlinkSync(tempCacheFile);
          log.info('feed-quality-check', `Cached parsed results to GCS: ${parsedFileName}`);
        } catch (cacheError) {
          log.info('feed-quality-check', 'Failed to cache parsed results:', cacheError);
        }
      }
      
      return result;
    } finally {
      // Only clean up temp file if we downloaded it (production mode)
      if (env.NODE_ENV === 'production') {
        this.cleanupTempFile(tempFilePath);
      }
    }
  }



  /**
   * Generate a unique ID for a parsed file based on content hash
   */
  private generateParsedFileId(gcsFilePath: string): string {
    // Use file path and current timestamp as base for ID
    // This could be enhanced to use file content hash for better caching
    const hash = crypto.createHash('md5').update(gcsFilePath).digest('hex');
    return `${hash.substring(0, 16)}`;
  }

  /**
   * Download a file from GCS to local temp directory
   */
  private async downloadToTemp(gcsFilePath: string): Promise<string> {
    const tempFileName = `tmp-${Date.now()}-${uuidv4()}-file`;
    const tempFilePath = path.join(this.tempDir, tempFileName);
    
    log.info('feed-quality-check', `Downloading file from GCS to temp location: ${tempFilePath}`);
    log.info('feed-quality-check', `Downloading file ${gcsFilePath} from GCS bucket to ${tempFilePath}`);
    
    try {
      await storageService.downloadFile(gcsFilePath, tempFilePath);
      log.info('feed-quality-check', `Successfully downloaded ${gcsFilePath} from GCS`);
      return tempFilePath;
    } catch (error) {
      log.error('feed-quality-check', `Failed to download file from GCS: ${error}`);
      throw new StreamError('Failed to download file from GCS', 'input', error);
    }
  }

  /**
   * Clean up temporary file
   */
  private cleanupTempFile(filePath: string): void {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        log.info('feed-quality-check', `Cleaned up temp file: ${filePath}`);
      }
    } catch (error) {
      log.error('feed-quality-check', `Failed to cleanup temp file ${filePath}:`, error);
    }
  }

/**
 * Normalize header names to handle common variations
 */
private normalizeHeaderNames(headerColumns: string[]): string[] {
  const headerMapping: { [key: string]: string } = {
    'google product category': 'google_product_category',
    'googleproductcategory': 'google_product_category',
    'google_product_category': 'google_product_category',
    'producttype': 'product_type',
    'product type': 'product_type',
    'product_type': 'product_type',
    'image link': 'image_link',
    'imagelink': 'image_link',
    'image_link': 'image_link',
    'shipping weight': 'shipping_weight',
    'shippingweight': 'shipping_weight',
    'shipping_weight': 'shipping_weight',
    'mpn': 'mpn',
    'gtin': 'gtin'
  };

  // Normalize header names
  return headerColumns.map(column => {
    const lowerColumn = column.toLowerCase().trim();
    return headerMapping[lowerColumn] || column;
  });
}




  /**
   * Parse a file into feed items
   */
  private async parseFile(
    filePath: string,
    approxTotalLines: number,
    onProgress: ProgressCallback
  ): Promise<{ feedItems: FeedItem[]; totalProducts: number }> {
    return new Promise((resolve, reject) => {
      const feedItems: FeedItem[] = [];
      let totalProducts = 0;
      let recordCount = 0;
      const startTime = Date.now();
      
      try {
        // Detect file delimiter (comma or tab)
        let delimiter = ','; // Default to CSV
        
        if (filePath.toLowerCase().endsWith('.tsv')) {
          delimiter = '\t';
        } else {
          // Peek at file to detect delimiter
          const sample = fs.readFileSync(filePath, { encoding: 'utf8', flag: 'r' }).slice(0, 4000);
          const tabCount = (sample.match(/\t/g) || []).length;
          const commaCount = (sample.match(/,/g) || []).length;
          
          if (tabCount > commaCount && tabCount > 5) {
            delimiter = '\t';
          }
        }
        
        log.info('feed-quality-check', `Using delimiter: "${delimiter === '\t' ? 'tab' : delimiter}"`);
        
        // Create a readable stream for the file
        const fileStream = fs.createReadStream(filePath, {
          encoding: 'utf8',
          highWaterMark: this.config.bufferSize,
        });
      
        // Configure the parser with options to handle common issues including malformed quotes
        const parserOptions: ParseOptions = {
          delimiter,
          columns: true, // This automatically uses first row as headers
          skip_empty_lines: true,
          ltrim: true,
          rtrim: true,
          relax_column_count: true,
          skip_records_with_error: true,
          relax_quotes: true,
          quote: false,
          escape: false,
          max_record_size: 0,
          comment: '',
        };

        // Create the parser
        const parser = parse(parserOptions);
        
        // Setup error handling for all streams
        fileStream.on('error', (err) => {
          log.error('feed-quality-check', 'File stream error:', err);
          reject(new StreamError('Error reading file', 'input', err));
        });
        
        parser.on('error', (err) => {
          log.error('feed-quality-check', 'Parser error:', err);
          log.error('feed-quality-check', `Parser error details - Records processed: ${recordCount}, Products parsed: ${totalProducts}`);
          reject(new StreamError('Error parsing file', 'input', err));
        });
        
        // Track which columns are available in the header
        let headerColumns: string[] = [];
        let headersLogged = false;
        
        // Process the data
        parser.on('readable', () => {
          let record: Record<string, any>;
          while ((record = parser.read()) !== null) {
            recordCount++;
            
            // Log headers on first record for debugging
            if (!headersLogged && record) {
              headerColumns = Object.keys(record);
              log.info('feed-quality-check', `Original CSV headers: ${headerColumns.join(', ').substring(0, 150)}...`);
              
              // Create normalized headers
              const normalizedHeaders = this.normalizeHeaderNames(headerColumns);
              log.info('feed-quality-check', `Normalized headers: ${normalizedHeaders.join(', ').substring(0, 150)}...`);
              
              headersLogged = true;
            }
            
            // Skip empty records or records that are clearly malformed
            if (!record || typeof record !== 'object') {
              log.info('feed-quality-check', `Skipping invalid record at position ${recordCount}: ${JSON.stringify(record)}`);
              continue;
            }
            
            // Check if this record has meaningful data (at least title or id should exist)
            const hasTitle = record.title && typeof record.title === 'string' && record.title.trim().length > 0;
            const hasId = record.id && typeof record.id === 'string' && record.id.trim().length > 0;
            
            if (!hasTitle && !hasId) {
              log.info('feed-quality-check', `Skipping record ${recordCount} - no title or id: ${JSON.stringify(Object.keys(record).slice(0, 5))}`);
              continue;
            }
            
            // Normalize header names if needed
            if (headerColumns.some(col => this.normalizeHeaderNames([col])[0] !== col)) {
              const normalizedRecord: Record<string, any> = {};
              
              headerColumns.forEach((col, index) => {
                const normalizedName = this.normalizeHeaderNames([col])[0]!;
                normalizedRecord[normalizedName] = record[col];
              });
              
              record = normalizedRecord;
            }
            
            // Add to items array
            feedItems.push(record as FeedItem);
            totalProducts++;
            
            // Enhanced logging for first few products
            if (totalProducts <= 3) {
              log.info('feed-quality-check', `Product ${totalProducts}: Title="${record.title}", ID="${record.id}"`);
            }
            
            // Report progress periodically
            if (totalProducts % 250 === 0 || totalProducts === 1) {
              onProgress({
                stage: 'input',
                processed: totalProducts,
                total: approxTotalLines - 1, // -1 for header
                timestamp: Date.now(),
                elapsedTime: Date.now() - startTime,
                message: `Parsed ${totalProducts} products`
              });
              
              // Check memory usage and garbage collect if needed
              if (this.memoryManager.isMemoryWarning()) {
                this.memoryManager.forceGC();
              }
              
              // Additional periodic logging
              if (totalProducts % 1000 === 0) {
                log.info('feed-quality-check', `Parsed ${totalProducts} products so far...`);
              }
            }
          }
        });

        
        
        // Handle end of parsing
        parser.on('end', () => {
          log.info('feed-quality-check', `Completed parsing with ${totalProducts} products from ${recordCount} total records`);
          
          // Enhanced validation and diagnostics
          if (totalProducts === 0) {
            log.error('feed-quality-check', `Error: No products parsed from file. Records processed: ${recordCount}`);
            log.error('feed-quality-check', `Headers detected: ${headerColumns.length > 0 ? headerColumns.join(', ') : 'None'}`);
            
            // Try to read part of the file raw to diagnose
            try {
              const sampleContent = fs.readFileSync(filePath, { encoding: 'utf8', flag: 'r' }).slice(0, 1000);
              log.error('feed-quality-check', `File sample content (first 1000 chars):`);
              log.error('feed-quality-check', `${sampleContent}`);
              
              // Check for common issues
              const lines = sampleContent.split('\n');
              log.error('feed-quality-check', `Sample shows ${lines.length} lines in first 1000 chars`);
              if (lines.length > 1) {
                log.error('feed-quality-check', `First line (header): "${lines[0]!.substring(0, 200)}"`);
                if (lines[1]) {
                  log.error('feed-quality-check', `Second line (first data): "${lines[1].substring(0, 200)}"`);
                }
              }
              
              // Check encoding issues
              const hasNullBytes = sampleContent.includes('\0');
              const hasControlChars = /[\x00-\x08\x0E-\x1F\x7F]/.test(sampleContent);
              log.error('feed-quality-check', `Encoding check - Null bytes: ${hasNullBytes}, Control chars: ${hasControlChars}`);
              
            } catch (err) {
              log.error('feed-quality-check', `Could not read file sample: ${err}`);
            }
            
            reject(new StreamError('No products parsed from file', 'input', { totalProducts, recordCount, headerColumns: headerColumns.length }));
            return;
          }
          
          log.info('feed-quality-check', `Successfully parsed ${totalProducts} products out of ${recordCount} records processed`);
          if (recordCount > totalProducts) {
            log.info('feed-quality-check', `Skipped ${recordCount - totalProducts} invalid/empty records`);
          }
          
          // Final progress update
          onProgress({
            stage: 'input',
            processed: totalProducts,
            total: totalProducts,
            timestamp: Date.now(),
            elapsedTime: Date.now() - startTime,
            message: `Completed parsing ${totalProducts} products`
          });
          
          resolve({ feedItems, totalProducts });
        });
        
        // Pipe the stream to the parser
        fileStream.pipe(parser);
      } catch (error) {
        log.error('feed-quality-check', 'File parsing error:', error);
        reject(new StreamError('Failed to parse file', 'input', error));
      }
    });
  }
  
  /**
   * Count the number of lines in a file to get an approximate item count
   */
  private async countFileLines(filePath: string): Promise<number> {
    return new Promise((resolve, reject) => {
      let lineCount = 0;
      const readStream = fs.createReadStream(filePath, { encoding: 'utf8' });
      
      readStream.on('data', (chunk: string | Buffer) => {
        const chunkStr = chunk.toString();
        const lines = chunkStr.split('\n');
        lineCount += lines.length - 1; // -1 because last split creates empty string
      });
      
      readStream.on('end', () => {
        log.info('feed-quality-check', `File line count completed: ${lineCount} lines found`);
        resolve(lineCount);
      });
      
      readStream.on('error', (error) => {
        log.error('feed-quality-check', 'Error counting file lines:', error);
        reject(new StreamError('Failed to count file lines', 'input', error));
      });
    });
  }

  /**
   * Clean up any temporary files and resources
   */
  public cleanup(): void {
    try {
      // Clean up temp directory
      if (fs.existsSync(this.tempDir)) {
        const files = fs.readdirSync(this.tempDir);
        files.forEach(file => {
          const filePath = path.join(this.tempDir, file);
          try {
            fs.unlinkSync(filePath);
          } catch (err) {
            log.error('feed-quality-check', `Failed to delete temp file ${filePath}:`, err);
          }
        });
      }
    } catch (error) {
      log.error('feed-quality-check', 'Error during cleanup:', error);
    }
  }

  /**
   * Clean up a parsed file for a specific file
   */
 
public async cleanupParsedFile(filePath: string): Promise<boolean> {
  if (!filePath) {
    log.warn('feed-quality-check', 'Cannot cleanup parsed file: No file path provided');
    return false;
  }

  // Only clean up cached parsed files in production
  if (env.NODE_ENV !== 'production') {
    log.info('feed-quality-check', 'Development mode - skipping parsed file cleanup');
    return false;
  }

  log.info('feed-quality-check', `Cleaning up parsed file for: ${filePath}`);
  const parsedFileId = this.generateParsedFileId(filePath);
  const parsedFileName = `parsed_${parsedFileId}.json`;
  let cleanedUp = false;
  
  try {
    const exists = await storageService.fileExists(parsedFileName);
    if (exists) {
      await storageService.deleteFile(parsedFileName);
      log.info('feed-quality-check', `Deleted parsed file from GCS: ${parsedFileName}`);
      cleanedUp = true;
    } else {
      log.info('feed-quality-check', `Parsed file not found in GCS: ${parsedFileName}`);
    }
  } catch (error) {
    log.error('feed-quality-check', 'Error deleting parsed file from GCS:', error);
  }
  
  return cleanedUp;
}




}
// Export singleton instance
export const feedParserService = new FeedParserService();
