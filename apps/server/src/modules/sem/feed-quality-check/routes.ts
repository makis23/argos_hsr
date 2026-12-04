// apps/server/src/modules/sem/feed-quality-check/routes.ts

import express, { Router } from 'express';
import { FeedQualityService } from './service';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import path from 'path';
import fs from 'fs';
import { StreamError } from '../shared/utils/StreamUtils';
import env from '../../../config/env';
import { CheckerId, checkerMap } from './checkers';
import singleCheckRoutes from './routes-single-check';
import { gmcService } from './services/GMCService';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { ErrorResult } from '@argos/types';
import { log } from '../../../utils/log';

const router: Router = express.Router();
router.use(singleCheckRoutes);

// Create the router outside the default export

// Track active analyses to prevent duplicate requests
const activeAnalyses = new Set<string>();

// Add explicit file cleanup endpoint with better error handling
router.post('/cleanup', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const { fileName } = req.body;
    
    if (fileName) {
      const filePath = path.join(env.UPLOADS_DIR, fileName);
      
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
          log.info('feed-quality-check', `cleaned up file: ${filePath}`);
          return res.json({ success: true, message: 'File deleted successfully' });
        } catch (err) {
          log.error('feed-quality-check', `Error deleting file ${filePath}:`, err);
          return res.json({ 
            success: false, 
            message: 'Error deleting file',
            error: err instanceof Error ? err.message : 'Unknown error'
          });
        }
      } else {
        log.info('feed-quality-check', `File not found for cleanup: ${filePath}`);
        return res.json({ success: true, message: 'File already deleted or not found' });
      }
    }
 

    
  } catch (error) {
    log.error('feed-quality-check', 'Cleanup error:', error);
    res.status(500).json({ 
      success: false, 
      error: 'Failed to clean up files',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
  return;
});



// Fetch GMC merchant ID by website
router.get('/gmc-merchant-id/:websiteId', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const { websiteId } = req.params;

    if (!websiteId) {
      return res.status(400).json({ 
        success: false, 
        error: 'Website ID is required' 
      });
    }

    // Query gmc_accounts table for merchant_id
    const [rows] = await argosPool.query<RowDataPacket[]>(
      'SELECT merchant_id FROM gmc_accounts WHERE site_id = ?',
      [websiteId]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({ 
        success: false, 
        error: 'No GMC account found for this website' 
      });
    }

    const merchantId = rows[0]!.merchant_id;

    return res.json({ 
      success: true, 
      merchantId 
    });
  } catch (error) {
    log.error('feed-quality-check', 'Error fetching merchant ID:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Failed to fetch merchant ID',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Fetch feed from GMC
router.post('/fetch-gmc-feed', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const { merchantId } = req.body;

    if (!merchantId) {
      return res.status(400).json({ 
        success: false, 
        error: 'Merchant ID is required' 
      });
    }

    log.info('feed-quality-check', `Fetching GMC feed for merchant ID: ${merchantId}`);

    // Fetch feed from GMC and save as CSV
    const result = await gmcService.fetchFeed(merchantId);

    return res.json({ 
      success: true, 
      fileName: result.fileName,
      generatedFileName: result.generatedFileName,
      useGcs: result.useGcs
    });
  } catch (error) {
    log.error('feed-quality-check', 'Error fetching GMC feed:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Failed to fetch GMC feed',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Get signed URL for direct download (works for large files)
router.get('/download-feed-url/:generatedFileName', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const { generatedFileName } = req.params;

    if (!generatedFileName) {
      return res.status(400).json({ 
        success: false, 
        error: 'Filename is required' 
      });
    }

    const downloadUrl = await gmcService.getDownloadUrl(generatedFileName);
    
    return res.json({ 
      success: true, 
      downloadUrl 
    });
  } catch (error) {
    log.error('feed-quality-check', 'Error generating download URL:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to generate download URL',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Local storage only: getDownloadUrl returns this address when USE_GCS_STORAGE is off.
router.get('/download-feed/:generatedFileName', checkModulePermission('product-data', 'access'), (req, res) => {
  const { generatedFileName } = req.params;
  if (!generatedFileName) {
    return res.status(400).json({ success: false, error: 'Filename is required' });
  }

  const fileName = path.basename(generatedFileName);
  const filePath = path.join(env.UPLOADS_DIR, fileName);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'File not found' });
  }

  return res.download(filePath, fileName, (error) => {
    if (error) log.error('feed-quality-check', 'Error downloading feed:', { fileName }, error);
  });
});



router.post('/flag-errors', checkModulePermission('product-data', 'access'), async (req, res) => {
  try {
    const errors = req.body as ErrorResult[];

    if (!errors || !Array.isArray(errors) || errors.length === 0) {
      return res.status(400).json({ success: false, error: 'No errors to flag' });
    }

    // Map errors to the table structure
 
    const values = errors.map(error => [
      error.id, 
      error.errorType,
      error.details,
      error.affectedField,
      error.value
    ]);

    const sql = `
      INSERT INTO argos.quality_check_flags 
      (item_id, check_name, details, affected_field, value) 
      VALUES ?
    `;
    
    await argosPool.query(sql, [values]);

    return res.json({ success: true, message: `Flagged ${errors.length} errors.` });

  } catch (error) {
    log.error('feed-quality-check', 'Error flagging false positives:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Failed to flag errors',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

export const feedQualityRoutes = router;