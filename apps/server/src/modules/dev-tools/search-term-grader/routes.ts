// apps/server/src/modules/dev-tools/search-term-grader/routes.ts
import { Router } from 'express';
import {
  getCampaigns,
  aggregateAnalysis,
  paginateAnalysis,
  downloadAnalysis,
} from './controller';

const router = Router();

router.get('/campaigns', getCampaigns);
router.post('/aggregate', aggregateAnalysis);
router.post('/paginate', paginateAnalysis);
router.post('/download', downloadAnalysis);


export const searchTermGraderRoutes = router;