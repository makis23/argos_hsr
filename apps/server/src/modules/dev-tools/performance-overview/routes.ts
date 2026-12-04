// apps/server/src/modules/dev-tools/performance-overview/routes.ts
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { performanceOverviewService } from './service';
import { log } from '../../../utils/log';

const router = Router();

router.post(
  '/data',
  checkModulePermission('dev-tools', 'access'),
  body('clientId').isString().notEmpty().withMessage('Client ID is required'),
  body('websiteId').isString().notEmpty().withMessage('Website ID is required'),
  body('startDate').isString().notEmpty().withMessage('Start date is required'),
  body('endDate').isString().notEmpty().withMessage('End date is required'),
  body('comparison').isString().notEmpty().withMessage('Comparison is required'),
  async (req: Request, res: Response) => {
    log.info('Performance Overview', 'API endpoint hit');
    log.info('Performance Overview', 'Request body:', JSON.stringify(req.body, null, 2));
    
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.info('Performance Overview', 'Validation errors:', errors.array());
      return res.status(400).json({
        success: false,
        error: 'Invalid parameters',
        details: errors.array()
      });
    }

    try {
      const { clientId, websiteId, startDate, endDate, comparison } = req.body;
      
      log.info('Performance Overview', 'Parsed parameters:');
      log.info('performance-overview', '  - clientId:', clientId);
      log.info('performance-overview', '  - websiteId:', websiteId);
      log.info('performance-overview', '  - startDate:', startDate);
      log.info('performance-overview', '  - endDate:', endDate);
      log.info('performance-overview', '  - comparison:', comparison);

      log.info('Performance Overview', 'Calling service...');
      const data = await performanceOverviewService.getPerformanceOverviewData({
        clientId,
        websiteId,
        startDate,
        endDate,
        comparison
      });

      log.info('Performance Overview', 'Service returned data successfully');

      return res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('Performance Overview', 'Error fetching data:', error);
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
    }
  }
);

export const performanceOverviewRoutes = router;