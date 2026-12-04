// apps/server/src/modules/sem/weekly-recap/routes.ts
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { RECAP_CHART_WEEKS } from '@argos/types';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { buildRecap } from './services/RecapService';
import { backfillWeeks } from './services/SnapshotService';
import { validateComposition } from './services/validateComposition';
import { log } from '../../../utils/log';

const SEM_MODULE_ID = 'sem';
const router = Router();

// A snapshot row is keyed to the Sunday that starts its Sun-Sat week. Accepting
// any other day would derive a whole window of wrongly-keyed weeks and write
// rows that never collide with the real ones. Use UTC accessors — local-time
// date methods would misjudge the day-of-week in some timezones.
function assertIsSunday(value: string): true {
  const [y, m, d] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  if (parsed.getUTCDay() !== 0) {
    throw new Error('weekStart must be a Sunday (weeks run Sunday to Saturday)');
  }
  return true;
}

// A future-dated Sunday passes the Sunday check but requests weeks that cannot have
// data, so it would only ever produce empty or partial history. Compare in UTC, the
// same basis as assertIsSunday, rather than mixing local-time accessors in.
function assertNotFuture(value: string): true {
  const [y, m, d] = value.split('-').map(Number);
  const requested = Date.UTC(y!, m! - 1, d!);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (requested > today) {
    throw new Error('weekStart cannot be in the future');
  }
  return true;
}

/**
 * Build the weekly recap. This POST intentionally mutates — it upserts any immature
 * snapshot weeks before assembling the payload — so a single request is all any
 * caller needs, whether that is the page today or a scheduled emailer later.
 * Access permission is already enforced on the parent /sem mount.
 */
router.post(
  '/',
  body('websiteId').notEmpty().isString().isNumeric(),
  body('clientId').optional().isString(),
  body('weekStart')
    .notEmpty()
    .isISO8601()
    .withMessage('weekStart must be a YYYY-MM-DD date')
    .bail()
    .custom(assertIsSunday)
    .bail()
    .custom(assertNotFuture),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }

    const { websiteId, clientId, weekStart } = req.body as {
      websiteId: string; clientId?: string; weekStart: string;
    };

    // Composition errors are the caller's fault and must read as 400, not 500 — validated
    // in its own try so a build failure below cannot be mistaken for a bad request.
    let composition;
    try {
      composition = validateComposition(req.body.composition);
    } catch (error: any) {
      res.status(400).json({ success: false, error: error?.message || 'Invalid composition' });
      return;
    }

    try {
      const data = await buildRecap(websiteId, clientId, weekStart, composition);
      res.json({ success: true, data });
    } catch (error: any) {
      log.error('WeeklyRecap', 'Error building recap:', error);
      res.status(500).json({ success: false, error: error?.message || 'Failed to build weekly recap' });
    }
  }
);

/**
 * Seed snapshot history from the Ads API. Admin-gated because it is a heavy
 * multi-minute pull that writes history.
 */
router.post(
  '/backfill',
  checkModulePermission(SEM_MODULE_ID, 'admin'),
  body('websiteId').notEmpty().isString().isNumeric(),
  body('clientId').optional().isString(),
  body('weekStart')
    .notEmpty()
    .isISO8601()
    .withMessage('weekStart must be a YYYY-MM-DD date')
    .bail()
    .custom(assertIsSunday)
    .bail()
    .custom(assertNotFuture),
  body('chartWeeks').optional().isInt({ min: 1, max: 104 }),
  async (req: Request, res: Response): Promise<void> => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, error: 'Validation error', details: errors.array() });
      return;
    }
    try {
      const { websiteId, clientId, weekStart, chartWeeks } = req.body as {
        websiteId: string; clientId?: string; weekStart: string; chartWeeks?: number;
      };
      const data = await backfillWeeks(
        websiteId,
        clientId,
        weekStart,
        chartWeeks ?? RECAP_CHART_WEEKS
      );
      res.json({ success: true, data });
    } catch (error: any) {
      log.error('WeeklyRecap', 'Error backfilling snapshots:', error);
      res.status(500).json({ success: false, error: error?.message || 'Failed to backfill snapshots' });
    }
  }
);

export const weeklyRecapRoutes = router;
