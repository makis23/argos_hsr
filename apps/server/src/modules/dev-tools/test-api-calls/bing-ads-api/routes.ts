// apps/server/src/modules/dev-tools/test-api-calls/bing-ads-api/routes.ts

import { Router, Request, Response } from 'express';

import { BingAdsTestApiService } from './service';
import { log } from '../../../../utils/log';

const router = Router();
const bingAdsTestApiService = new BingAdsTestApiService();

router.post(
  '/execute-query',

  async (req: Request, res: Response) => {
    try {
      const { clientId, websiteId, startDate, endDate, metrics, dimensions } = req.body;

      if (!clientId || !websiteId) {
        return res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required'
        });
      }

      if (!startDate || !endDate) {
        return res.status(400).json({
          success: false,
          error: 'startDate and endDate are required'
        });
      }

      if (!metrics || !Array.isArray(metrics) || metrics.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'At least one metric is required'
        });
      }

      if (!dimensions || !Array.isArray(dimensions) || dimensions.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'At least one dimension is required'
        });
      }

      log.info('BingAdsTestApi', `Executing query for clientId: ${clientId}, websiteId: ${websiteId}`);
      
      const result = await bingAdsTestApiService.executeQuery(
        clientId,
        websiteId,
        startDate,
        endDate,
        metrics,
        dimensions
      );

      res.json(result);
    } catch (error) {
      log.error('BingAdsTestApi', 'Route error:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      });
    }
    return;
  }
);

export const bingAdsTestApiRoutes = router;