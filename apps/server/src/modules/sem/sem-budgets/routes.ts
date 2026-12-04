// apps/server/src/modules/sem/sem-budgets/routes.ts
import { Router } from 'express';
import { semBudgetsController } from './controller';

const router = Router();

router.post('/budgets/data', semBudgetsController.getBudgetData);

export const semBudgetsRoutes = router;
