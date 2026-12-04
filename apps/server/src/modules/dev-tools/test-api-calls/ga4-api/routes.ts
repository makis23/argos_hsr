// apps/server/src/modules/dev-tools/test-api-calls/ga4-api/routes.ts
import { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { ga4ApiService } from './service';
import { log } from '../../../../utils/log';

const router = Router();

/**
 * Test endpoint for running GA4 reports
 */
router.post(
  '/run-report',
  checkModulePermission('reports', 'access'),
  async (req: Request, res: Response) => {
    try {
      const result = await ga4ApiService.runReport(req.body);
      
      if (result.success) {
        res.json(result);
      } else {
        res.status(result.error?.status || 500).json(result);
      }
    } catch (error) {
      log.error('test-api-calls', 'GA4 API route error:', error);
      res.status(500).json({
        success: false,
        error: {
          message: 'Internal server error',
          details: error instanceof Error ? error.message : 'Unknown error'
        }
      });
    }
  }
);

/**
 * Endpoint for getting organic revenue data for ExecSummary
 */
router.get(
  '/organic-revenue/:websiteId',
  checkModulePermission('seo', 'access'),
  async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { startDate, endDate } = req.query;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'Website ID is required'
          }
        });
      }

      const data = await ga4ApiService.getOrganicRevenueData(
        websiteId,
        startDate as string | undefined,
        endDate as string | undefined
      );

      res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('test-api-calls', 'GA4 organic revenue route error:', error);
      res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch organic revenue data',
          details: error instanceof Error ? error.message : 'Unknown error'
        }
      });
    }
    return;
  }
);





/**
 * Endpoint for getting marketing dashboard data
 */
router.post(
  '/marketing-dashboard',
  checkModulePermission('reports', 'access'),
  async (req: Request, res: Response) => {
    try {
      const { websiteId, startDate, endDate, comparison } = req.body;

      if (!websiteId || !startDate || !endDate) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'websiteId, startDate, and endDate are required'
          }
        });
      }

      const data = await ga4ApiService.getMarketingDashboardData(
        websiteId,
        startDate,
        endDate,
        comparison || 'year'
      );

      res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('test-api-calls', 'GA4 marketing dashboard route error:', error);
      res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch marketing dashboard data',
          details: error instanceof Error ? error.message : 'Unknown error'
        }
      });
    }
    return;
  }
);










/**
 * Endpoint for getting executive summary data
 */
router.post(
  '/executive-summary',
  checkModulePermission('reports', 'access'),
  async (req: Request, res: Response) => {
    try {
      const { websiteId, startDate, endDate, comparison } = req.body;

      if (!websiteId || !startDate || !endDate) {
        return res.status(400).json({
          success: false,
          error: {
            message: 'websiteId, startDate, and endDate are required'
          }
        });
      }

      const data = await ga4ApiService.getExecutiveSummaryData(
        websiteId,
        startDate,
        endDate,
        comparison || 'year'
      );

      res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('test-api-calls', 'GA4 executive summary route error:', error);
      res.status(500).json({
        success: false,
        error: {
          message: 'Failed to fetch executive summary data',
          details: error instanceof Error ? error.message : 'Unknown error'
        }
      });
    }
    return;
  }
);

export const ga4ApiRoutes = router;