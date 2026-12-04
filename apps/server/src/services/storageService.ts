// apps/server/src/services/storageService.ts
import { Storage, GetSignedUrlConfig } from '@google-cloud/storage';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import env from '../config/env';
import os from 'os';
import { Readable, Writable } from 'stream';
import { log } from '../utils/log';

export class StorageService {
  private storage: Storage;
  private bucket: string;
  private static instance: StorageService;
  private tempDir: string;

  private constructor() {
    this.bucket = env.GCS_BUCKET_NAME;
    
    // Initialize the storage client - will use Application Default Credentials
    this.storage = new Storage();
    
    // Set up temp directory for temporary downloads
    this.tempDir = path.join(os.tmpdir(), 'argos-storage-tmp');
    if (!fs.existsSync(this.tempDir)) {
      fs.mkdirSync(this.tempDir, { recursive: true });
    }
    
    log.info('storageService', `StorageService initialized with bucket: ${this.bucket}`);
  }

  public static getInstance(): StorageService {
    if (!StorageService.instance) {
      StorageService.instance = new StorageService();
    }
    return StorageService.instance;
  }




  async makePublic(fileName: string): Promise<void> {
    try {
      const file = this.storage.bucket(this.bucket).file(fileName);
      await file.makePublic();
      log.info('StorageService', `File ${fileName} is now publicly accessible`);
    } catch (error) {
      log.error('StorageService', `Error making file public: ${fileName}`, error);
      throw error;
    }
  }



 /**
   * Get a signed URL for a file in GCS (for downloading)
   * @param fileName The name of the file in GCS
   * @param expires The unix timestamp at which the URL should expire
   */
 public async getSignedUrl(fileName: string, expires: number): Promise<string> {
  try {
    const options: GetSignedUrlConfig = {
      version: 'v4',
      action: 'read',
      expires,
    };
    
    const [url] = await this.storage.bucket(this.bucket).file(fileName).getSignedUrl(options);
    return url;
  } catch (error) {
    log.error('storageService', 'Error generating signed URL for download:', error);
    throw error;
  }
}






  

 /**
   * Upload a buffer directly to Google Cloud Storage
   * @param buffer The buffer to upload
   * @param destinationFileName Destination file name in GCS
   * @param contentType MIME type of the file
   * @returns The name of the file in GCS
   */
 public async uploadBuffer(buffer: Buffer, destinationFileName: string, contentType: string = 'image/png'): Promise<string> {
  try {
    log.info('storageService', `Uploading buffer to GCS bucket ${this.bucket} as ${destinationFileName}`);
    log.info('storageService', `Buffer size: ${buffer.length} bytes, Content-Type: ${contentType}`);
    
    const file = this.storage.bucket(this.bucket).file(destinationFileName);
    
    await file.save(buffer, {
      metadata: {
        contentType,
        cacheControl: 'public, max-age=31536000',
      },
    });
    
    log.info('storageService', `Successfully uploaded buffer to GCS as ${destinationFileName}`);
    return destinationFileName;
  } catch (error) {
    log.error('storageService', 'Error uploading buffer to GCS:', error);
    throw error;
  }
}



  /**
   * Generate a signed URL for uploading a file to Google Cloud Storage
   * @param fileName Base file name to be used
   * @param contentType MIME type of the file
   * @param expiresInMinutes How long the URL should be valid for (default: 15 minutes)
   * @returns Object containing the signed URL and the GCS file path
   */

public async getSignedUrlForUpload(
  fileName: string,
  contentType: string,
  expiresInMinutes: number = 15
): Promise<{ signedUrl: string; gcsFileName: string }> {
  try {
    // Generate a unique filename in GCS
    const timestamp = Date.now();
    const uuid = uuidv4();
    const safeFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
    const gcsFileName = `${timestamp}-${uuid}-${safeFileName}`;
    
    // Override content type for TSV files
    if (fileName.toLowerCase().endsWith('.tsv')) {
      contentType = 'text/tab-separated-values';
      log.info('storageService', 'File detected as TSV, setting content type to text/tab-separated-values');
    }
    
    log.info('storageService', `Generating signed URL for uploading ${gcsFileName} to GCS bucket ${this.bucket}`);
    log.info('storageService', `Content type: ${contentType}`);
    
    const options: GetSignedUrlConfig = {
      version: 'v4',
      action: 'write',
      expires: Date.now() + expiresInMinutes * 60 * 1000,
      contentType,
      extensionHeaders: {
        'x-goog-content-length-range': '0,524288000', 
      },
    };
    
    const [signedUrl] = await this.storage
      .bucket(this.bucket)
      .file(gcsFileName)
      .getSignedUrl(options);
    
    return {
      signedUrl,
      gcsFileName,
    };
  } catch (error) {
    log.error('storageService', 'Error generating signed URL for upload:', error);
    throw error;
  }
}







  /** 
   * Upload a file to Google Cloud Storage using local file
   * @param filePath Local file path (temporary file)
   * @param destinationFileName Optional destination file name in GCS
   * @returns The name of the file in GCS
   */
  public async uploadFile(filePath: string, destinationFileName?: string): Promise<string> {
    // Generate a unique filename if not provided
    const fileName = destinationFileName || `${Date.now()}-${uuidv4()}-${path.basename(filePath)}`;
    
    try {
      log.info('storageService', `Uploading file ${filePath} to GCS bucket ${this.bucket} as ${fileName}`);
      
      // Verify file exists before uploading
      if (!fs.existsSync(filePath)) {
        throw new Error(`File does not exist: ${filePath}`);
      }
      
      await this.storage.bucket(this.bucket).upload(filePath, {
        destination: fileName,
        // Set appropriate metadata
        metadata: {
          cacheControl: 'public, max-age=31536000',
        },
      });
      
      log.info('storageService', `Successfully uploaded ${fileName} to GCS`);
      return fileName;
    } catch (error) {
      log.error('storageService', 'Error uploading file to GCS:', error);
      throw error;
    }
  }

