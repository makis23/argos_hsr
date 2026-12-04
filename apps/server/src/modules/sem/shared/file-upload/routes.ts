// apps/server/src/modules/sem/shared/file-upload/routes.ts
import express, { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { storageService } from '../../../../services/storageService';
import { feedParserService } from '../../feed-quality-check/services/FeedParserService';
import { extractZipRoute } from './extract-zip-routes';
import {signedUrlRoutes} from './signed-url-routes';
import env from '../../../../config/env';
import path from 'path';
import fs from 'fs';
import { log } from '../../../../utils/log';
const router: Router = express.Router();

// Add the signed URL routes
router.use(signedUrlRoutes);

// Keep the ZIP extraction route
router.use(extractZipRoute);

// Add explicit file cleanup endpoint with better error handling

router.post('/cleanup', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const { fileName } = req.body;
    
    if (!fileName) {
      return res.status(400).json({ 
        success: false, 
        error: 'Filename is required' 
      });
    }

    let fileCleanedUp = false;
    let parsedFileCleanedUp = false;

    if (env.NODE_ENV === 'production') {
      // Production: Delete from GCS
      log.info('shared', `Starting cleanup for file in GCS: ${fileName}`);
      
      try {
        const exists = await storageService.fileExists(fileName);
        if (exists) {
          await storageService.deleteFile(fileName);
          log.info('shared', `Deleted file from GCS: ${fileName}`);
          fileCleanedUp = true;
        } else {
          log.info('shared', `File not found in GCS: ${fileName}`);
        }
      } catch (gcsError) {
        log.error('shared', 'Error deleting file from GCS:', gcsError);
      }

      // Clean up parsed file
      try {
        parsedFileCleanedUp = await feedParserService.cleanupParsedFile(fileName);
      } catch (parsedError) {
        log.error('shared', 'Error cleaning up parsed file:', parsedError);
      }
    } else {
      // Development: Delete from local filesystem
      log.info('shared', `Starting cleanup for local file: ${fileName}`);
      const filePath = path.join(env.UPLOADS_DIR, fileName);
      
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
          log.info('shared', `Deleted local file: ${filePath}`);
          fileCleanedUp = true;
        } catch (err) {
          log.error('shared', `Error deleting local file ${filePath}:`, err);
        }
      } else {
        log.info('shared', `File not found locally: ${filePath}`);
      }
    }

    if (fileCleanedUp || parsedFileCleanedUp) {
      res.json({ 
        success: true, 
        message: 'Files cleaned up successfully',
        details: { fileCleanedUp, parsedFileCleanedUp }
      });
    } else {
      res.json({ 
        success: true, 
        message: 'No files were found to clean up',
        warning: 'Files may have already been deleted'
      });
    }
  } catch (error) {
    log.error('shared', 'Cleanup error:', error);
    res.status(500).json({ 
      success: false, 
      error: 'Failed to clean up file',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
  return;
});
export const fileUploadRoutes = router;