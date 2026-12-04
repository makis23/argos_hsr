// apps/server/src/modules/reports/routes.ts
import { Router, Request, Response } from 'express';

import { googleAdsApiController } from './controller';
import { checkModulePermission } from '../admin/modulePermissions/middleware';
import { reportsCacheService } from './cache/reportsCacheService';
import { reportsCacheRoutes } from './cache/cacheRoutes';
import { storeCacheRoutes } from './cache/storeCacheRoutes';
import { log } from '../../utils/log';

const router = Router();

router.post(
  '/marketing-dashboard',
  checkModulePermission('reports', 'access'),
  googleAdsApiController.getMarketingDashboard.bind(googleAdsApiController)
);

// Mount cache routes
router.use('/cache', reportsCacheRoutes);
router.use('/cache', storeCacheRoutes);

// Helper to calculate comparison dates
const calculateComparisonDates = (startDate: string, endDate: string, comparison: string) => {
  const parseDate = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
  };

  const formatDate = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const diffTime = Math.abs(end.getTime() - start.getTime());

  let comparisonStart: Date;
  let comparisonEnd: Date;

  switch (comparison) {
    case 'year':
      comparisonStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
      comparisonEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
      break;
    case 'month':
      comparisonStart = new Date(start.getFullYear(), start.getMonth() - 1, start.getDate());
      comparisonEnd = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate());
      break;
    case 'week':
      comparisonStart = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000);
      comparisonEnd = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    case 'prev_period':
      comparisonEnd = new Date(start.getTime() - 24 * 60 * 60 * 1000);
      comparisonStart = new Date(comparisonEnd.getTime() - diffTime);
      break;
    default:
      comparisonStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
      comparisonEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
  }

  return {
    comparisonStartDate: formatDate(comparisonStart),
    comparisonEndDate: formatDate(comparisonEnd)
  };
};

router.post(
  '/executive-summary',
  checkModulePermission('reports', 'access'),
  async (req: Request, res: Response) => {
    const { websiteId, startDate, endDate, comparison } = req.body;

    if (!websiteId || !startDate || !endDate) {
      res.status(400).json({ 
        success: false, 
        error: { message: 'websiteId, startDate, and endDate are required' } 
      });
      return;
    }

    try {
      const { comparisonStartDate, comparisonEndDate } = calculateComparisonDates(
        startDate,
        endDate,
        comparison || 'year'
      );

      // Fetch from cache only
      const data = await reportsCacheService.getExecutiveSummaryFromCache(
        websiteId,
        startDate,
        endDate,
        comparisonStartDate,
        comparisonEndDate
      );

      res.json({
        success: true,
        data
      });
    } catch (err: any) {
      log.error('Reports', 'Executive summary error:', err);
      res.status(500).json({
        success: false,
        error: { message: err.message || 'Unexpected error' }
      });
    }
  }
);

export const reportsApiRoutes = router;