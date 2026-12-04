// apps/server/src/modules/sem/label-cost-revenue/routes.ts
import express, { Router } from 'express';
import { getData } from './controller';

const router: Router = express.Router();

router.post('/data', getData);

export const labelCostRevenueRoutes = router;
