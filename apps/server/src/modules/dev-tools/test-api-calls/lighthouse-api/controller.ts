// apps/server/src/modules/dev-tools/lighthouse-api/controller.ts
import { Request, Response } from 'express';
import { lighthouseApiService } from './service';
import { log } from '../../../../utils/log';

class LighthouseApiController {
  async runReport(req: Request, res: Response): Promise<void> {
    try {
      const { websiteId, url, category, strategy } = req.query as {
        websiteId: string;
        url: string;
        category?: any;
        strategy?: any;
      };

      if (!websiteId || !url) {
        res.status(400).json({
          success: false,
          error: 'websiteId and url are required query parameters.',
        });
        return;
      }

      const result = await lighthouseApiService.runLighthouseReport({
        websiteId,
        url,
        category,
        strategy,
      });

      res.json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in lighthouse runReport:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }
}

export const lighthouseApiController = new LighthouseApiController();
