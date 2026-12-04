// apps/server/src/modules/sem/routes/semDiagnosticsRoutes.ts
import { Router, Request, Response } from "express";
import { query, validationResult } from "express-validator";
import { checkModulePermission } from "../../admin/modulePermissions/middleware";
import { argosPool } from "../../../config/database";
import { SemDiagnosticsService } from "./SemDiagnosticsService";
import { semDiagnosticsDataService } from "./SemDiagnosticsDataService"; 
import { log } from '../../../utils/log';

const SEM_DIAGNOSTICS_MODULE_ID = "sem";
const router = Router();
const semDiagnosticsService = new SemDiagnosticsService(argosPool);

/**
 * Get SEM waterfall diagnostics data
 * Used by SEM Diagnostics waterfall charts
 */
router.get(
  '/sem-waterfall',
  checkModulePermission(SEM_DIAGNOSTICS_MODULE_ID, 'access'),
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
      
      log.info('sem-diagnostics', 'SEM Waterfall request received:', { website, startDate, endDate, comparison, clientId });
      
      const dimensions = ["client", "channel", "labels", "adType", "website", "campaign"];
      const metrics = ["cost", "clicks", "conversionValue", "conversions", "cos", "convRate", "cpa", "cpc", "aov"];

      // Use the updated service that fetches both Google and Microsoft Ads data with labels
      const waterfallData = await semDiagnosticsDataService.getFilteredWaterfallData(
        website,
        { from: startDate, to: endDate },
        comparison, 
        { dimensions, metrics, clientId }
      );

      // These functions now operate on the pre-filtered data that includes both platforms
      const processedData = semDiagnosticsService.processWaterfallComponents(waterfallData.combinedData);
      const metrics_summary = semDiagnosticsService.calculateWaterfallMetrics(waterfallData.combinedData);
      const distinctAdTypes = semDiagnosticsService.getDistinctAdTypes(waterfallData.combinedData);
      const distinctLabels = semDiagnosticsService.getDistinctLabels(waterfallData.combinedData);

      res.json({
        success: true,
        data: {
          ...waterfallData,
          processedComponents: processedData,
          metrics: metrics_summary,
          adTypes: distinctAdTypes,
          labels: distinctLabels
        },
        metadata: {
          totalRecords: waterfallData.combinedData?.length || 0,
          dateRange: { from: startDate.toISOString().split('T')[0], to: endDate.toISOString().split('T')[0] },
          comparison
        }
      });
    } catch (error: any) {
      log.error('sem-diagnostics', 'Error fetching SEM waterfall data:', error);
      res.status(500).json({ 
        success: false, 
        error: 'Failed to fetch waterfall data',
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });
    }
  }
);

export const semDiagnosticsRoutes = router;