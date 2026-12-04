// apps/server/src/modules/clients/portfolio-performance/routes.ts
import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { portfolioPerformanceService } from './service';
import { log } from '../../../utils/log';

const router: Router = express.Router();

// Portfolio Performance API endpoint
router.post('/portfolio-performance', checkModulePermission('clients', 'access'), async (req: Request, res: Response) => {
  try {
    // Extract filters from request body
    const filters = req.body.filters;
    
    if (!filters) {
      return res.status(400).json({
        success: false,
        error: 'Filters are required'
      });
    }
    
    log.info('portfolio-performance', 'Portfolio Performance API called with filters:', filters);
    
    // Get performance data based on dataSource
    try {
      let chartData;
      
      if (filters.dataSource === 'googleAds') {
        // Get Google Ads performance data
        chartData = await portfolioPerformanceService.getGoogleAdsPerformanceData(filters);
      } else if (filters.dataSource === 'googleAnalytics') {
        // Get Google Analytics performance data
        chartData = await portfolioPerformanceService.getGoogleAnalyticsPerformanceData(filters);
      } else {
        return res.status(400).json({
          success: false,
          error: 'Invalid data source specified'
        });
      }
      
      res.json({
        success: true,
        data: chartData
      });
    } catch (error) {
      log.error('portfolio-performance', `Error fetching ${filters.dataSource} performance data:`, error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : `Failed to fetch ${filters.dataSource} performance data`
      });
    }
  } catch (error) {
    log.error('portfolio-performance', 'Error in portfolio performance endpoint:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to fetch portfolio performance data'
    });
  }
  return;
});





export const portfolioRoutes = router;