// apps/server/src/modules/seo/routes.ts
import { Router } from 'express';
import { checkModulePermission } from '../admin/modulePermissions/middleware';
import { ForecastDataRoutes } from './exec-summary/routes';


const router = Router();

// Register the routes without module check here since it's applied in index.ts
router.use(ForecastDataRoutes);



export const seoRoutes = router;