// apps/server/src/modules/dev-tools/lighthouse-api/routes.ts
import express from 'express';
import { lighthouseApiController } from './controller';

const router = express.Router();

router.get('/run-report', lighthouseApiController.runReport);

export const lighthouseApiRoutes = router;
