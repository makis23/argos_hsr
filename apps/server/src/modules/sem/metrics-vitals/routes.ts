// apps/server/src/modules/sem/metrics-vitals/routes.ts
import express, { Router } from 'express';


import { metricsRoutes } from './routes/metrics-vitals-routes';
import { availableLabelsRoute } from './routes/available-labels-route';


const router: Router = express.Router();

router.use(metricsRoutes)
router.use(availableLabelsRoute)

export const metricsAndVitalsRoutes = router;