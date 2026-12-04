// apps/server/src/modules/sem/pivot-tables/routes/combined-routes.ts
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { CombinedAttributeId } from '@argos/types';
import { combinedProductCampaignService } from '../services/CombinedProductCampaignService';
// The composition root wires the real fetcher. The service takes it as a parameter so that
// unit testing it never transitively imports config/env, which exits the process on import.
import { fetchAccountRows } from '../services/productAttributeQuery';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { log } from '../../../../utils/log';

const SEM_MODULE_ID = 'sem';
const router = Router();

const VALID_ATTRIBUTES: CombinedAttributeId[] = [
  'custom_label_0',
  'custom_label_1',
  'custom_label_2',
  'custom_label_3',
  'custom_label_4',
  'product_type_l1',
  'product_brand',
];

router.post(
  '/combined-products-campaigns',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  body('clientId').notEmpty().isString(),
  body('websiteId').notEmpty().isString(),
  // matches() as well as isISO8601(): isISO8601 also accepts a full datetime such as
  // 2026-09-01T00:00:00Z, which GAQL rejects as a date literal. The query layer catches the
  // failure and returns an empty array, so a bad date would surface as an empty report rather
  // than an error. Pin the format here instead.
  body('startDate').notEmpty().isISO8601().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('startDate must be YYYY-MM-DD'),
  body('endDate').notEmpty().isISO8601().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('endDate must be YYYY-MM-DD'),
  body('attribute').isIn(VALID_ATTRIBUTES).withMessage('unsupported attribute'),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }

    try {
      const data = await combinedProductCampaignService.getReport(
        {
          clientId: req.body.clientId,
          websiteId: req.body.websiteId,
          startDate: req.body.startDate,
          endDate: req.body.endDate,
          attribute: req.body.attribute,
        },
        fetchAccountRows,
      );

      res.json({ success: true, data });
    } catch (error: any) {
      log.error('CombinedReport', 'failed to build report:', error);
      res.status(500).json({
        success: false,
        error: error?.message ?? 'Failed to build the combined products and campaigns report',
      });
    }
  },
);

export const combinedRoutes = router;
