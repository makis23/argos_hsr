// apps/server/src/modules/dev-tools/email-sender/chartRoutes.ts
import express, { Router, Request, Response } from 'express';
import { chartStorageService } from './services/ChartStorageService';
import env from '../../../config/env';
import { storageService } from '../../../services/storageService';
import { log } from '../../../utils/log';

const router: Router = express.Router();

router.get('/chart/:filename', async (req: Request, res: Response) => {
  try {
    const filename = req.params.filename;
    log.info('ChartRoutes', 'Chart request received for filename:', filename);
    
    if (!filename) {
      log.info('ChartRoutes', 'No filename provided');
      return res.status(400).json({
        success: false,
        error: 'Filename is required'
      });
    }
    
    // Validate filename to prevent path traversal
    if (!/^chart-[a-f0-9\-]+\.png$/.test(filename)) {
      log.info('ChartRoutes', 'Invalid filename format:', filename);
      return res.status(400).json({
        success: false,
        error: 'Invalid filename'
      });
    }

    log.info('ChartRoutes', 'Fetching chart image from storage...');
    const imageBuffer = await chartStorageService.getChartImage(filename);
    
    if (!imageBuffer) {
      log.info('ChartRoutes', 'Chart not found in storage:', filename);
      return res.status(404).json({
        success: false,
        error: 'Chart not found'
      });
    }

    log.info('ChartRoutes', 'Chart found in storage, sending response. Buffer size:', imageBuffer.length, 'bytes');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache for 24 hours
    res.send(imageBuffer);
    log.info('ChartRoutes', 'Chart response sent successfully');
  } catch (error) {
    log.error('ChartRoutes', 'Error serving chart from storage:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to serve chart'
    });
  }
  return;
});


router.get('/static/:filename', async (req: Request, res: Response) => {
  try {
    const filename = req.params.filename;
    log.info('ChartRoutes', 'Static asset request received for filename:', filename);
    
    if (!filename) {
      log.info('ChartRoutes', 'No filename provided');
      return res.status(400).json({
        success: false,
        error: 'Filename is required'
      });
    }
    
    // Validate filename to prevent path traversal
    if (!/^[a-zA-Z0-9\-]+\.(png|jpg|jpeg|svg)$/.test(filename)) {
      log.info('ChartRoutes', 'Invalid filename format:', filename);
      return res.status(400).json({
        success: false,
        error: 'Invalid filename'
      });
    }

    const fullPath = `static-assets/${filename}`;
    log.info('ChartRoutes', 'Fetching static asset from storage...');
    
    // For production, this would fetch from GCS
    // For development, you'd need to have these files available
    if (env.NODE_ENV === 'production' || env.USE_GCS_STORAGE) {
      const stream = storageService.createReadStream(fullPath);
      const chunks: Buffer[] = [];
      
      stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      stream.on('error', (error) => {
        log.error('ChartRoutes', 'Error reading static asset from GCS:', error);
        res.status(404).json({
          success: false,
          error: 'Static asset not found'
        });
      });
      stream.on('end', () => {
        const buffer = Buffer.concat(chunks);
        log.info('ChartRoutes', 'Static asset found, sending response. Buffer size:', buffer.length, 'bytes');
        
        const contentType = filename.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
        res.send(buffer);
        log.info('ChartRoutes', 'Static asset response sent successfully');
      });
    } else {
      // For local development, return a placeholder or fetch from a local directory
      log.info('ChartRoutes', 'Local development mode - static assets should be in GCS');
      return res.status(404).json({
        success: false,
        error: 'Static assets not available in local development'
      });
    }
  } catch (error) {
    log.error('ChartRoutes', 'Error serving static asset:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to serve static asset'
    });
  }
  return;
});




export const chartRoutes = router;