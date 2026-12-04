// apps/server/src/modules/time/myClientsRoutes.ts
import { Router, Request, Response } from 'express';
import { log } from '../../utils/log';
import { ForecastRequestError } from './services/profitability/forecastSnapshot';
import { buildMyClients, listMyClientsPeople } from './services/profitability/myClientsService';

/**
 * My Clients (Profitability by Client, Phase 4). Mounted under /api/time/my-clients for every Time
 * user: hours only. Whose page a viewer may open is decided in the service (self, coachees, or any
 * profile for a Time admin).
 */
const router: Router = Router();

function handle(action: string, fn: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      res.json({ success: true, data: await fn(req) });
    } catch (error) {
      if (error instanceof ForecastRequestError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      log.error('my-clients', `Failed to ${action}`, undefined, error);
      res.status(500).json({ success: false, error: `Failed to ${action}` });
    }
  };
}

const isAdmin = (req: Request) => req.timeCapabilities?.canViewCost === true;

router.get('/people', handle('load people', (req) => listMyClientsPeople(Number(req.user?.id), isAdmin(req))));

router.get('/', handle('load your clients', (req) => {
  const profileId = req.query.profileId === undefined || req.query.profileId === '' ? null : Number(req.query.profileId);
  if (profileId !== null && (!Number.isInteger(profileId) || profileId <= 0)) {
    throw new ForecastRequestError('profileId must be a positive integer', 400);
  }
  const month = typeof req.query.month === 'string' && req.query.month !== '' ? req.query.month : null;
  return buildMyClients(Number(req.user?.id), isAdmin(req), profileId, month);
}));

export const myClientsRoutes: Router = router;
