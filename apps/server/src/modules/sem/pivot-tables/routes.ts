// apps/server/src/modules/sem/pivot-tables/routes.ts
import { Router, Request, Response } from 'express';
import { query, body, validationResult } from 'express-validator';
import { pivotTableService } from './services/PivotTableService';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { exportRoutes } from './routes/export-routes';
import { combinedRoutes } from './routes/combined-routes';
import { log } from '../../../utils/log';

const SEM_MODULE_ID = 'sem';
const router = Router();


router.post(
  '/pivot-table',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  // Validate query parameters
  query('website').notEmpty().withMessage('website is required').isString(),
  query('startDate')
    .notEmpty()
    .withMessage('startDate is required')
    .isISO8601()
    .withMessage('startDate must be in a valid YYYY-MM-DD format'),
  query('endDate')
    .notEmpty()
    .withMessage('endDate is required')
    .isISO8601()
    .withMessage('endDate must be in a valid YYYY-MM-DD format'),
  query('comparison').notEmpty().withMessage('comparison is required').isString(),
  // Validate body parameters
  body('dimensions').isArray().withMessage('dimensions must be an array'),
  body('metrics').isArray().withMessage('metrics must be an array'),
  body('showComparison').isBoolean().withMessage('showComparison must be a boolean'),
  // Make clientId optional
  body('clientId').optional().isString().withMessage('clientId must be a string if provided'),
  body('weekStartDay').optional().isIn(['sunday', 'monday']).withMessage('weekStartDay must be sunday or monday'),
  async (req: Request, res: Response): Promise<void> => {
    // Check validation results
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ 
        success: false, 
        error: 'Validation error', 
        details: errors.array() 
      });
      return;
    }
    
    try {
      const website = req.query.website as string;
      const startDate = new Date(req.query.startDate as string);
      const endDate = new Date(req.query.endDate as string);
      const comparison = req.query.comparison as string;
      
      // Destructure with type safety
      const {
        dimensions,
        metrics,
        showComparison,
        clientId,
        weekStartDay
      }: {
        dimensions: string[],
        metrics: string[],
        showComparison: boolean,
        clientId?: string,
        weekStartDay?: 'sunday' | 'monday'
      } = req.body;
      
      log.info('pivot-tables', 'Pivot table request received:', {
        website,
        startDate,
        endDate,
        comparison,
        dimensions,
        metrics,
        showComparison,
        clientId
      });
      
    
      if (!dimensions || dimensions.length === 0) {
        res.status(400).json({
          success: false,
          error: 'At least one dimension is required'
        });
        return;
      }
      
      if (!metrics || metrics.length === 0) {
        res.status(400).json({
          success: false,
          error: 'At least one metric is required'
        });
        return;
      }
      
      // Fetch pivot table data with enhanced dimensional support and client ID
      const pivotData = await pivotTableService.getPivotTableData(
        website,
        { from: startDate, to: endDate },
        comparison,
        {
          dimensions,
          metrics,
          showComparison,
          clientId,
          weekStartDay
        }
      );

      res.json({
        success: true,
        data: pivotData
      });
    } catch (error: any) {
      log.error('pivot-tables', 'Error fetching pivot table data:', error);
      
      // Improved error response with more details
      let errorMessage = 'Failed to fetch pivot data';
      let errorDetails = undefined;
      
      if (error.message) {
        errorMessage = error.message;
      }
      
      if (error.stack) {
        // In development, include stack trace 
        if (process.env.NODE_ENV === 'development') {
          errorDetails = error.stack;
        }
      }
      
      if (error.message && error.message.includes('permission')) {
        res.status(403).json({ 
          success: false, 
          error: errorMessage,
          details: errorDetails
        });
      } else {
        res.status(500).json({ 
          success: false, 
          error: errorMessage,
          details: errorDetails,
          code: error.code
        });
      }
    }
  }
);








router.use(exportRoutes);
router.use(combinedRoutes);


export const pivotTableRoutes = router;