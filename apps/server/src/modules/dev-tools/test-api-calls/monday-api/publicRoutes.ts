// apps/server/src/modules/dev-tools/test-api-calls/monday-api/publicRoutes.ts
import { Router } from 'express';
import { mondayPublicController } from './publicController';

const router = Router();

router.get(
  '/monday-tasks',
  mondayPublicController.getFilteredTasks.bind(mondayPublicController)
);

export const mondayPublicRoutes = router;