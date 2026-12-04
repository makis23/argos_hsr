// apps/server/src/modules/dev-tools/hubspot-api/routes.ts

import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { hubspotApiController } from './controller';

const router = Router();

router.post(
  '/analytics',
  checkModulePermission('reports', 'access'),
  hubspotApiController.getAnalytics.bind(hubspotApiController)
);

export const hubspotApiRoutes = router;