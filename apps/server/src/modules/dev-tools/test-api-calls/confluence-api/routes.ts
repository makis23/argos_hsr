// apps/server/src/modules/dev-tools/confluence-api/routes.ts
import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { confluenceApiController } from './controller';

const router = Router();

router.get(
  '/users',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.getUsers.bind(confluenceApiController)
);

router.post(
  '/refresh',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.refreshPages.bind(confluenceApiController)
);

router.post(
  '/report',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.getUserReport.bind(confluenceApiController)
);

router.post(
  '/export',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.getExportData.bind(confluenceApiController)
);

router.post(
  '/upload-to-gcs',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.uploadToGcs.bind(confluenceApiController)
);

router.post(
  '/check-upload-status',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.checkUploadStatus.bind(confluenceApiController)
);

router.post(
  '/download-from-gcs',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.downloadFromGcs.bind(confluenceApiController)
);

router.post(
  '/process-labels',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.processLabels.bind(confluenceApiController)
);

router.post(
  '/page-export',
  checkModulePermission('dev-tools', 'access'),
  confluenceApiController.getSinglePageExport.bind(confluenceApiController)
);

export const confluenceApiRoutes = router;