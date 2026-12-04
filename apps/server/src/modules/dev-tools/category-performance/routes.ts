// apps/server/src/modules/dev-tools/category-performance/routes.ts
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { categoryPerformanceService } from './service';
import { log } from '../../../utils/log';

const router = Router();

router.post(
  '/data',
  checkModulePermission('dev-tools', 'access'),
  body('clientId').isString().notEmpty().withMessage('Client ID is required'),
  body('websiteId').optional(),
  body('startDate').isString().notEmpty().withMessage('Start date is required'),
  body('endDate').isString().notEmpty().withMessage('End date is required'),
  async (req: Request, res: Response) => {
    log.info('Category Performance', 'API endpoint hit');
    log.info('Category Performance', 'Request body:', JSON.stringify(req.body, null, 2));
    
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      log.info('Category Performance', 'Validation errors:', errors.array());
      return res.status(400).json({
        success: false,
        error: 'Invalid parameters',
        details: errors.array()
      });
    }

    try {
      const { clientId, websiteId, startDate, endDate } = req.body;
      
      log.info('Category Performance', 'Parsed parameters:');
      log.info('category-performance', '  - clientId:', clientId);
      log.info('category-performance', '  - websiteId:', websiteId);
      log.info('category-performance', '  - startDate:', startDate);
      log.info('category-performance', '  - endDate:', endDate);

      log.info('Category Performance', 'Calling service...');
      const data = await categoryPerformanceService.getCategoryPerformanceData(
        clientId,
        websiteId,
        startDate,
        endDate
      );

      log.info('Category Performance', 'Service returned:', data?.length || 0, 'items');
      log.info('Category Performance', 'First item:', data?.[0] ? JSON.stringify(data[0], null, 2) : 'No data');

      return res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('Category Performance', 'Error fetching category performance data:', error);
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
    }
  }
);

export const categoryPerformanceRoutes = router;