// apps/server/src/modules/sem/conflicting-negative-keywords/routes.ts
import { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { getConflictingNegativeKeywords } from './service';

const router: Router = Router();

router.use(checkModulePermission('sem', 'access'));

router.get('/conflicting-negatives', async (req: Request, res: Response) => {
  const { websiteId } = req.query;

  if (!websiteId || typeof websiteId !== 'string') {
    return res.status(400).json({ success: false, error: 'websiteId is required' });
  }

  try {
    const data = await getConflictingNegativeKeywords(websiteId);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred',
    });
  }
});

export const conflictingNegativesRoutes = router;
