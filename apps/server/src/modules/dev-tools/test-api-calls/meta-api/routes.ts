// apps/server/src/modules/dev-tools/meta/routes.ts
import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { metaApiController } from './controller';

const router = Router();

router.post(
  '/analytics',
  checkModulePermission('reports', 'access'),
  metaApiController.getAnalytics.bind(metaApiController)
);


router.post(
  '/store-analytics',
  checkModulePermission('reports', 'access'),
  metaApiController.getStoreAnalytics.bind(metaApiController)
);




export const metaApiRoutes = router;