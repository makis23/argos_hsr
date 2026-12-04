// apps/server/src/modules/sem/shared/file-upload/signed-url-routes.ts
import express, { Router } from 'express';
import multer from 'multer';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { storageService } from '../../../../services/storageService';
import { UploadResponse } from '@argos/types';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import os from 'os'; 
import Papa from 'papaparse'; 
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

const router: Router = express.Router();


const tempDir = path.join(os.tmpdir(), 'argos-file-conversion');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

/**
 * Converts a CSV file to a TSV file
 * @param csvFilePath Path to the source CSV file
 * @param originalFileName The original name to use for the new TSV file
 * @returns Path to the newly created TSV file
 */
async function convertCsvToTsv(csvFilePath: string, originalFileName: string): Promise<string> {
  log.info('shared', `Converting CSV to TSV: ${csvFilePath}`);
  const csvData = fs.readFileSync(csvFilePath, 'utf8');
  
  // Parse CSV and unparse as TSV
  const parseResult = Papa.parse(csvData, { skipEmptyLines: true });
  // Set newline to \r\n for broad compatibility, especially with Windows
  const tsvData = Papa.unparse(parseResult.data, { delimiter: '\t', newline: '\r\n' });

  // Create a new file path for the TSV
  const baseName = path.basename(originalFileName, path.extname(originalFileName)); // Use path.extname to remove .csv
  const newTsvFileName = `${baseName}.tsv`;
  const newTsvPath = path.join(tempDir, newTsvFileName);
  
  fs.writeFileSync(newTsvPath, tsvData);
  log.info('shared', `Converted file saved to: ${newTsvPath}`);
  return newTsvPath;
}



// Configure multer for local development uploads
const localStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = env.UPLOADS_DIR;
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const timestamp = Date.now();
    const uuid = uuidv4();
    const safeFileName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `${timestamp}-${uuid}-${safeFileName}`);
  }
});

const localUpload = multer({ 
  storage: localStorage,
  limits: {
    fileSize: 100 * 1024 * 1024 // 100MB
  }
});

/**
 * Helper function to detect file type from name
 */
function detectFileTypeFromName(fileName: string): 'csv' | 'tsv' | 'zip' | 'unknown' {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.tsv')) {
    return 'tsv';
  } else if (lowerName.endsWith('.csv')) {
    return 'csv';
  } else if (lowerName.endsWith('.zip')) {
    return 'zip';
  }
  return 'unknown';
}

/**
 * Generate a signed URL for uploading a file to GCS (production only)
 * In development, return a flag to use local upload
 */
router.post(
  '/get-upload-url',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    log.info('signed-url-routes', '/get-upload-url called');
    log.info('signed-url-routes', 'NODE_ENV:', env.NODE_ENV);
    log.info('signed-url-routes', 'Request body:', req.body);
    
    try {
      const { fileName, contentType } = req.body;
      
      if (!fileName) {
        log.error('signed-url-routes', 'No fileName provided');
        return res.status(400).json({
          success: false,
          error: 'Filename is required'
        });
      }
      
      log.info('signed-url-routes', 'Processing file:', fileName);
      
      // Detect file type from name
      const fileType = detectFileTypeFromName(fileName);
      log.info('signed-url-routes', 'Detected file type:', fileType);
      
      if (fileType === 'unknown') {
        log.error('signed-url-routes', 'Unsupported file type');
        return res.status(400).json({
          success: false,
          error: 'Unsupported file format. Please upload a CSV, TSV, or ZIP file.'
        });
      }
      
      // In development, return a flag to use local upload
      if (env.NODE_ENV === 'development') {
        log.info('signed-url-routes', 'Development mode - using local upload');
        return res.json({
          success: true,
          useLocalUpload: true,
          fileName,
          fileType
        });
      }
      
      // In production, generate signed URL for GCS
      log.info('signed-url-routes', 'Production mode - generating GCS signed URL');
      
      if (!contentType) {
        log.error('signed-url-routes', 'No contentType provided in production mode');
        return res.status(400).json({
          success: false,
          error: 'Content type is required'
        });
      }
      
      const { signedUrl, gcsFileName } = await storageService.getSignedUrlForUpload(
        fileName,
        contentType,
        15
      );
      
      log.info('signed-url-routes', 'Generated signed URL for:', gcsFileName);
      
      res.json({
        success: true,
        signedUrl,
        fileName,
        generatedFileName: gcsFileName,
        fileType,
        expires: new Date(Date.now() + 15 * 60 * 1000).toISOString()
      });
    } catch (error) {
      log.error('signed-url-routes', 'Error in /get-upload-url:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to generate upload URL'
      });
    }
    return;
  }
);

// Replace the /upload-local route with this version:

