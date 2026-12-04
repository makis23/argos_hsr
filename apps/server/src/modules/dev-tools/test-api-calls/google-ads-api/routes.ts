// apps/server/src/modules/dev-tools/google-ads-api/routes.ts
import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { googleAdsApiController } from './controller';

const router = Router();

router.post(
  '/execute-query',
  checkModulePermission('dev-tools', 'access'),
  googleAdsApiController.executeQuery.bind(googleAdsApiController)
);

export const googleAdsApiRoutes = router;