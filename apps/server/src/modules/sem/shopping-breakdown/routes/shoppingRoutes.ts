// apps/server/src/modules/sem/shopping-breakdown/routes/shoppingRoutes.ts

import express, { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';

import { validationResult, query, body } from 'express-validator';
import { GoogleAdsShoppingService } from '../services/categorySelector';
import { log } from '../../../../utils/log';

const SEM_MODULE_ID = 'sem';

const router = Router();

router.post(
  '/google-shopping-breakdown',
  checkModulePermission(SEM_MODULE_ID, 'access'),
  // Validate query parameters
  query('website').notEmpty().withMessage('website is required').isString(),
  query('startDate')
    .notEmpty()
    .withMessage('startDate is required')
    .isISO8601()
    .withMessage('startDate must be in a valid YYYY-MM-DD format'),
  query('endDate')
    .notEmpty()
    .withMessage('endDate is required')
    .isISO8601()
    .withMessage('endDate must be in a valid YYYY-MM-DD format'),
  query('comparison').notEmpty().withMessage('comparison is required').isString(),
  body('clientId').optional().isString().withMessage('clientId must be a string if provided'),

  async (req: Request, res: Response): Promise<void> => {
    // Check validation results
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({
        success: false,
        error: 'Validation error',
        details: errors.array(),
      });
      return;
    }

    try {
      const website = req.query.website as string;
      const startDate = new Date(req.query.startDate as string);
      const endDate = new Date(req.query.endDate as string);
      const selectedCategory = req.query.category as string;
      const comparison = req.query.comparison as string;

      // Destructure with type safety
      const {
        clientId,
      }: {
        clientId?: string;
      } = req.body;


      const googleAdsShoppingService = new GoogleAdsShoppingService();
      const shoppingData = await googleAdsShoppingService.getShoppingBreakdownData(
        website,
        { from: startDate, to: endDate },
        comparison,
        clientId,
        selectedCategory,
      );

      res.json({
        success: true,
        data: shoppingData,
      });
    } catch (error: any) {
      log.error('shopping-breakdown', 'Error fetching pivot table data:', error);

      // Improved error response with more details
      let errorMessage = 'Failed to fetch pivot data';
      let errorDetails = undefined;

      if (error.message) {
        errorMessage = error.message;
      }

      if (error.stack) {
        // In development, include stack trace
        if (process.env.NODE_ENV === 'development') {
          errorDetails = error.stack;
        }
      }

      if (error.message && error.message.includes('permission')) {
        res.status(403).json({
          success: false,
          error: errorMessage,
          details: errorDetails,
        });
      } else {
        res.status(500).json({
          success: false,
          error: errorMessage,
          details: errorDetails,
          code: error.code,
        });
      }
    }
  },
);

export const shoppingRoutes = router;
