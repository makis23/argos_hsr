// apps/server/src/modules/dev-tools/ga4-api/controller.ts
import { Request, Response } from 'express';
import { ga4ApiService } from './service';
import { log } from '../../../../utils/log';

class Ga4ApiController {
  
  // Handles POST requests to run a GA4 report
  async postRunReport(req: Request, res: Response): Promise<void> {
    try {
      const { clientId, websiteId } = req.body;

      if (!clientId || !websiteId) {
        res.status(400).json({
          success: false,
          error: 'clientId and websiteId are required in the request body.'
        });
        return;
      }

      const result = await ga4ApiService.runReport(req.body);
      res.status(result.error?.status || 200).json(result);

    } catch (error) {
      log.error('test-api-calls', 'Error in postRunReport:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      });
    }
  }
}

export const ga4ApiController = new Ga4ApiController();
