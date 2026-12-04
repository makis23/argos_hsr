// apps/server/src/modules/clients/team-directory/routes.ts
import { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { teamDirectoryService, TeamDirectoryRequestError } from './service';
import { log } from '../../../utils/log';

const router = Router();

router.get('/team-directory', async (req: Request, res: Response) => {
  try {
    const data = await teamDirectoryService.getTeamDirectory();
    res.json({ success: true, data });
  } catch (error) {
    log.error('team-directory', 'Error fetching team directory:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch team directory' });
  }
});

router.get('/team-directory/assignable-users', async (req: Request, res: Response) => {
  try {
    const data = await teamDirectoryService.getAssignableUsers();
    res.json({ success: true, data });
  } catch (error) {
    log.error('team-directory', 'Error fetching assignable users:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch assignable users' });
  }
});

router.patch(
  '/team-directory/sites/:siteId/assignment',
  checkModulePermission('clients', 'admin'),
  async (req: Request, res: Response) => {
    const siteId = Number(req.params.siteId);
    if (!Number.isInteger(siteId) || siteId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid site id' });
    }

    const body = req.body ?? {};
    const { role, slackId } = body;
    if (typeof role !== 'string') {
      return res.status(400).json({ success: false, error: 'role is required' });
    }
    // Require slackId explicitly, so a malformed body can never read as "clear this role".
    if (!Object.prototype.hasOwnProperty.call(body, 'slackId')) {
      return res.status(400).json({ success: false, error: 'slackId is required (null to clear)' });
    }
    if (slackId !== null && typeof slackId !== 'string') {
      return res.status(400).json({ success: false, error: 'slackId must be a string or null' });
    }

    const { effectiveFrom } = body;
    if (effectiveFrom !== undefined && typeof effectiveFrom !== 'string') {
      return res.status(400).json({ success: false, error: 'effectiveFrom must be a YYYY-MM-DD string' });
    }

    try {
      const data = await teamDirectoryService.updateAssignment(
        siteId, role, slackId, effectiveFrom, Number(req.user?.id)
      );
      return res.json({ success: true, data });
    } catch (error) {
      if (error instanceof TeamDirectoryRequestError) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      log.error('team-directory', 'Error updating team assignment:', error);
      return res.status(500).json({ success: false, error: 'Failed to update team assignment' });
    }
  }
);

// Multi-holder plan: replace every holder of one role on a site, with optional percentages.
router.put(
  '/team-directory/sites/:siteId/roles/:role',
  checkModulePermission('clients', 'admin'),
  async (req: Request, res: Response) => {
    const siteId = Number(req.params.siteId);
    if (!Number.isInteger(siteId) || siteId <= 0) {
      return res.status(400).json({ success: false, error: 'Invalid site id' });
    }
    const { holders, effectiveFrom } = req.body ?? {};
    const valid = Array.isArray(holders) && holders.every((h: unknown) => {
      const holder = h as { slackId?: unknown; splitPct?: unknown } | null;
      return typeof holder?.slackId === 'string' && (holder.splitPct === undefined || typeof holder.splitPct === 'number');
    });
    if (!valid) {
      return res.status(400).json({ success: false, error: 'holders must be a list of { slackId, splitPct? }' });
    }
    if (effectiveFrom !== undefined && typeof effectiveFrom !== 'string') {
      return res.status(400).json({ success: false, error: 'effectiveFrom must be a YYYY-MM-DD string' });
    }
    try {
      const data = await teamDirectoryService.updateRoleHolders(
        siteId, String(req.params.role), holders, effectiveFrom, Number(req.user?.id)
      );
      return res.json({ success: true, data });
    } catch (error) {
      if (error instanceof TeamDirectoryRequestError) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      log.error('team-directory', 'Error updating role holders:', error);
      return res.status(500).json({ success: false, error: 'Failed to update role holders' });
    }
  }
);

export const teamDirectoryRoutes = router;
