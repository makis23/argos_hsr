// apps/server/src/modules/dev-tools/majestic-api/routes.ts
import express from 'express';
import { majesticApiController } from './controller';

const router = express.Router();

// Route to get backlink data
router.get('/backlinks', majesticApiController.getBacklinks);

export const majesticApiRoutes = router;
