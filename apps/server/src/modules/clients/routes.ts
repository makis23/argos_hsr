import { Router } from 'express';
import { checkModulePermission } from '../admin/modulePermissions/middleware';
import { portfolioRoutes } from './portfolio-performance/routes';
import { portfolioOverTimeRoutes } from './portfolio-performance-over-time/routes';
import { teamDirectoryRoutes } from './team-directory/routes';
import { clientForecastsRoutes } from './client-forecasts/routes';

const router = Router();

// Apply module access check middleware
router.use(checkModulePermission('clients', 'access'));

router.use(portfolioRoutes);
router.use(portfolioOverTimeRoutes);
router.use(teamDirectoryRoutes);
router.use(clientForecastsRoutes);
export const clientsRoutes = router;