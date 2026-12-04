// apps/server/src/modules/dev-tools/majestic-api/controller.ts
import { Request, Response } from 'express';
import { majesticApiService } from './service';
import { log } from '../../../../utils/log';

class MajesticApiController {
  async getBacklinks(req: Request, res: Response): Promise<void> {
    try {
      const { domain, count } = req.query as {
        domain: string;
        count?: string;
      };

      if (!domain) {
        res.status(400).json({
          success: false,
          error: 'A domain is required as a query parameter.',
        });
        return;
      }

      const result = await majesticApiService.getBacklinkData({
        domain,
        count: count ? parseInt(count, 10) : undefined,
      });

      res.status(result.success ? 200 : 400).json(result);
    } catch (error) {
      log.error('test-api-calls', 'Error in Majestic getBacklinks:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error',
      });
    }
  }
}

export const majesticApiController = new MajesticApiController();
