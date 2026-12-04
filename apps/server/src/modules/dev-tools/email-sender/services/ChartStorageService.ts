// apps/server/src/modules/dev-tools/email-sender/services/ChartStorageService.ts
import { v4 as uuidv4 } from 'uuid';
import { storageService } from '../../../../services/storageService';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

export class ChartStorageService {
  private tempDir: string;
  private useGCS: boolean;

  constructor() {
    // Determine if we should use GCS based on environment
    this.useGCS = env.NODE_ENV === 'production' || env.USE_GCS_STORAGE;
    
    // Create a temp directory for local storage in development
    this.tempDir = path.join(os.tmpdir(), 'argos-charts');
    log.info('ChartStorage', 'Storage mode:', this.useGCS ? 'GCS' : 'Local');
    log.info('ChartStorage', 'Temp directory path:', this.tempDir);
    
    if (!this.useGCS) {
      this.ensureTempDirectoryExists();
    }
  }

  private async ensureTempDirectoryExists() {
    try {
      await fs.access(this.tempDir);
      log.info('ChartStorage', 'Local temp directory exists');
    } catch {
      log.info('ChartStorage', 'Creating local temp directory');
      await fs.mkdir(this.tempDir, { recursive: true });
      log.info('ChartStorage', 'Local temp directory created successfully');
    }
  }

  async storeChartImage(base64Data: string): Promise<string> {
    try {
      log.info('ChartStorage', 'Storing chart image, Base64 length:', base64Data.length);
      
      const filename = `chart-${uuidv4()}.png`;
      log.info('ChartStorage', 'Generated filename:', filename);
      
      // Convert base64 to buffer
      const buffer = Buffer.from(base64Data, 'base64');
      log.info('ChartStorage', 'Buffer created, size:', buffer.length, 'bytes');
      
      if (this.useGCS) {
        // Production: Store in GCS
        log.info('ChartStorage', 'Uploading to GCS...');
        const gcsFileName = await storageService.uploadBuffer(buffer, filename, 'image/png');
        log.info('ChartStorage', 'File uploaded to GCS as:', gcsFileName);
        return gcsFileName;
      } else {
        // Development: Store locally
        log.info('ChartStorage', 'Storing locally...');
        const localFilePath = path.join(this.tempDir, filename);
        
        await fs.writeFile(localFilePath, buffer);
        log.info('ChartStorage', 'File stored locally at:', localFilePath);
        
        // Verify file was created
        const stats = await fs.stat(localFilePath);
        log.info('ChartStorage', 'Local file verified - size:', stats.size, 'bytes, created:', stats.birthtime);
        
        return filename;
      }
    } catch (error) {
      log.error('ChartStorage', 'Error storing chart image:', error);
      throw error;
    }
  }

  
  async getStaticAssetUrl(filename: string): Promise<string> {
    try {
      log.info('ChartStorage', 'Getting static asset URL for file:', filename);
      
      const fullPath = `static-assets/${filename}`;
      
      if (this.useGCS) {
        // Production: Generate a long-lived signed URL for the static asset.
        log.info('ChartStorage', 'Generating signed URL for GCS static asset:', fullPath);
        // Set expiration for 7 days, as emails may be opened later.
        const sevenDaysInMs = 7 * 24 * 60 * 60 * 1000;
        const signedUrl = await storageService.getSignedUrl(fullPath, Date.now() + sevenDaysInMs);
        log.info('ChartStorage', 'GCS static asset signed URL generated successfully.');
        return signedUrl;
      } else {
        // Development: static assets live in GCS, route through API_URL (production proxies to GCS)
        const baseUrl = env.API_URL || `http://localhost:${env.PORT}`;
        const publicUrl = `${baseUrl}/api/dev-tools/email/static/${filename}`;
        log.info('ChartStorage', 'Local static asset URL generated:', publicUrl);
        return publicUrl;
      }
    } catch (error) {
      log.error('ChartStorage', 'Error getting static asset URL:', error);
      throw error;
    }
  }
  
