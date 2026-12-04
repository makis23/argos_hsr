// apps/server/src/modules/dev-tools/slack-treasure-hunt/routes.ts

import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { slackTreasureHuntController } from './controller';

const router = Router();

router.post(
  '/treasure-hunt',
  checkModulePermission('dev-tools', 'access'),
  slackTreasureHuntController.fetchMessages.bind(slackTreasureHuntController)
);

export const slackTreasureHuntRoutes = router;