// apps/server/src/modules/reports/controller.ts
import { Request, Response } from 'express';
import { googleAdsApiService } from './service';
import { log } from '../../utils/log';

class GoogleAdsApiController {
  
  async getMarketingDashboard(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, comparisonStartDate, comparisonEndDate } = req.body;

      if (!clientId || !websiteId || !startDate || !endDate) {
        res.status(400).json({
          success: false,
          error: {
            message: 'clientId, websiteId, startDate and endDate are required'
          }
        });
        return;
      }

      const result = await googleAdsApiService.getMarketingDashboardMetrics({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparisonStartDate,
        comparisonEndDate
      });

      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('reports', 'Error in Google Ads getMarketingDashboard:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }
}

export const googleAdsApiController = new GoogleAdsApiController();