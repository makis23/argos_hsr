// apps/server/src/modules/admin/modulePermissions/middleware.ts
import { Request, Response, NextFunction } from 'express';
import { permissionService } from './service';
import { moduleService } from '../../../services/moduleService';
import { log } from '../../../utils/log';

/**
 * Middleware to check if the user has permission to access a module
 * @param moduleSlug Module slug
 * @param permissionType 'access' or 'admin'
 */
export function checkModulePermission(
  moduleSlug: string,
  permissionType: 'access' | 'admin'
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.isAuthenticated() || !req.user) {
      return res.status(401).json({
        success: false,
        error: 'Session expired, please sign in again',
      });
    }

    try {
      // Resolve module ID from slug
      const module = await moduleService.getModuleBySlug(moduleSlug);
      
      if (!module) {
        log.error('modulePermissions', `Module with slug '${moduleSlug}' not found`);
        return res.status(404).json({
          success: false,
          error: 'Module not found',
        });
      }
      
      const moduleId = module.id;

      // Get user permissions for the module
      const userPermissions = await permissionService.getUserModulePermissions(
        req.user.id.toString()
      );
      
      const modulePermission = userPermissions.get(moduleId);

      if (!modulePermission) {
        return res.status(403).json({
          success: false,
          error: 'You do not have permission to access this module',
        });
      }

      if (permissionType === 'access' && !modulePermission.access) {
        return res.status(403).json({
          success: false,
          error: 'You do not have access permission for this module',
        });
      }

      if (permissionType === 'admin' && !modulePermission.admin) {
        return res.status(403).json({
          success: false,
          error: 'You do not have admin permission for this module',
        });
      }

      next();
    } catch (error) {
      log.error('modulePermissions', 'Permission check error:', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error during permission check',
      });
    }
    return;
  };
}