// apps/server/src/modules/dev-tools/test-api-calls/gmc-api/routes.ts
import { Router } from 'express';
import { gmcApiController } from './controller';

const router = Router();

router.get('/shipping-settings', (req, res) => gmcApiController.getShippingSettings(req, res));

export const gmcApiRoutes = router;
