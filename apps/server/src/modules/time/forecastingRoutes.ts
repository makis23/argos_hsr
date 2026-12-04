// apps/server/src/modules/time/forecastingRoutes.ts
import { Router, Request, Response, NextFunction } from 'express';
import type { WebsiteRole } from '@argos/types';
import { log } from '../../utils/log';
import {
  ForecastRequestError,
  readMonthForecast,
  setOverride,
  snapshotMonth,
} from './services/profitability/forecastSnapshot';
import {
  createHourlyContract,
  createRateVersion,
  endHourlyContract,
  listHourlyContracts,
  listRateVersions,
} from './services/profitability/forecastSettings';
import { refreshForecastMonths } from './services/profitability/forecastRefresh';

/**
 * Hours forecasts by role (Profitability by Client, Phase 2). Mounted under /api/time/admin/forecasting.
 * Every route needs canViewCost: forecasts are built from invoice amounts, which only cost viewers
 * (time admins) see. Saving a rate version or changing an hourly contract recalculates upcoming
 * months afterwards (D16), the same way a forecast upload does.
 */
const router: Router = Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.timeCapabilities?.canViewCost) {
    res.status(403).json({ success: false, error: 'Forecasting requires Time admin access' });
    return;
  }
  next();
});

/** Wrap a handler so ForecastRequestError becomes its status and anything else a logged 500. */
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
      log.error('forecasting', `Failed to ${action}`, undefined, error);
      res.status(500).json({ success: false, error: `Failed to ${action}` });
    }
  };
}

const actor = (req: Request): number => Number(req.user?.id);
const num = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);

router.get('/months/:month', handle('load the forecast', (req) => readMonthForecast(String(req.params.month))));

router.post('/months/:month/snapshot', handle('snapshot the forecast', (req) =>
  snapshotMonth(String(req.params.month), actor(req), req.body?.rerun === true)));

router.put('/months/:month/overrides', handle('save the override', (req) => {
  const body = req.body ?? {};
  return setOverride({
    month: String(req.params.month),
    websiteId: num(body.websiteId),
    role: body.role as WebsiteRole,
    hours: body.hours === null ? null : num(body.hours),
    reason: typeof body.reason === 'string' ? body.reason : null,
  }, actor(req));
}));

router.get('/rates', handle('load rate versions', () => listRateVersions()));

router.post('/rates', handle('save the rate version', (req) => {
  const b = req.body ?? {};
  return createRateVersion({
    effectiveFrom: String(b.effectiveFrom ?? ''),
    csmRate: num(b.csmRate),
    semAnalystRate: num(b.semAnalystRate),
    semSpecialistRate: num(b.semSpecialistRate),
    seoAnalystRate: num(b.seoAnalystRate),
    seoSpecialistRate: num(b.seoSpecialistRate),
    csmMinHours: num(b.csmMinHours),
    csmMaxHours: num(b.csmMaxHours),
    note: typeof b.note === 'string' ? b.note : null,
  }, actor(req)).then(async (id) => ({ id, forecastRefresh: await refreshForecastMonths(actor(req)) }));
}));

router.get('/hourly-contracts', handle('load hourly contracts', () => listHourlyContracts()));

router.post('/hourly-contracts', handle('save the hourly contract', (req) => {
  const b = req.body ?? {};
  return createHourlyContract({
    websiteId: num(b.websiteId),
    serviceLine: b.serviceLine,
    contractedHours: num(b.contractedHours),
    effectiveFrom: String(b.effectiveFrom ?? ''),
  }, actor(req)).then(async (id) => ({ id, forecastRefresh: await refreshForecastMonths(actor(req)) }));
}));

router.post('/hourly-contracts/:id/end', handle('end the hourly contract', async (req) => {
  await endHourlyContract(Number(req.params.id), String(req.body?.effectiveTo ?? ''), actor(req));
  return { forecastRefresh: await refreshForecastMonths(actor(req)) };
}));

export const forecastingRoutes: Router = router;
