// apps/server/src/modules/shared/routes.ts
import { Router } from 'express';

import { filtersRoutes } from './filters/routes';
import { dataRoutes } from './data/routes';

const router = Router();

// Register filters routes with /filters prefix
router.use('/filters', filtersRoutes);


router.use(dataRoutes);

export const sharedRoutes = router;