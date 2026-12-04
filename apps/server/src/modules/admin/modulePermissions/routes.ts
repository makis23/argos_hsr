// apps/server/src/modules/admin/modulePermissions/routes.ts
import express, { Router, Request, Response, NextFunction } from 'express';
import { permissionService } from './service';
import { checkModulePermission } from './middleware';
import { log } from '../../../utils/log';

const router: Router = express.Router();

/**
 * This router is mounted WITHOUT a module-permission guard, because
 * /my-permissions and /modules must stay reachable by every signed-in user —
 * the client calls them to discover what it is allowed to render.
 *
 * That means each route is responsible for its own guard. Anything that reads
 * other people's data or writes permissions requires admin rights on the admin
 * module.
 */

/** Reject anyone who is not signed in. */
function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated?.() || !req.user?.id) {
    return res.status(401).json({ success: false, error: 'Not authenticated' });
  }
  return next();
}

/** Callers may only ever read their own permissions here. */
router.get('/my-permissions', requireAuth, async (req, res) => {
  try {
    const permissions = await permissionService.getUserModulePermissions(req.user!.id);
    const permissionsObject = Object.fromEntries(permissions);

    return res.json({ success: true, data: permissionsObject });
  } catch (error) {
    log.error('modulePermissions', 'Error fetching permissions:', error);

    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

/** The module list drives navigation for every user, so access-level only. */
router.get('/modules', requireAuth, async (req, res) => {
  try {
    const modules = await permissionService.getModules();

    return res.json({ success: true, data: modules });
  } catch (error) {
    log.error('modulePermissions', 'Error fetching modules:', error);

    return res.status(500).json({ success: false, error: 'Failed to fetch modules' });
  }
});

/** Every user's permissions across every module — administrators only. */
router.get(
  '/users',
  requireAuth,
  checkModulePermission('admin', 'admin'),
  async (req, res) => {
    try {
      const users = await permissionService.getUsers();

      return res.json({ success: true, data: users });
    } catch (error) {
      log.error('modulePermissions', 'Error in /users route:', error);

      return res.status(500).json({ success: false, error: 'Failed to fetch user permissions' });
    }
  },
);

/**
 * Grants and revokes permissions for arbitrary users. Administrators only.
 *
 * Without the guard below this endpoint is a privilege-escalation path: the
 * body is an arbitrary list of (userId, moduleId, access, admin) rows that are
 * upserted directly, so any caller could grant themselves admin everywhere.
 */
router.post(
  '/update',
  requireAuth,
  checkModulePermission('admin', 'admin'),
  async (req, res) => {
    const { permissions } = req.body ?? {};

    if (!Array.isArray(permissions) || permissions.length === 0) {
      return res
        .status(400)
        .json({ success: false, error: 'permissions must be a non-empty array' });
    }

    try {
      await permissionService.updatePermissions(permissions, Number(req.user!.id));

      log.info('Permissions', `user ${req.user!.id} updated ${permissions.length} permission row(s)`);

      return res.json({ success: true });
    } catch (error) {
      log.error('modulePermissions', 'Error updating permissions:', error);

      return res.status(500).json({ success: false, error: 'Failed to update permissions' });
    }
  },
);

export const permissionRoutes: Router = router;
