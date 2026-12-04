// apps/server/src/modules/sem/gmc-differential/routes.ts
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { gmcDifferentialService } from './services/GMCDifferentialService';
import { CompareDataOption, BreakdownDimension } from '@argos/types';
import { log } from '../../../utils/log';

const router = Router();

router.post(
  '/data',
  checkModulePermission('sem', 'access'),
  body('clientId').isString().notEmpty().withMessage('Client ID is required'),
  body('websiteId').optional(),
  body('currentDate').isString().notEmpty().withMessage('Current date is required'),
  body('comparisonDate').isString().notEmpty().withMessage('Comparison date is required'),
  body('compareDataOption').isString().notEmpty().withMessage('Compare data option is required'),
  body('breakdownDimension').isString().notEmpty().withMessage('Breakdown dimension is required'),
  async (req: Request, res: Response) => {
    // Validate request
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: 'Invalid parameters',
        details: errors.array()
      });
    }

    try {
      const { 
        clientId, 
        websiteId, 
        currentDate, 
        comparisonDate, 
        compareDataOption, 
        breakdownDimension 
      } = req.body;

      // Fetch GMC differential data
      const data = await gmcDifferentialService.fetchGMCDifferentialData(
        clientId,
        websiteId,
        currentDate,
        comparisonDate,
        compareDataOption as CompareDataOption,
        breakdownDimension as BreakdownDimension
      );

      return res.json({
        success: true,
        data
      });
    } catch (error) {
      log.error('gmc-differential', 'Error fetching GMC differential data:', error);
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'An error occurred while fetching data'
      });
    }
  }
);

export const GMCDifferentialRoutes = router;