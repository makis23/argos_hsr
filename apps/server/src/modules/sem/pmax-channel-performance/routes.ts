// apps/server/src/modules/sem/pmax-channel-performance/routes.ts
import { Router, Request, Response } from 'express';
import { body, query, validationResult } from 'express-validator';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { pmaxChannelPerformanceService } from './services/PmaxChannelPerformanceService';
import { log } from '../../../utils/log';

const SEM_MODULE_ID = 'sem';
const router = Router();

router.post(
  '/pmax-channel-performance',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  body('clientId').notEmpty().isString(),
  body('websiteId').notEmpty().isString(),
  body('startDate').notEmpty().isISO8601().withMessage('startDate must be YYYY-MM-DD'),
  body('endDate').notEmpty().isISO8601().withMessage('endDate must be YYYY-MM-DD'),
  body('comparison').notEmpty().isString(),
  body('showComparison').isBoolean(),
  body('campaignIds').isArray(),
  body('assetGroupIds').isArray(),
  body('networkTypes').isArray(),
  body('viewMode').optional().isIn(['asset_group', 'product_data', 'video']),
  body('productData').isIn(['all', 'product_data', 'no_product_data']),
  body('videoData').optional().isIn(['all', 'video', 'no_video']),
  body('conversionActions').isArray(),
  body('reportingLabels').optional().isArray(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }
    try {
      const data = await pmaxChannelPerformanceService.getReportData(req.body);
      res.json({ success: true, data });
    } catch (error: any) {
      log.error('PmaxChannel', 'Error fetching report data:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to fetch PMax channel data' });
    }
  }
);

router.post(
  '/pmax-channel-performance/conversion-actions',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  body('clientId').notEmpty().isString(),
  body('websiteId').notEmpty().isString(),
  body('startDate').notEmpty().isISO8601().withMessage('startDate must be YYYY-MM-DD'),
  body('endDate').notEmpty().isISO8601().withMessage('endDate must be YYYY-MM-DD'),
  body('campaignIds').isArray(),
  body('assetGroupIds').isArray(),
  body('networkTypes').isArray(),
  body('viewMode').optional().isIn(['asset_group', 'product_data', 'video']),
  body('productData').isIn(['all', 'product_data', 'no_product_data']),
  body('videoData').optional().isIn(['all', 'video', 'no_video']),
  body('conversionActions').isArray(),
  body('reportingLabels').optional().isArray(),
  body('rowCampaignId').optional().isString(),
  body('rowAssetGroupId').optional().isString(),
  body('rowNetworkType').optional().isString(),
  body('rowUsingProductData').optional().isBoolean(),
  body('rowUsingVideo').optional().isBoolean(),
  body('rowReportingLabel').optional().isString(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }
    try {
      const data = await pmaxChannelPerformanceService.getConversionActionBreakdown(req.body);
      res.json({ success: true, data });
    } catch (error: any) {
      log.error('PmaxChannel', 'Error fetching conversion-action breakdown:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to fetch conversion-action breakdown' });
    }
  }
);

router.get(
  '/pmax-channel-performance/filter-options',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  query('clientId').notEmpty().isString(),
  query('website').notEmpty().isString(),
  query('startDate').notEmpty().isISO8601(),
  query('endDate').notEmpty().isISO8601(),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }
    try {
      const data = await pmaxChannelPerformanceService.getFilterOptions(
        req.query.clientId as string,
        req.query.website as string,
        req.query.startDate as string,
        req.query.endDate as string
      );
      res.json({ success: true, data });
    } catch (error: any) {
      log.error('PmaxChannel', 'Error fetching filter options:', error);
      res.status(500).json({ success: false, error: error.message || 'Failed to fetch filter options' });
    }
  }
);

export const pmaxChannelPerformanceRoutes = router;
