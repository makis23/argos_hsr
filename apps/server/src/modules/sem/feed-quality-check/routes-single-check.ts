// apps/server/src/modules/sem/feed-quality-check/routes-single-check.ts
import express, { Router } from 'express';
import { FeedQualitySingleCheckService } from './services/SingleCheckService';
import { feedParserService } from './services/FeedParserService';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { StreamError } from '../shared/utils/StreamUtils';
import { CheckerId, checkerMap } from './checkers';
import { storageService } from '../../../services/storageService';
import env from '../../../config/env';
import fs from 'fs';
import path from 'path';
import { log } from '../../../utils/log';


// Create the router
const router: Router = express.Router();

// Track active analyses to prevent duplicate requests
const activeAnalyses = new Set<string>();

// Track when checks were last run (for throttling)
const lastChecks = new Map<string, number>();

// Set up the analyze-single-check route
router.get('/analyze-single-check', checkModulePermission('product-data', 'access'), async (req, res) => {
  const fileName = req.query.fileName as string;
  const check = req.query.check as string;
  const uniqueId = req.query.uniqueId || Date.now().toString();

  // Validate inputs
  if (!fileName) {
    return res.status(400).json({ error: 'Filename is required' });
  }

  if (!check) {
    return res.status(400).json({ error: 'Check ID is required' });
  }

  // Validate that the check exists
  if (!Object.keys(checkerMap).includes(check)) {
    return res.status(400).json({ error: `Invalid check ID: ${check}` });
  }

  // Check if this file+check combination is already being analyzed
  const analysisKey = `${fileName}-${check}-${uniqueId}`;
  if (activeAnalyses.has(analysisKey)) {
    log.info('feed-quality-check', `Analysis already in progress for ${analysisKey}, rejecting duplicate request`);
    return res.status(409).json({ error: 'Analysis already in progress for this check' });
  }

  // Throttle check execution - ensure at least 1 second between checks for the same file
  const fileKey = `${fileName}`;
  const now = Date.now();
  const lastCheckTime = lastChecks.get(fileKey) || 0;
  
  if (now - lastCheckTime < 1000) {
    const waitTime = 1000 - (now - lastCheckTime);
    log.info('feed-quality-check', `Throttling check ${check} for file ${fileName}. Waiting ${waitTime}ms.`);
    
    // Return a 429 status with a retry header
    return res.status(429).json({ 
      error: 'Too many requests',
      retryAfter: Math.ceil(waitTime / 1000),
      message: `Please wait ${Math.ceil(waitTime / 1000)} seconds before requesting this check.`
    });
  }
  
  // Update last check time
  lastChecks.set(fileKey, now);


  
 // Check if the file exists (GCS in production, local in development)
try {
  const exists = env.NODE_ENV === 'production' 
    ? await storageService.fileExists(fileName)
    : fs.existsSync(path.join(env.UPLOADS_DIR, fileName));
    
  if (!exists) {
    const storageType = env.NODE_ENV === 'production' ? 'GCS' : 'local';
    log.error('feed-quality-check', `File not found in ${storageType} storage:`, fileName);
    return res.status(404).json({ error: `File not found in ${storageType} storage` });
  }
} catch (error) {
  const storageType = env.NODE_ENV === 'production' ? 'GCS' : 'local';
  log.error('feed-quality-check', `Error checking ${storageType} file existence:`, error);
  return res.status(500).json({ error: `Error accessing ${storageType} storage` });
}




  // Add to active analyses
  activeAnalyses.add(analysisKey);
  log.info('feed-quality-check', `Starting analysis for ${analysisKey}`);

  // Set up SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': env.CORS_ORIGIN,
    'Access-Control-Allow-Credentials': 'true',
  });

  // Keep connection alive with heartbeats - increased frequency
  const heartbeat = setInterval(() => res.write(':\n\n'), 3000);

  // Cleanup function
  const cleanup = () => {
    clearInterval(heartbeat);
    activeAnalyses.delete(analysisKey);
    log.info('feed-quality-check', `Removed ${analysisKey} from active analyses`);
    
    // Force garbage collection if available
    try {
      if ((global as any).gc) {
        log.info('feed-quality-check', 'Running garbage collection after check completion');
        (global as any).gc();
      }
    } catch (e) {
      log.info('feed-quality-check', 'Could not force garbage collection');
    }
    
    res.end();
  };

  // Handle client disconnect
  res.on('close', () => {
    log.info('feed-quality-check', 'Client disconnected, cleaning up');
    cleanup();
  });

  try {
    // Convert check string to CheckerId and validate
    const checkId = check as CheckerId;
    
    // Create service for single check processing
    const service = new FeedQualitySingleCheckService(checkId);

    // Initial connection message
    log.info('feed-quality-check', 'Sending initial connection message');
    res.write(`data: ${JSON.stringify({ status: 'connected' })}\n\n`);

    // Track last progress update time to prevent sending too many updates
    let lastProgressUpdate = 0;
    const PROGRESS_UPDATE_THROTTLE = 500; // Only send progress updates every 500ms

    // Handle progress updates
    service.on('progress', (progress) => {
      const now = Date.now();
      
      // Throttle progress updates
      const isFirstUpdate = progress.processed === 0;
      const isLastUpdate = progress.total && progress.processed >= progress.total;
      const shouldSendUpdate = isFirstUpdate || isLastUpdate || 
                              (now - lastProgressUpdate >= PROGRESS_UPDATE_THROTTLE);
      
      if (shouldSendUpdate) {
        lastProgressUpdate = now;
        res.write(`data: ${JSON.stringify({ progress })}\n\n`);
      }
    });

    // Process the file for this single check
    log.info('feed-quality-check', `Processing file ${fileName} for check ${checkId}`);
    const results = await service.analyzeSingleCheck(fileName);
    log.info('feed-quality-check', `Analysis complete for check ${checkId}, found ${results.errors.length} errors`);

    // Send completed message with results
    log.info('feed-quality-check', 'Sending completion message');
    res.write(`data: ${JSON.stringify({
      completed: true,
      results
    })}\n\n`);

    cleanup();

  } catch (error) {
    log.error('feed-quality-check', `Analysis error for check ${check}:`, error);
    let errorMessage = 'Analysis failed';
    let errorDetails = undefined;

    if (error instanceof StreamError) {
      errorMessage = error.message;
      errorDetails = {
        stage: error.stage,
        details: error.details
      };
    }

    res.write(`data: ${JSON.stringify({ 
      error: errorMessage,
      details: errorDetails
    })}\n\n`);

    cleanup();
  }
  return;
});

export default router;