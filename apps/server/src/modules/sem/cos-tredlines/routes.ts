// apps/server/src/modules/sem/cos-trendlines/routes.ts
import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { AdPlatformFilters } from '@argos/types';
import { cosTrendlinesService } from './service';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Get COS data for Trendlines feature by labels
router.post('/cos-trendlines/data-by-labels', checkModulePermission('sem', 'access'), async (req: Request, res: Response) => {
  try {
    const filters = req.body as AdPlatformFilters;
    
    // Validate required fields
    if (!filters.startDate || !filters.endDate) {
      return res.status(400).json({
        success: false,
        error: 'Start date and end date are required',
      });
    }

    // Always set metrics to 'cos' for this feature
    filters.metrics = ['cos'];

    if (!filters.adFormats || filters.adFormats.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'At least one ad format must be selected',
      });
    }

    // Validate platform - now accepts 'both'
    if (!filters.platform || !['google', 'microsoft', 'both'].includes(filters.platform)) {
      return res.status(400).json({
        success: false,
        error: 'Valid platform (google, microsoft, or both) must be specified',
      });
    }

    // Get COS data aggregated by labels
    const labelDataMap = await cosTrendlinesService.getCosTrendlineDataByLabels(filters);
    
    return res.json({
      success: true,
      data: labelDataMap,
    });
  } catch (error) {
    log.error('cos-tredlines', 'Error fetching COS trendline data by labels:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching COS trendline data',
    });
  }
  return;
});
export const cosTrendlinesRoutes = router;