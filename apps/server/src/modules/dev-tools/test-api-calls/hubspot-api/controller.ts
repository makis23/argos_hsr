// apps/server/src/modules/dev-tools/hubspot-api/controller.ts

import { Request, Response } from 'express';
import { hubspotApiService } from './service';
import { log } from '../../../../utils/log';

class HubspotApiController {
  
  async getAnalytics(req: Request, res: Response): Promise<void> {
    try {
      const { startDate, endDate, comparisonStartDate, comparisonEndDate } = req.body;

      if (!startDate || !endDate) {
        res.status(400).json({
          success: false,
          error: {
            message: 'startDate and endDate are required'
          }
        });
        return;
      }

      const result = await hubspotApiService.getAnalytics({
        startDate,
        endDate,
        comparisonStartDate,
        comparisonEndDate
      });

      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in getAnalytics:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }
}

export const hubspotApiController = new HubspotApiController();