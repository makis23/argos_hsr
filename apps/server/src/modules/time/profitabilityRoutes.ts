// apps/server/src/modules/time/profitabilityRoutes.ts
import { Router, Request, Response, NextFunction } from 'express';
import { log } from '../../utils/log';
import { ForecastRequestError } from './services/profitability/forecastSnapshot';
import {
  buildProfitabilityReport,
  buildProfitabilityTrend,
  getProfitabilitySettings,
  updateProfitabilitySettings,
} from './services/profitability/profitabilityReport';

/**
 * Profitability by Client (Phase 3). Mounted under /api/time/admin/profitability. Admin only,
 * because it shows labor cost: every route needs canViewCost.
 */
const router: Router = Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.timeCapabilities?.canViewCost) {
    res.status(403).json({ success: false, error: 'Profitability by Client requires Time admin access' });
    return;
  }
  next();
});

function handle(action: string, fn: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const data = await fn(req);
      res.json({ success: true, data: data ?? null });
    } catch (error) {
      if (error instanceof ForecastRequestError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      log.error('profitability', `Failed to ${action}`, undefined, error);
      res.status(500).json({ success: false, error: `Failed to ${action}` });
    }
  };
}

router.get('/', handle('build the report', (req) => buildProfitabilityReport(String(req.query.month ?? ''))));

router.get('/trend', handle('build the trend', (req) =>
  buildProfitabilityTrend(String(req.query.month ?? ''), Number(req.query.months ?? 3))));

router.get('/settings', handle('load the settings', () => getProfitabilitySettings()));

router.put('/settings', handle('save the settings', (req) => {
  const b = req.body ?? {};
  return updateProfitabilitySettings({
    marginTargetPct: b.marginTargetPct === null || b.marginTargetPct === '' ? null : Number(b.marginTargetPct),
    roleOverBudgetPct: Number(b.roleOverBudgetPct),
    roleOverBudgetMinHours: Number(b.roleOverBudgetMinHours),
  }, Number(req.user?.id));
}));

export const profitabilityRoutes: Router = router;
