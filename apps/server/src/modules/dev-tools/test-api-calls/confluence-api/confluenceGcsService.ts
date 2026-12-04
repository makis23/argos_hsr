// apps/server/src/modules/dev-tools/confluence-api/confluenceGcsService.ts

import { Storage } from '@google-cloud/storage';
import { Readable } from 'stream';
import env from '../../../../config/env';
import { confluenceApiService } from './service';
import { log } from '../../../../utils/log';

interface PageExportData {
  page_name: string;
  ancestors: string;
  page_owner: string;
  page_views: number;
  last_page_update: string;
  last_editor: string;
  labels: string;
  unresolved_comments: number;
  page_url: string;
}

interface GcsResponse {
  success: boolean;
  data?: any;
  error?: {
    message: string;
    status?: number;
  };
}

export class ConfluenceGcsService {
  private static instance: ConfluenceGcsService;
  private storage: Storage;
  private bucketName: string;

  private constructor() {
    this.storage = new Storage();
    this.bucketName = env.GCS_BUCKET_NAME;
  }

  public static getInstance(): ConfluenceGcsService {
    if (!ConfluenceGcsService.instance) {
      ConfluenceGcsService.instance = new ConfluenceGcsService();
    }
    return ConfluenceGcsService.instance;
  }

  private convertToCSV(data: PageExportData[]): string {
    const headers = [
      'Page Name',
      'Ancestors',
      'Page Owner',
      'Page Views (7d)',
      'Last Page Update',
      'Last Editor',
      'Labels',
      'Unresolved Comments',
      'Page URL'
    ];

    const escapeCSV = (value: any): string => {
      if (value === null || value === undefined) return '';
      const stringValue = String(value);
      if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
        return `"${stringValue.replace(/"/g, '""')}"`;
      }
      return stringValue;
    };

    const csvRows = [headers.join(',')];

    data.forEach(row => {
      const values = [
        escapeCSV(row.page_name),
        escapeCSV(row.ancestors),
        escapeCSV(row.page_owner),
        escapeCSV(row.page_views),
        escapeCSV(row.last_page_update),
        escapeCSV(row.last_editor),
        escapeCSV(row.labels),
        escapeCSV(row.unresolved_comments),
        escapeCSV(row.page_url)
      ];
      csvRows.push(values.join(','));
    });

    return csvRows.join('\n');
  }

  private getFilename(accountId?: string, displayName?: string): string {
    if (accountId && displayName) {
      const sanitizedName = displayName.replace(/[^a-zA-Z0-9]/g, '_');
      return `[ConfluenceExport][User_${sanitizedName}].csv`;
    }
    return `[ConfluenceExport][All_Users].csv`;
  }

  public async checkFileExists(accountId?: string): Promise<GcsResponse> {
    try {
      // Get display name if accountId is provided
      let displayName: string | undefined;
      if (accountId) {
        displayName = await confluenceApiService.getDisplayName(accountId);
      }

      // Generate filename
      const filename = this.getFilename(accountId, displayName);

      // Check if file exists in GCS
      const bucket = this.storage.bucket(this.bucketName);
      const file = bucket.file(filename);

      const [exists] = await file.exists();

      if (exists) {
        const [metadata] = await file.getMetadata();
        const uploadedAt = metadata.metadata?.uploadedAt || metadata.updated || 'Unknown';
        const recordCount = metadata.metadata?.recordCount || 'Unknown';

        return {
          success: true,
          data: {
            exists: true,
            filename,
            uploadedAt,
            recordCount,
            status: 'completed'
          }
        };
      } else {
        return {
          success: true,
          data: {
            exists: false,
            status: 'processing',
            message: 'File not found in GCS. Upload may still be in progress.'
          }
        };
      }
    } catch (error) {
      log.error('ConfluenceGCS', 'Error checking file existence:', error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Failed to check file status',
          status: 500
        }
      };
    }
  }

  public async uploadToGcs(accountId?: string): Promise<GcsResponse> {
    const startTime = Date.now();
    log.info('ConfluenceGCS', `Starting upload to GCS${accountId ? ` for user: ${accountId}` : ' for all users'}...`);

    try {
      // Get export data from the main service
      const exportResult = await confluenceApiService.getExportData(accountId);

      if (!exportResult.success || !exportResult.data) {
        throw new Error(exportResult.error?.message || 'Failed to generate export data');
      }

      const exportData = exportResult.data as PageExportData[];
      log.info('ConfluenceGCS', `Generated export data: ${exportData.length} pages`);

      // Convert to CSV
      const csvContent = this.convertToCSV(exportData);

      // Get display name if accountId is provided
      let displayName: string | undefined;
      if (accountId) {
        displayName = await confluenceApiService.getDisplayName(accountId);
      }

      // Generate filename
      const filename = this.getFilename(accountId, displayName);
      log.info('ConfluenceGCS', `Uploading to GCS: ${filename}`);

      // Upload to GCS
      const bucket = this.storage.bucket(this.bucketName);
      const file = bucket.file(filename);
      const csvStream = Readable.from([csvContent]);

      await new Promise<void>((resolve, reject) => {
        csvStream
          .pipe(file.createWriteStream({
            metadata: {
              contentType: 'text/csv',
              metadata: {
                accountId: accountId || 'all',
                uploadedAt: new Date().toISOString(),
                recordCount: exportData.length.toString()
              }
            }
          }))
          .on('error', (error) => {
            log.error('ConfluenceGCS', 'Upload error:', error);
            reject(error);
          })
          .on('finish', () => {
            log.info('ConfluenceGCS', `Successfully uploaded: ${filename}`);
            resolve();
          });
      });

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('ConfluenceGCS', `Upload completed in ${duration}s`);

      return {
        success: true,
        data: {
          filename,
          recordCount: exportData.length,
          duration: `${duration}s`
        }
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceGCS', `Upload failed after ${duration}s:`, error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Failed to upload to GCS',
          status: 500
        }
      };
    }
  }

  public async downloadFromGcs(accountId?: string): Promise<GcsResponse> {
    const startTime = Date.now();
    log.info('ConfluenceGCS', `Downloading from GCS${accountId ? ` for user: ${accountId}` : ' for all users'}...`);

    try {
      // Get display name if accountId is provided
      let displayName: string | undefined;
      if (accountId) {
        displayName = await confluenceApiService.getDisplayName(accountId);
      }

      // Generate filename
      const filename = this.getFilename(accountId, displayName);
      log.info('ConfluenceGCS', `Looking for file: ${filename}`);

      // Download from GCS
      const bucket = this.storage.bucket(this.bucketName);
      const file = bucket.file(filename);

      // Check if file exists
      const [exists] = await file.exists();
      if (!exists) {
        throw new Error(`No cached export found. Please generate the export first using "Upload to GCS".`);
      }

      // Download file
      const [fileContent] = await file.download();
      const csvContent = fileContent.toString('utf-8');

      // Parse CSV to get row count
      const lines = csvContent.split('\n').filter((line: string) => line.trim());
      const recordCount = lines.length - 1; // Exclude header

      // Get file metadata
      const [metadata] = await file.getMetadata();
      const uploadedAt = metadata.metadata?.uploadedAt || metadata.updated || 'Unknown';

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.info('ConfluenceGCS', `Download completed in ${duration}s`);

      return {
        success: true,
        data: {
          csvContent,
          filename,
          recordCount,
          uploadedAt
        }
      };
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      log.error('ConfluenceGCS', `Download failed after ${duration}s:`, error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Failed to download from GCS',
          status: 500
        }
      };
    }
  }
}

export const confluenceGcsService = ConfluenceGcsService.getInstance();