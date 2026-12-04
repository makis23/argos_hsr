// apps/server/src/modules/dev-tools/google-ads-api/controller.ts
import { Request, Response } from 'express';
import { googleAdsDevToolsService } from './service';
import { log } from '../../../../utils/log';

class GoogleAdsApiController {
  
  async executeQuery(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId, startDate, endDate, queryType, geoType, metrics, dimensions, runAll } = req.body;

      if (!queryType) {
        res.status(400).json({
          success: false,
          error: {
            message: 'Missing required parameters: queryType'
          }
        });
        return;
      }

      if (!runAll && (!clientId || !websiteId)) {
        res.status(400).json({
          success: false,
          error: {
            message: 'Missing required parameters: clientId, websiteId (or set runAll: true)'
          }
        });
        return;
      }

      const result = await googleAdsDevToolsService.executeQuery({
        clientId: clientId || '',
        websiteId: websiteId || '',
        startDate: startDate || '',
        endDate: endDate || '',
        queryType,
        geoType,
        metrics,
        dimensions,
        runAll: !!runAll
      });

      res.status(result.success ? 200 : (result.error?.status || 500)).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in executeQuery:', error);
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