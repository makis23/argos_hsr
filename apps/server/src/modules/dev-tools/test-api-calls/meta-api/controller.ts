// apps/server/src/modules/dev-tools/meta/controller.ts
import { Request, Response } from 'express';
import { metaApiService } from './service';
import { log } from '../../../../utils/log';

class MetaApiController {
  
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

      const result = await metaApiService.getAnalytics({
        startDate,
        endDate,
        comparisonStartDate,
        comparisonEndDate
      });

      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in Meta getAnalytics:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }



  
  async getStoreAnalytics(req: Request, res: Response): Promise<void> {
    try {
      const { startDate, endDate, comparisonStartDate, comparisonEndDate, storeFilter } = req.body;

      if (!startDate || !endDate || !storeFilter) {
        res.status(400).json({
          success: false,
          error: {
            message: 'startDate, endDate, and storeFilter are required'
          }
        });
        return;
      }

      const result = await metaApiService.getStoreAnalytics({
        startDate,
        endDate,
        comparisonStartDate,
        comparisonEndDate,
        storeFilter
      });

      res.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in Meta getStoreAnalytics:', error);
      res.status(500).json({
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Internal server error'
        }
      });
    }
  }











}

export const metaApiController = new MetaApiController();