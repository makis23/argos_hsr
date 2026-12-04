// apps/server/src/modules/issue-center/routes.ts
//
// Mounted at /api/issue-center (gated on the issue-center module).
import { Router } from 'express';
import {
  checkDetail,
  dashboard,
  issue,
  issues,
  moduleChecks,
  websiteCounts,
} from './controller';

const router = Router();

router.get('/dashboard', dashboard);
router.get('/website-counts', websiteCounts);
router.get('/issues', issues);
router.get('/issues/:fingerprint', issue);
router.get('/modules/:module/checks', moduleChecks);
router.get('/checks/:id', checkDetail);

export { router as issueCenterRoutes };
