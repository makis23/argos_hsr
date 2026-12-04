// apps/server/src/modules/sem/same-day-spend/routes/sameDaySpendRoutes.ts
import { Router } from 'express';
import { getSameDaySpendData } from '../controllers/sameDaySpendController';

const router = Router();

router.post('/data', getSameDaySpendData);

export default router;