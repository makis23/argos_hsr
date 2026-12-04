// apps/server/src/modules/dev-tools/test-api-calls/routes.ts
import express from 'express';
import { awrApiController } from './controller';

const router = express.Router();

// Read-only AWR API endpoints based on Advanced Web Ranking API v2
router.get('/projects', awrApiController.getProjects);
router.get('/keywords', awrApiController.getKeywords);
router.get('/rankings', awrApiController.getRankings);
router.get('/competitors', awrApiController.getCompetitors);
router.get('/domains', awrApiController.getDomains);
router.get('/reports', awrApiController.getReports);
router.get('/visibility', awrApiController.getVisibility);
router.get('/keyword-difficulty', awrApiController.getKeywordDifficulty);

export const awrApiRoutes = router;