  /**
   * Download a file from Google Cloud Storage to a temporary local path
   * @param fileName The name of the file in GCS
   * @param destinationPath Local destination path
   */
  public async downloadFile(fileName: string, destinationPath: string): Promise<void> {
    try {
      log.info('storageService', `Downloading file ${fileName} from GCS bucket ${this.bucket} to ${destinationPath}`);
      
      // Ensure directory exists
      const dir = path.dirname(destinationPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      
      await this.storage.bucket(this.bucket).file(fileName).download({
        destination: destinationPath,
      });
      
      log.info('storageService', `Successfully downloaded ${fileName} from GCS`);
    } catch (error) {
      log.error('storageService', 'Error downloading file from GCS:', error);
      throw error;
    }
  }

  /**
   * Create a read stream for a file in GCS
   * @param fileName The name of the file in GCS
   * @returns A readable stream
   */
  public createReadStream(fileName: string): Readable {
    try {
      log.info('storageService', `Creating read stream for ${fileName} from GCS bucket ${this.bucket}`);
      
      // Cast the return type to Readable to ensure compatibility
      return this.storage.bucket(this.bucket).file(fileName).createReadStream() as unknown as Readable;
    } catch (error) {
      log.error('storageService', 'Error creating read stream from GCS:', error);
      throw error;
    }
  }

  /**
   * Create a write stream into a GCS object, so a large file is streamed
   * straight to the bucket instead of being held in memory or on disk.
   */
  public createWriteStream(fileName: string, contentType: string): Writable {
    return this.storage.bucket(this.bucket).file(fileName).createWriteStream({ contentType }) as unknown as Writable;
  }

  /**
   * Delete a file from Google Cloud Storage
   * @param fileName The name of the file in GCS
   */
  public async deleteFile(fileName: string): Promise<void> {
    try {
      log.info('storageService', `Deleting file ${fileName} from GCS bucket ${this.bucket}`);
      await this.storage.bucket(this.bucket).file(fileName).delete();
      log.info('storageService', `Successfully deleted ${fileName} from GCS`);
    } catch (error) {
      log.error('storageService', 'Error deleting file from GCS:', error);
      throw error;
    }
  }

  /**
   * Check if a file exists in Google Cloud Storage
   * @param fileName The name of the file in GCS
   */
  public async fileExists(fileName: string): Promise<boolean> {
    try {
      const [exists] = await this.storage.bucket(this.bucket).file(fileName).exists();
      return exists;
    } catch (error) {
      log.error('storageService', 'Error checking if file exists in GCS:', error);
      throw error;
    }
  }

  /**
   * Get a signed URL for a file in GCS (for downloading)
   * @param fileName The name of the file in GCS
   * @param expiresInMinutes How long the URL should be valid for
   * @param options Optional response overrides:
   *   - downloadFilename: forces "Content-Disposition: attachment; filename=..."
   *   - contentType: overrides the Content-Type GCS returns for this request
   */
  public async getSignedUrlForDownload(
    fileName: string,
    expiresInMinutes: number = 15,
    options?: { downloadFilename?: string; contentType?: string }
  ): Promise<string> {
    try {
      const signOptions: GetSignedUrlConfig = {
        version: 'v4',
        action: 'read',
        expires: Date.now() + expiresInMinutes * 60 * 1000,
      };
 
      if (options?.contentType) {
        signOptions.responseType = options.contentType;
      }
      if (options?.downloadFilename) {
        const safe = options.downloadFilename.replace(/"/g, '');
        signOptions.responseDisposition = `attachment; filename="${safe}"`;
      }
 
      const [url] = await this.storage.bucket(this.bucket).file(fileName).getSignedUrl(signOptions);
      return url;
    } catch (error) {
      log.error('storageService', 'Error generating signed URL for download:', error);
      throw error;
    }
  }

  
  
  /**
   * Get file content as a string
   * @param fileName The name of the file in GCS
   */
  public async getFileContent(fileName: string): Promise<string> {
    try {
      const [content] = await this.storage.bucket(this.bucket).file(fileName).download();
      return content.toString('utf8');
    } catch (error) {
      log.error('storageService', 'Error reading file content from GCS:', error);
      throw error;
    }
  }
  
  /**
   * Get a file's metadata from GCS
   * @param fileName The name of the file in GCS
   */
  public async getMetadata(fileName: string): Promise<any> {
    try {
      const [metadata] = await this.storage.bucket(this.bucket).file(fileName).getMetadata();
      return metadata;
    } catch (error) {
      log.error('storageService', 'Error getting file metadata from GCS:', error);
      throw error;
    }
  }


  
  
  /**
   * Copy a file within GCS
   * @param sourceFileName Source file name in GCS
   * @param destinationFileName Destination file name in GCS
   */
  public async copyFile(sourceFileName: string, destinationFileName: string): Promise<void> {
    try {
      log.info('storageService', `Copying file ${sourceFileName} to ${destinationFileName} in GCS bucket ${this.bucket}`);
      await this.storage.bucket(this.bucket).file(sourceFileName).copy(
        this.storage.bucket(this.bucket).file(destinationFileName)
      );
      log.info('storageService', `Successfully copied ${sourceFileName} to ${destinationFileName} in GCS`);
    } catch (error) {
      log.error('storageService', 'Error copying file in GCS:', error);
      throw error;
    }
  }
}

export const storageService = StorageService.getInstance();