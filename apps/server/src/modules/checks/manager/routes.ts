// apps/server/src/modules/checks/manager/routes.ts
//
// Mounted at /api/alerts-management (gated on the dev-tools module, where the UI lives).

import { Router, Request, Response } from 'express';
import type {
  CheckDeliveryMode,
  CheckMuteDuration,
  CheckSchedule,
  IsoWeekday,
  UpdateCheckClientRequest,
  UpdateCheckRequest,
} from '@argos/types';
import { ISO_WEEKDAYS } from '@argos/types';
import { isValidSlackHandle } from '../core/delivery';
import {
  ManagerError,
  getCheckDetail,
  getRunDetail,
  getTestRunDetail,
  listCheckSummaries,
  listCheckTestRuns,
  muteCheckClient,
  runCheckNow,
  runCheckTest,
  unmuteCheckClient,
  updateCheck,
  updateCheckClient,
} from './service';
import { log } from '../../../utils/log';

const router = Router();

const DELIVERY_MODES: CheckDeliveryMode[] = ['off', 'test', 'uat', 'live'];
const MUTE_DURATIONS: CheckMuteDuration[] = ['24h', '7d'];
const FREQUENCIES: CheckSchedule['frequency'][] = ['hourly', 'daily', 'weekly'];

function userId(req: Request): number | null {
  const id = Number((req.user as { id?: string } | undefined)?.id);
  return Number.isFinite(id) ? id : null;
}

function websiteIdParam(req: Request): number {
  const id = Number(req.params.websiteId);
  if (!Number.isInteger(id) || id <= 0) throw new ManagerError(400, 'Invalid website id');
  return id;
}

function parseWeekdays(value: unknown, field: string): IsoWeekday[] {
  if (!Array.isArray(value) || value.some((d) => !ISO_WEEKDAYS.includes(d))) {
    throw new ManagerError(400, `${field} must be an array of ISO weekdays (1-7)`);
  }
  return [...new Set(value as IsoWeekday[])].sort((a, b) => a - b);
}

function parseCheckUpdate(body: any): UpdateCheckRequest {
  const update: UpdateCheckRequest = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new ManagerError(400, 'enabled must be a boolean');
    update.enabled = body.enabled;
  }
  if (body.deliveryMode !== undefined) {
    if (!DELIVERY_MODES.includes(body.deliveryMode)) throw new ManagerError(400, 'Invalid deliveryMode');
    update.deliveryMode = body.deliveryMode;
  }
  if (body.schedule !== undefined) {
    const s = body.schedule;
    if (!s || !FREQUENCIES.includes(s.frequency) || typeof s.time !== 'string') {
      throw new ManagerError(400, 'schedule needs frequency and time');
    }
    update.schedule = {
      frequency: s.frequency,
      time: s.time,
      weekdays: s.frequency === 'weekly' ? parseWeekdays(s.weekdays, 'schedule.weekdays') : null,
    };
  }
  return update;
}

function parseClientUpdate(body: any): UpdateCheckClientRequest {
  const update: UpdateCheckClientRequest = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new ManagerError(400, 'enabled must be a boolean');
    update.enabled = body.enabled;
  }
  if (body.notifyDays !== undefined) {
    if (body.notifyDays === null) {
      update.notifyDays = null;
    } else {
      const days = parseWeekdays(body.notifyDays, 'notifyDays');
      if (days.length === 0) throw new ManagerError(400, 'Select at least one day, or disable the client instead');
      update.notifyDays = days.length === 7 ? null : days;
    }
  }
  if (body.additionalSlackHandle !== undefined) {
    const handle = typeof body.additionalSlackHandle === 'string' ? body.additionalSlackHandle.trim() : body.additionalSlackHandle;
    if (handle !== null && handle !== '' && (typeof handle !== 'string' || !isValidSlackHandle(handle))) {
      throw new ManagerError(400, 'additionalSlackHandle must be a Slack member id (e.g. U01ABCDEF)');
    }
    update.additionalSlackHandle = handle || null;
  }
  return update;
}

type Handler = (req: Request, res: Response) => Promise<unknown>;

function handle(fn: Handler) {
  return async (req: Request, res: Response) => {
    try {
      const data = await fn(req, res);
      res.json({ success: true, data });
    } catch (error: any) {
      if (error instanceof ManagerError) {
        res.status(error.status).json({ success: false, error: error.message });
        return;
      }
      log.error('AlertsManager', '', req.method, req.originalUrl, error);
      res.status(500).json({ success: false, error: error?.message ?? 'Internal error' });
    }
  };
}

router.get('/checks', handle(() => listCheckSummaries()));

router.get('/checks/:checkId', handle((req) => getCheckDetail(req.params.checkId!)));

router.put('/checks/:checkId', handle(async (req) => {
  await updateCheck(req.params.checkId!, parseCheckUpdate(req.body ?? {}), userId(req));
  return getCheckDetail(req.params.checkId!).then((d) => d.check);
}));

router.post('/checks/:checkId/run', handle(async (req) => ({
  runId: await runCheckNow(req.params.checkId!, userId(req)),
})));

router.post('/checks/:checkId/test', handle(async (req) => {
  const raw = req.body?.websiteIds;
  let websiteIds: number[] | null = null;
  if (raw !== undefined && raw !== null) {
    if (!Array.isArray(raw) || raw.length === 0 || raw.some((id) => !Number.isInteger(id) || id <= 0)) {
      throw new ManagerError(400, 'websiteIds must be a non-empty array of website ids, or omitted for every target');
    }
    websiteIds = [...new Set(raw as number[])];
  }
  return { runId: await runCheckTest(req.params.checkId!, websiteIds, userId(req)) };
}));

router.get('/checks/:checkId/test-runs', handle((req) => listCheckTestRuns(req.params.checkId!)));

router.get('/test-runs/:runId', handle((req) => {
  const runId = Number(req.params.runId);
  if (!Number.isInteger(runId) || runId <= 0) throw new ManagerError(400, 'Invalid run id');
  return getTestRunDetail(runId);
}));

router.put('/checks/:checkId/clients/:websiteId', handle(async (req) => {
  await updateCheckClient(req.params.checkId!, websiteIdParam(req), parseClientUpdate(req.body ?? {}), userId(req));
  return null;
}));

router.post('/checks/:checkId/clients/:websiteId/mute', handle(async (req) => {
  const duration = req.body?.duration;
  if (!MUTE_DURATIONS.includes(duration)) throw new ManagerError(400, "duration must be '24h' or '7d'");
  return { mutedUntil: await muteCheckClient(req.params.checkId!, websiteIdParam(req), duration, userId(req)) };
}));

router.delete('/checks/:checkId/clients/:websiteId/mute', handle(async (req) => {
  await unmuteCheckClient(req.params.checkId!, websiteIdParam(req), userId(req));
  return null;
}));

router.get('/runs/:runId', handle((req) => {
  const runId = Number(req.params.runId);
  if (!Number.isInteger(runId) || runId <= 0) throw new ManagerError(400, 'Invalid run id');
  return getRunDetail(runId);
}));

export const alertsManagementRoutes = router;
