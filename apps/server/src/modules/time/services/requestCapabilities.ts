// apps/server/src/modules/time/services/requestCapabilities.ts
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { TimeCapabilities } from '@argos/types';
import { capabilitiesFromPermissionMap, TIME_MODULE_SLUG } from './permissionMap';
import { permissionService } from '../../admin/modulePermissions/service';
import { moduleService } from '../../../services/moduleService';
import { log } from '../../../utils/log';

// Re-exported so callers of this module keep a single import for the
// module's public surface; the pure function itself lives in
// `permissionMap.ts`, which imports nothing that reaches `config/database`.
export { capabilitiesFromPermissionMap, TIME_MODULE_SLUG };

/** Capabilities for a user id, resolving the module by slug. */
export async function capabilitiesForUser(userId: string): Promise<TimeCapabilities> {
  const [moduleId, permissions] = await Promise.all([
    moduleService.getModuleIdBySlug(TIME_MODULE_SLUG),
    permissionService.getUserModulePermissions(userId),
  ]);

  return capabilitiesFromPermissionMap(permissions, moduleId);
}

/**
 * Attach capabilities to the request.
 *
 * Every route in this module reads `req.timeCapabilities` rather than checking
 * the admin flag itself, so a future third permission tier is a change in
 * `capabilities.ts` alone.
 */
export const attachTimeCapabilities: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!req.isAuthenticated?.() || !req.user?.id) {
    return res.status(401).json({ success: false, error: 'Session expired, please sign in again' });
  }

  try {
    req.timeCapabilities = await capabilitiesForUser(String(req.user.id));
    return next();
  } catch (error) {
    log.error('time', 'failed to resolve capabilities:', error);
    return res.status(500).json({ success: false, error: 'Failed to resolve permissions' });
  }
};
