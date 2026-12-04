// apps/server/src/modules/dev-tools/google-ads-change-history/routes.ts

import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { googleAdsChangeHistoryController } from './controller';

const router = Router();

// Original endpoint - fetch from API (does not save to DB)
router.post(
  '/change-history',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.fetchChangeHistory.bind(googleAdsChangeHistoryController)
);

// Sync from API to database
router.post(
  '/sync',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.syncToDatabase.bind(googleAdsChangeHistoryController)
);

// Smart sync - only fetches data we don't already have
router.post(
  '/smart-sync',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.smartSync.bind(googleAdsChangeHistoryController)
);

// Fetch from database (stored records)
router.post(
  '/fetch-stored',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.fetchFromDatabase.bind(googleAdsChangeHistoryController)
);

// Get database stats
router.get(
  '/stats',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.getDatabaseStats.bind(googleAdsChangeHistoryController)
);

// Get sync history
router.get(
  '/sync-history',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.getSyncHistory.bind(googleAdsChangeHistoryController)
);

// Get date coverage
router.get(
  '/coverage',
  checkModulePermission('dev-tools', 'access'),
  googleAdsChangeHistoryController.getDateCoverage.bind(googleAdsChangeHistoryController)
);

export const googleAdsChangeHistoryRoutes = router;