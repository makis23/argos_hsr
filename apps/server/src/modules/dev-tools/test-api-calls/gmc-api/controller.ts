// apps/server/src/modules/dev-tools/test-api-calls/gmc-api/controller.ts
import { Request, Response } from 'express';
import { gmcApiService } from './service';
import { log } from '../../../../utils/log';

class GmcApiController {
  async getShippingSettings(req: Request, res: Response): Promise<void> {
    const { websiteId } = req.query as { websiteId?: string };

    if (!websiteId) {
      res.status(400).json({ success: false, error: { message: 'websiteId is required' } });
      return;
    }

    try {
      const result = await gmcApiService.getShippingSettings(websiteId);

      if (!result.success) {
        const status = result.error?.status || 500;
        res.status(status).json(result);
        return;
      }

      res.json(result);
    } catch (error) {
      log.error('GmcApiController', 'Unhandled error:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }
}

export const gmcApiController = new GmcApiController();
