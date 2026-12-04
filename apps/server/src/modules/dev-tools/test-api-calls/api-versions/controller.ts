// apps/server/src/modules/dev-tools/test-api-calls/api-versions/controller.ts
import { Request, Response } from 'express';
import { apiVersionsService } from './service';
import { log } from '../../../../utils/log';

class ApiVersionsController {
  async getVersions(req: Request, res: Response): Promise<void> {
    try {
      const versions = apiVersionsService.getVersions();
      res.json(versions);
    } catch (error) {
      log.error('ApiVersionsController', 'Unhandled error:', error);
      res.status(500).json({ success: false, error: { message: 'Internal server error' } });
    }
  }
}

export const apiVersionsController = new ApiVersionsController();
