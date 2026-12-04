// apps/server/src/modules/sem/summary/routes.ts
import express, { Router } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { semSummaryController } from './controller';

const router: Router = express.Router();
const SEM_MODULE_ID = 'sem';
// Apply authentication and module permission middleware to all routes

router.use(checkModulePermission(SEM_MODULE_ID, 'access'));

// Get summary data
router.post('/data', semSummaryController.getSummaryData);

// Get targets for a website
router.get('/targets/:websiteId', semSummaryController.getTargets);

// Get reporting targets for a website
router.get('/reporting-targets/:websiteId', semSummaryController.getReportingTargets);

export const semSummaryRoutes = router;