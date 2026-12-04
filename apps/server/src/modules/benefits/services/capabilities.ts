// apps/server/src/modules/benefits/services/capabilities.ts
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { BenefitsCapabilities } from '@argos/types';
import { benefitsCapabilitiesFromPermissionMap, BENEFITS_GATING_MODULE_SLUG } from './permissionMap';
import { permissionService } from '../../admin/modulePermissions/service';
import { moduleService } from '../../../services/moduleService';
import { log } from '../../../utils/log';

// Re-exported so callers keep a single import for the module's public surface;
// the pure function lives in `permissionMap.ts`, which imports nothing that
// reaches `config/database`.
export { benefitsCapabilitiesFromPermissionMap, BENEFITS_GATING_MODULE_SLUG };

/** Capabilities for a user id, resolving the gating module by slug. */
export async function capabilitiesForUser(userId: string): Promise<BenefitsCapabilities> {
  const [moduleId, permissions] = await Promise.all([
    moduleService.getModuleIdBySlug(BENEFITS_GATING_MODULE_SLUG),
    permissionService.getUserModulePermissions(userId),
  ]);

  return benefitsCapabilitiesFromPermissionMap(permissions, moduleId);
}

/**
 * Attach capabilities to the request.
 *
 * Every route in this module reads `req.benefitsCapabilities` rather than
 * checking an admin flag itself, so introducing the real four-role model is a
 * change in `permissionMap.ts` alone.
 */
export const attachBenefitsCapabilities: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!req.isAuthenticated?.() || !req.user?.id) {
    return res.status(401).json({ success: false, error: 'Session expired, please sign in again' });
  }

  try {
    req.benefitsCapabilities = await capabilitiesForUser(String(req.user.id));
    return next();
  } catch (error) {
    log.error('benefits', 'failed to resolve capabilities:', error);
    return res.status(500).json({ success: false, error: 'Failed to resolve permissions' });
  }
};
