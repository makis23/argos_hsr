// apps/server/src/modules/admin/usage/routes.ts

import express, { Router } from 'express';
import { usageController } from './controller';
import { checkModulePermission } from '../modulePermissions/middleware';

const router: Router = express.Router();
const USAGE_MODULE_ID = 'admin';

// Ingest. Deliberately not behind the admin capability: everyone signed in
// produces usage. The handler takes the user id from the session, never from
// the payload, so a caller can only ever write their own rows.
router.post('/track', usageController.track);

// Everything below reads other people's activity, so it needs admin access to
// the module, the same gate the Session Monitor used.
const readable = checkModulePermission(USAGE_MODULE_ID, 'access');

router.get('/overview', readable, usageController.overview);
router.get('/people', readable, usageController.people);
router.get('/people/:userId', readable, usageController.personDetail);
router.get('/people/:userId/days/:date', readable, usageController.personDaySessions);
router.get('/features', readable, usageController.features);
router.get('/logins', readable, usageController.logins);

// Revoking is an administrative action, so it needs the stronger capability.
router.delete(
  '/logins/:sessionId',
  checkModulePermission(USAGE_MODULE_ID, 'admin'),
  usageController.revokeLogin,
);

export const usageRoutes: Router = router;