  async getPublicUrl(filename: string): Promise<string> {
    try {
      log.info('ChartStorage', 'Getting public URL for file:', filename);
      
      if (this.useGCS) {
        // Production: Generate a long-lived signed URL to access the private GCS file.
        log.info('ChartStorage', 'Generating signed URL for GCS file:', filename);
        // Set expiration for 7 days, as emails may be opened at a later date.
        const sevenDaysInMs = 7 * 24 * 60 * 60 * 1000;
        const signedUrl = await storageService.getSignedUrl(filename, Date.now() + sevenDaysInMs);
        log.info('ChartStorage', 'GCS signed URL generated successfully.');
        return signedUrl;
      } else {
        // Development: Use localhost — API_URL may point to production
        const baseUrl = `http://localhost:${env.PORT}`;
        const publicUrl = `${baseUrl}/api/dev-tools/email/chart/${filename}`;
        log.info('ChartStorage', 'Local public URL generated:', publicUrl);
        return publicUrl;
      }
    } catch (error) {
      log.error('ChartStorage', 'Error getting public URL:', error);
      throw error;
    }
  }


  async getChartImage(filename: string): Promise<Buffer | null> {
    try {
      log.info('ChartStorage', 'Attempting to read chart file:', filename);
      
      if (this.useGCS) {
        // Production: Read from GCS
        log.info('ChartStorage', 'Reading from GCS...');
        
        // Check if file exists in GCS
        const exists = await storageService.fileExists(filename);
        if (!exists) {
          log.error('ChartStorage', 'File not found in GCS:', filename);
          return null;
        }
        
        log.info('ChartStorage', 'File exists in GCS, creating read stream...');
        
        // Get file content directly as buffer
        const stream = storageService.createReadStream(filename);
        const chunks: Buffer[] = [];
        
        return new Promise((resolve, reject) => {
          stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
          stream.on('error', (error) => {
            log.error('ChartStorage', 'Error reading from GCS stream:', error);
            reject(error);
          });
          stream.on('end', () => {
            const buffer = Buffer.concat(chunks);
            log.info('ChartStorage', 'File read successfully from GCS, size:', buffer.length, 'bytes');
            resolve(buffer);
          });
        });
      } else {
        // Development: Read from local filesystem
        log.info('ChartStorage', 'Reading from local filesystem...');
        const filepath = path.join(this.tempDir, filename);
        
        // Check if file exists
        try {
          await fs.access(filepath);
        } catch {
          log.error('ChartStorage', 'Local file not found:', filepath);
          return null;
        }
        
        log.info('ChartStorage', 'Local file exists, reading...');
        const buffer = await fs.readFile(filepath);
        log.info('ChartStorage', 'Local file read successfully, size:', buffer.length, 'bytes');
        
        return buffer;
      }
    } catch (error) {
      log.error('ChartStorage', 'Error reading chart file:', filename, error);
      
      if (!this.useGCS) {
        // List all files in temp directory for debugging (development only)
        try {
          const files = await fs.readdir(this.tempDir);
          log.info('ChartStorage', 'Available files in temp directory:', files);
        } catch (listError) {
          log.error('ChartStorage', 'Could not list temp directory files:', listError);
        }
      }
      
      return null;
    }
  }





















  async cleanupOldCharts() {
    try {
      if (this.useGCS) {
        log.info('ChartStorage', 'GCS cleanup: Not implemented yet - consider implementing if needed');
        // Note: GCS cleanup would require listing files with metadata and deleting old ones
        // This could be implemented using storageService if needed in the future
      } else {
        // Development: Clean up local files
        const files = await fs.readdir(this.tempDir);
        const now = Date.now();
        const maxAge = 24 * 60 * 60 * 1000; // 24 hours

        log.info('ChartStorage', 'Local cleanup: found', files.length, 'files');

        for (const file of files) {
          const filepath = path.join(this.tempDir, file);
          const stats = await fs.stat(filepath);
          
          if (now - stats.mtime.getTime() > maxAge) {
            await fs.unlink(filepath);
            log.info('ChartStorage', 'Cleaned up old local chart:', file);
          }
        }
      }
    } catch (error) {
      log.error('ChartStorage', 'Error cleaning up charts:', error);
    }
  }
}

export const chartStorageService = new ChartStorageService();
