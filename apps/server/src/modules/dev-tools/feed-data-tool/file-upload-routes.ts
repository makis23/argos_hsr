// apps/server/src/modules/dev-tools/feed-data-tool/file-upload-routes.ts

import express, { Router } from 'express';
import multer from 'multer';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { storageService } from '../../../services/storageService';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import os from 'os';
import env from '../../../config/env';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Temp directory for file processing
const tempDir = path.join(os.tmpdir(), 'argos-feed-data-tool');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

// Configure multer for local development uploads
const localStorage = multer.diskStorage({
  destination: function (_req, _file, cb) {
    const uploadDir = path.join(env.UPLOADS_DIR, 'feed-data-tool');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (_req, file, cb) {
    const timestamp = Date.now();
    const uuid = uuidv4();
    const safeFileName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `${timestamp}-${uuid}-${safeFileName}`);
  }
});

const localUpload = multer({
  storage: localStorage,
  limits: {
    fileSize: 500 * 1024 * 1024 // 500MB limit
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.csv', '.txt', '.tsv'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV, TSV, and TXT files are allowed'));
    }
  }
});

/**
 * Helper function to detect file type from name
 */
function detectFileType(fileName: string): 'csv' | 'tsv' | 'txt' | 'unknown' {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.tsv')) return 'tsv';
  if (lowerName.endsWith('.csv')) return 'csv';
  if (lowerName.endsWith('.txt')) return 'txt';
  return 'unknown';
}

/**
 * Get upload URL - returns signed URL for GCS (production) or local upload flag (development)
 */
router.post(
  '/get-upload-url',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    log.info('feed-data-tool/file-upload', '/get-upload-url called');

    try {
      const { fileName, contentType } = req.body;

      if (!fileName) {
        return res.status(400).json({
          success: false,
          error: 'Filename is required'
        });
      }

      const fileType = detectFileType(fileName);
      if (fileType === 'unknown') {
        return res.status(400).json({
          success: false,
          error: 'Unsupported file format. Please upload a CSV, TSV, or TXT file.'
        });
      }

      // Development mode - use local upload
      if (env.NODE_ENV === 'development') {
        log.info('feed-data-tool/file-upload', 'Development mode - using local upload');
        return res.json({
          success: true,
          useLocalUpload: true,
          fileName,
          fileType
        });
      }

      // Production mode - generate GCS signed URL
      log.info('feed-data-tool/file-upload', 'Production mode - generating GCS signed URL');

      if (!contentType) {
        return res.status(400).json({
          success: false,
          error: 'Content type is required for production upload'
        });
      }

      const { signedUrl, gcsFileName } = await storageService.getSignedUrlForUpload(
        `feed-data-tool/${fileName}`,
        contentType,
        30 // 30 minutes expiry for large files
      );

      log.info('feed-data-tool/file-upload', 'Generated signed URL for:', gcsFileName);

      res.json({
        success: true,
        signedUrl,
        fileName,
        generatedFileName: gcsFileName,
        fileType,
        expires: new Date(Date.now() + 30 * 60 * 1000).toISOString()
      });
    } catch (error) {
      log.error('feed-data-tool/file-upload', 'Error in /get-upload-url:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to generate upload URL'
      });
    }return;
  } 
);

/**
 * Local file upload endpoint (development only)
 */
router.post(
  '/upload-local',
  checkModulePermission('product-data', 'access'),
  localUpload.single('file'),
  async (req, res) => {
    log.info('feed-data-tool/file-upload', '/upload-local called');

    try {
      if (env.NODE_ENV !== 'development') {
        return res.status(403).json({
          success: false,
          error: 'Local upload only available in development'
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          error: 'No file uploaded'
        });
      }

      log.info('feed-data-tool/file-upload', 'File uploaded:', {
        originalName: req.file.originalname,
        filename: req.file.filename,
        size: req.file.size,
        path: req.file.path
      });

      const fileType = detectFileType(req.file.originalname);

      res.json({
        success: true,
        message: 'File uploaded successfully',
        fileName: req.file.originalname,
        generatedFileName: req.file.filename,
        filePath: req.file.path,
        fileType
      });
    } catch (error) {
      log.error('feed-data-tool/file-upload', 'Error in /upload-local:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to upload file'
      });
    }return;
  }
);

/**
 * Confirm upload completed (production - verifies file in GCS)
 */
router.post(
  '/confirm-upload',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    log.info('feed-data-tool/file-upload', '/confirm-upload called');

    try {
      const { fileName, generatedFileName } = req.body;

      if (!fileName || !generatedFileName) {
        return res.status(400).json({
          success: false,
          error: 'fileName and generatedFileName are required'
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

      const fileType = detectFileType(fileName);

      res.json({
        success: true,
        message: 'File upload confirmed',
        fileName,
        generatedFileName,
        fileType
      });
    } catch (error) {
      log.error('feed-data-tool/file-upload', 'Error in /confirm-upload:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to confirm upload'
      });
    }return;
  }
);

/**
 * Cleanup uploaded file
 */
router.post(
  '/cleanup',
  checkModulePermission('product-data', 'access'),
  async (req, res) => {
    try {
      const { generatedFileName } = req.body;

      if (!generatedFileName) {
        return res.status(400).json({
          success: false,
          error: 'generatedFileName is required'
        });
      }

      if (env.NODE_ENV === 'production') {
        // Production: Delete from GCS
        const exists = await storageService.fileExists(generatedFileName);
        if (exists) {
          await storageService.deleteFile(generatedFileName);
          log.info('feed-data-tool/file-upload', `Deleted file from GCS: ${generatedFileName}`);
        }
      } else {
        // Development: Delete from local filesystem
        const localPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', generatedFileName);
        if (fs.existsSync(localPath)) {
          fs.unlinkSync(localPath);
          log.info('feed-data-tool/file-upload', `Deleted local file: ${localPath}`);
        }
      }

      res.json({ success: true });
    } catch (error) {
      log.error('feed-data-tool/file-upload', 'Error in /cleanup:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to cleanup file'
      });
    }return;
  }
);

export const feedDataToolFileUploadRoutes = router;