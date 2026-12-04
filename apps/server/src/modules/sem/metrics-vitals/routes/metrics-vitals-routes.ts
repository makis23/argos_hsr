// apps/server/src/modules/sem/metrics-vitals/routes/metrics-vitals-routes.ts
import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { AdPlatformFilters } from '@argos/types';
import { adPlatformsService } from '../service';
import { log } from '../../../../utils/log';

const router: Router = express.Router();

// Get metrics data for the Metrics & Vitals feature
router.post('/metrics-vitals/data', checkModulePermission('sem', 'access'), async (req: Request, res: Response) => {
  try {
    const filters = req.body as AdPlatformFilters;
    
    // Validate required fields
    if (!filters.startDate || !filters.endDate) {
      return res.status(400).json({
        success: false,
        error: 'Start date and end date are required',
      });
    }

    if (!filters.metrics || filters.metrics.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'At least one metric must be selected',
      });
    }

    if (!filters.labels || filters.labels.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'At least one label must be selected',
      });
    }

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

    // Get metrics data using the service
    const chartData = await adPlatformsService.getMetricsData(filters);
    
    return res.json({
      success: true,
      data: chartData,
    });
  } catch (error) {
    log.error('metrics-vitals', 'Error fetching metrics data:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching metrics data',
    });
  }
  return;
});

export const metricsRoutes = router;