// apps/server/src/modules/sem/reality-check/routes.ts
import express, { Router, Request, Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { realityCheckService } from './service';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Store progress for each request
const progressStore = new Map<string, { progress: number; data?: any; error?: string }>();

// GET endpoint for progress polling
router.get(
  '/reality-check/progress/:requestId',
  checkModulePermission('sem', 'access'),
  async (req: Request, res: Response) => {
    try {
      const { requestId } = req.params;
      
      if (!requestId) {
        return res.status(400).json({
          success: false,
          error: 'Request ID is required'
        });
      }
      
      const progressData = progressStore.get(requestId);
      
      if (!progressData) {
        return res.status(404).json({
          success: false,
          error: 'Request not found'
        });
      }
      
      res.json({
        success: true,
        progress: progressData.progress,
        data: progressData.data,
        error: progressData.error
      });
    } catch (error) {
      log.error('reality-check', 'Error fetching progress:', error);
      res.status(500).json({
        success: false,
        error: 'An error occurred while fetching progress'
      });
    } return;
  }
 
);

// Get reality check data (tier and campaign overspend) with progress tracking
router.post(
  '/reality-check',
  checkModulePermission('sem', 'access'),
  body('clientId').isString().notEmpty().withMessage('Client ID is required'),
  body('websiteId').optional(),
  async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          error: 'Invalid parameters',
          details: errors.array()
        });
      }

      const { clientId, websiteId } = req.body;
      
      // Generate unique request ID
      const requestId = `${Date.now()}-${Math.random().toString(36).substring(7)}`;
      
      // Initialize progress tracking
      progressStore.set(requestId, { progress: 0 });
      
      // Send immediate response with requestId
      res.json({
        success: true,
        requestId
      });
      
      // Process data in background
      (async () => {
        try {
          if (clientId === 'ALL') {
            log.info('reality-check', 'Fetching portfolio reality check data for all clients');
          } else {
            log.info('reality-check', `Fetching reality check data for client: ${clientId}, website: ${websiteId || 'ALL'}`);
          }

          const data = await realityCheckService.getOverspendData(
            clientId, 
            websiteId,
            (progress: number) => {
              // Update progress
              const current = progressStore.get(requestId);
              if (current) {
                progressStore.set(requestId, { ...current, progress });
              }
            }
          );

          // Store final result
          progressStore.set(requestId, { 
            progress: 100, 
            data 
          });
          
          // Clean up after 5 minutes
          setTimeout(() => {
            progressStore.delete(requestId);
          }, 5 * 60 * 1000);
          
        } catch (error) {
          log.error('reality-check', 'Error in background processing:', error);
          progressStore.set(requestId, { 
            progress: -1, 
            error: error instanceof Error ? error.message : 'An error occurred' 
          });
        }
      })();
      
    } catch (error) {
      log.error('reality-check', 'Error initiating reality check:', error);
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while initiating data fetch'
      });
    } return;
  }
);

// Get all clients
router.get('/clients', async (req: Request, res: Response) => {
  try {
    const clients = await realityCheckService.getClients();
    
    res.json({
      success: true,
      data: clients,
    });
  } catch (error) {
    log.error('reality-check', 'Error fetching clients:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching clients',
    });
  }
  return;
});

// Get websites for a specific client
router.get('/clients/:clientId/websites', async (req: Request, res: Response) => {
  try {
    const { clientId } = req.params;
    
    if (!clientId) {
      return res.status(400).json({
        success: false,
        error: 'Client ID is required',
      });
    }
    
    const websites = await realityCheckService.getClientWebsites(clientId);
    
    res.json({
      success: true,
      data: websites,
    });
  } catch (error) {
    log.error('reality-check', 'Error fetching client websites:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching client websites',
    });
  }
  return;
});

// Get all websites with client info
router.get('/websites', async (req: Request, res: Response) => {
  try {
    const websites = await realityCheckService.getAllWebsites();
    
    res.json({
      success: true,
      data: websites,
    });
  } catch (error) {
    log.error('reality-check', 'Error fetching websites:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching websites',
    });
  }
  return;
});

export const realityCheckRoutes = router;