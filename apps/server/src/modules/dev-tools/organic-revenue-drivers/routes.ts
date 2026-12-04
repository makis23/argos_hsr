// apps/server/src/modules/dev-tools/organic-revenue-drivers/routes.ts
import { Router, Request, Response } from "express";
import { query, validationResult } from "express-validator";
import { checkModulePermission } from "../../admin/modulePermissions/middleware";
import { organicRevenueDriversService } from "./service";
import { log } from '../../../utils/log';

const ORGANIC_REVENUE_DRIVERS_MODULE_ID = "dev-tools";
const router = Router();

/**
 * Get Organic Revenue Drivers waterfall data
 */
router.get(
  '/organic-waterfall',
  checkModulePermission(ORGANIC_REVENUE_DRIVERS_MODULE_ID, 'access'),
  query('website').notEmpty().withMessage('website is required').isString(),
  query('startDate').notEmpty().withMessage('startDate is required').isISO8601(),
  query('endDate').notEmpty().withMessage('endDate is required').isISO8601(),
  query('comparison').notEmpty().withMessage('comparison is required').isString(),
  query('clientId').notEmpty().withMessage('clientId is required').isString(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }
    
    try {
      const website = req.query.website as string;
      const comparison = req.query.comparison as string;
      const clientId = req.query.clientId as string;
      const startDate = new Date(req.query.startDate as string);
      const endDate = new Date(req.query.endDate as string);
      
      log.info('organic-revenue-drivers', 'Organic Revenue Drivers request received:', { website, startDate, endDate, comparison, clientId });
      
      const waterfallData = await organicRevenueDriversService.getOrganicRevenueData(
        clientId,
        website,
        { from: startDate, to: endDate },
        comparison
      );

      res.json({
        success: true,
        data: waterfallData,
        metadata: {
          totalRecords: waterfallData.combinedData?.length || 0,
          dateRange: { from: startDate.toISOString().split('T')[0], to: endDate.toISOString().split('T')[0] },
          comparison
        }
      });
    } catch (error: any) {
      log.error('organic-revenue-drivers', 'Error fetching Organic Revenue Drivers data:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Failed to fetch organic waterfall data',
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });
    }
  }
);

export const organicRevenueDriversRoutes = router;