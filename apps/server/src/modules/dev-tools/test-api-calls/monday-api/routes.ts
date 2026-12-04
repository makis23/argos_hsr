// apps/server/src/modules/dev-tools/monday-api/routes.ts
import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { mondayApiController } from './controller';

const router = Router();

router.get(
  '/boards',
  checkModulePermission('dev-tools', 'access'),
  mondayApiController.getBoards.bind(mondayApiController)
);

router.get(
  '/boards/:boardId/columns',
  checkModulePermission('dev-tools', 'access'),
  mondayApiController.getBoardColumns.bind(mondayApiController)
);

router.post(
  '/tasks',
  checkModulePermission('dev-tools', 'access'),
  mondayApiController.getTasks.bind(mondayApiController)
);

router.post(
  '/snapshot',
  checkModulePermission('dev-tools', 'access'),
  mondayApiController.saveSnapshot.bind(mondayApiController)
);

export const mondayApiRoutes = router;