router.post(
  '/upload-local',
  checkModulePermission('product-data', 'access'),
  localUpload.single('file'),
  async (req, res) => {
    log.info('signed-url-routes', '/upload-local called');
    log.info('signed-url-routes', 'NODE_ENV:', env.NODE_ENV);
    log.info('signed-url-routes', 'Has file:', !!req.file);
    
    try {
      if (env.NODE_ENV !== 'development') {
        log.error('signed-url-routes', 'Local upload attempted in non-development mode');
        return res.status(403).json({
          success: false,
          error: 'Local upload only available in development'
        });
      }

      if (!req.file) {
        log.error('signed-url-routes', 'No file in request');
        return res.status(400).json({
          success: false,
          error: 'No file uploaded'
        });
      }

      log.info('signed-url-routes', 'File uploaded:', {
        originalName: req.file.originalname,
        filename: req.file.filename,
        size: req.file.size,
        path: req.file.path
      });

      const fileType = detectFileTypeFromName(req.file.originalname);
      log.info('signed-url-routes', 'File type:', fileType);

      if (fileType === 'zip') {
        log.info('signed-url-routes', 'ZIP file uploaded - needs extraction');
        return res.json({
          success: true,
          message: 'ZIP file uploaded successfully. Extraction required.',
          fileName: req.file.originalname,
          generatedFileName: req.file.filename,
          fileType: 'zip',
          needsExtraction: true
        });
      }

  
      if (fileType === 'csv') {
        log.info('signed-url-routes', 'CSV file uploaded, starting TSV conversion...');
        // req.file.path is the path to the CSV in the 'uploads' folder
        const newTsvPath = await convertCsvToTsv(req.file.path, req.file.originalname);
        
        const newGeneratedFileName = `converted-${req.file.filename}.tsv`;
        const newOriginalName = path.basename(newTsvPath);
        
        // Copy new TSV file to the 'uploads' dir with a new generated name
        const newLocalUploadPath = path.join(env.UPLOADS_DIR, newGeneratedFileName);
        fs.copyFileSync(newTsvPath, newLocalUploadPath);
        
        // Clean up the original CSV and the temp TSV
        fs.unlinkSync(req.file.path); // Delete original CSV from 'uploads'
        fs.unlinkSync(newTsvPath); // Delete temp TSV from 'os.tmpdir'
        
        log.info('signed-url-routes', 'File converted and moved to uploads');
        
        return res.json({
          success: true,
          message: 'CSV file uploaded and converted to TSV',
          fileName: newOriginalName, // e.g., "original.tsv"
          generatedFileName: newGeneratedFileName,
          fileType: 'tsv' // Now it's a TSV
        });
      }
  

      log.info('signed-url-routes', 'TSV file uploaded successfully');
      res.json({
        success: true,
        message: 'File uploaded successfully',
        fileName: req.file.originalname,
        generatedFileName: req.file.filename,
        fileType
      });
    } catch (error) {
      log.error('signed-url-routes', 'Error in /upload-local:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to upload file'
      });
    }
    return;
  }
);





/**
 * Confirm a file upload was completed (production only)
 */
router.post(
  '/confirm-upload',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    let tempCsvPath: string | undefined;
    let newTsvPath: string | undefined;

    try {
      const { fileName, generatedFileName } = req.body;
      
      if (!fileName || !generatedFileName) {
        return res.status(400).json({
          success: false,
          error: 'Filename and generatedFileName are required'
        });
      }
      
      // Check if file exists in GCS
      const exists = await storageService.fileExists(generatedFileName);
      if (!exists) {
        return res.status(404).json({
          success: false,
          error: 'File not found in storage. Upload may not have completed successfully.'
        });
      }
      
      // Get file type
      const fileType = detectFileTypeFromName(fileName);

      if (fileType === 'csv') {
        log.info('signed-url-routes', `GCS: CSV file detected (${generatedFileName}), starting conversion...`);
        
        // 1. Download CSV from GCS to temp dir
        tempCsvPath = path.join(tempDir, generatedFileName);
        await storageService.downloadFile(generatedFileName, tempCsvPath);
        log.info('signed-url-routes', `GCS: Downloaded to ${tempCsvPath}`);

        // 2. Convert to TSV
        newTsvPath = await convertCsvToTsv(tempCsvPath, fileName);
        const newOriginalName = path.basename(newTsvPath);

        // 3. Upload new TSV to GCS
        const newGeneratedTsvName = `converted-${generatedFileName}.tsv`;
        await storageService.uploadFile(newTsvPath, newGeneratedTsvName);
        log.info('signed-url-routes', `GCS: Uploaded new TSV: ${newGeneratedTsvName}`);

        // 4. Delete original CSV from GCS
        await storageService.deleteFile(generatedFileName);
        log.info('signed-url-routes', `GCS: Deleted original CSV: ${generatedFileName}`);

        // 5. Clean up local temp files (handled in finally block)

        // 6. Return response for the new TSV file
        return res.json({
          success: true,
          message: 'CSV file uploaded, converted, and confirmed',
          fileName: newOriginalName,
          generatedFileName: newGeneratedTsvName,
          fileType: 'tsv'
        });
      }
        
      // Response depends on file type
      let response: UploadResponse;
      
      if (fileType === 'zip') {
        response = {
          success: true,
          message: 'ZIP file uploaded successfully. Extraction required.',
          fileName,
          generatedFileName,
          fileType: 'zip',
          needsExtraction: true
        };
      } else {
        response = {
          success: true,
          message: 'File uploaded successfully',
          fileName,
          generatedFileName,
          fileType
        };
      }
      
      res.json(response);
    } catch (error) {
      log.error('shared', 'Error confirming upload:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to confirm upload'
      });
    } finally {
      // Ensure temp files are cleaned up even if an error occurs
      try {
        if (tempCsvPath && fs.existsSync(tempCsvPath)) fs.unlinkSync(tempCsvPath);
        if (newTsvPath && fs.existsSync(newTsvPath)) fs.unlinkSync(newTsvPath);
      } catch (cleanErr) {
        log.warn('shared', 'Failed to cleanup temp conversion files:', cleanErr);
      }
    }
    return;
  }
);

export const signedUrlRoutes = router;
