// apps/server/src/modules/clients/portfolio-performance-over-time/routes.ts
import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { portfolioOverTimeService } from './service';
import { parseFilters } from './parseFilters';
import { log } from '../../../utils/log';

const router: Router = express.Router();

router.post(
  '/portfolio-performance-over-time',
  checkModulePermission('clients', 'access'),
  async (req: Request, res: Response) => {
    let filters;

    try {
      filters = parseFilters(req.body?.filters);
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error instanceof Error ? error.message : 'Invalid filters',
      });
    }

    try {
      const startedAt = Date.now();
      const data = await portfolioOverTimeService.getOverTimeData(filters);
      log.info('portfolio-over-time', `request completed in ${Math.round((Date.now() - startedAt) / 1000)}s`);

      return res.json({ success: true, data });
    } catch (error) {
      log.error('portfolio-over-time', 'request failed:', error);
      return res.status(500).json({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Failed to fetch portfolio performance over time data',
      });
    }
  }
);

export const portfolioOverTimeRoutes = router;
