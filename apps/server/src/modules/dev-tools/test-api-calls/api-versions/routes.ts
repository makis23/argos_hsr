// apps/server/src/modules/dev-tools/test-api-calls/api-versions/routes.ts
import { Router } from 'express';
import { apiVersionsController } from './controller';

const router = Router();

router.get('/', (req, res) => apiVersionsController.getVersions(req, res));

export const apiVersionsRoutes = router;
