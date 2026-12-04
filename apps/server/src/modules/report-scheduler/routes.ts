// apps/server/src/modules/report-scheduler/routes.ts
import { Router, Request, Response } from 'express';
import { CreateScheduleRequest, UpdateScheduleRequest } from '@argos/types';
import { checkModulePermission } from '../admin/modulePermissions/middleware';
import {
  createSchedule, deleteSchedule, getSchedule, listSchedules, updateSchedule,
} from './service';
import {
  validateName, validateRecipients, validateScheduleComposition, validateSendDay,
} from './validate';
import { log } from '../../utils/log';

const SEM_MODULE_SLUG = 'sem';
const router = Router();

/** The signed-in user's email, used only to record who created a schedule. */
function actor(req: Request): string | null {
  const user = req.user as { email?: unknown } | undefined;
  return typeof user?.email === 'string' ? user.email : null;
}

/** Exported only so its throw behaviour can be unit-tested without standing up Express. */
export function idParam(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new Error('invalid schedule id');
  return id;
}

/** Read access is whatever the parent /sem mount already required. */
router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await listSchedules() });
  } catch (error: any) {
    log.error('ReportScheduler', 'Failed to list schedules:', error);
    res.status(500).json({ success: false, error: 'Failed to list schedules' });
  }
});

router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  let id: number;
  try {
    id = idParam(req);
  } catch (error: any) {
    // A malformed id is the caller's fault and must read as 400, validated in its own try
    // so a database failure below cannot be mistaken for a bad request.
    res.status(400).json({ success: false, error: error?.message || 'Invalid schedule id' });
    return;
  }

  try {
    const schedule = await getSchedule(id);
    if (!schedule) {
      res.status(404).json({ success: false, error: 'Schedule not found' });
      return;
    }
    res.json({ success: true, data: schedule });
  } catch (error: any) {
    log.error('ReportScheduler', 'Failed to read schedule:', error);
    res.status(500).json({ success: false, error: 'Failed to read schedule' });
  }
});

/**
 * Creating a schedule commits to emailing a client on a recurring basis, so it is an admin
 * action even though viewing is not.
 */
router.post(
  '/',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let payload: CreateScheduleRequest;
    try {
      const body = req.body as Record<string, unknown>;
      const websiteId = Number(body.websiteId);
      if (!Number.isInteger(websiteId) || websiteId < 1) {
        throw new Error('websiteId is required');
      }
      payload = {
        websiteId,
        name: validateName(body.name),
        composition: validateScheduleComposition(body.composition),
        sendDay: validateSendDay(body.sendDay),
        recipients: validateRecipients(body.recipients),
        isEnabled: body.isEnabled === true,
      };
    } catch (error: any) {
      // A rejected request is the caller's fault and must read as 400, validated in its own
      // try so a database failure below cannot be mistaken for a bad request.
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule' });
      return;
    }

    try {
      const id = await createSchedule(payload, actor(req));
      res.status(201).json({ success: true, data: await getSchedule(id) });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to create schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to create schedule' });
    }
  }
);

router.put(
  '/:id',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let id: number;
    let payload: UpdateScheduleRequest;
    try {
      id = idParam(req);
      const body = req.body as Record<string, unknown>;
      payload = {};
      if (body.name !== undefined) payload.name = validateName(body.name);
      if (body.composition !== undefined) {
        payload.composition = validateScheduleComposition(body.composition);
      }
      if (body.sendDay !== undefined) payload.sendDay = validateSendDay(body.sendDay);
      if (body.recipients !== undefined) {
        payload.recipients = validateRecipients(body.recipients);
      }
      if (body.isEnabled !== undefined) payload.isEnabled = body.isEnabled === true;
    } catch (error: any) {
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule' });
      return;
    }

    try {
      const outcome = await updateSchedule(id, payload);
      if (outcome === 'no-fields') {
        res.status(400).json({ success: false, error: 'Nothing to update' });
        return;
      }
      if (outcome === 'not-found') {
        res.status(404).json({ success: false, error: 'Schedule not found' });
        return;
      }
      res.json({ success: true, data: await getSchedule(id) });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to update schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to update schedule' });
    }
  }
);

router.delete(
  '/:id',
  checkModulePermission(SEM_MODULE_SLUG, 'admin'),
  async (req: Request, res: Response): Promise<void> => {
    let id: number;
    try {
      id = idParam(req);
    } catch (error: any) {
      // A malformed id is the caller's fault and must read as 400, validated in its own try
      // so a database failure below cannot be mistaken for a bad request.
      res.status(400).json({ success: false, error: error?.message || 'Invalid schedule id' });
      return;
    }

    try {
      const removed = await deleteSchedule(id);
      if (!removed) {
        res.status(404).json({ success: false, error: 'Schedule not found' });
        return;
      }
      res.json({ success: true, data: { deleted: true } });
    } catch (error: any) {
      log.error('ReportScheduler', 'Failed to delete schedule:', error);
      res.status(500).json({ success: false, error: 'Failed to delete schedule' });
    }
  }
);

export const reportScheduleRoutes = router;
