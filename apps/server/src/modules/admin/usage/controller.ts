// apps/server/src/modules/admin/usage/controller.ts

import type { Request, Response } from 'express';
import type { UsageDateRange } from '@argos/types';
import { companyDate, addDays } from './services/dates';
import { ingestBatch } from './services/ingest';
import { getOverview } from './services/overviewRepo';
import { getPeople, getPersonDaySessions, getPersonDetail } from './services/peopleRepo';
import { getFeatureReport } from './services/featuresRepo';
import { getOpenLogins, revokeLogin } from './services/loginsRepo';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Widest range a screen may ask for, so one request cannot scan years. */
const MAX_RANGE_DAYS = 366;

const DEFAULT_RANGE_DAYS = 7;

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function daysBetween(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  return Math.round((end - start) / (24 * 3600 * 1000)) + 1;
}

/**
 * Read the range off the query string.
 *
 * Returns a message instead of a range when the input is unusable, so the
 * caller answers 400 rather than quietly reporting a different period than the
 * one that was asked for.
 */
export function parseRange(query: unknown): UsageDateRange | { error: string } {
  const q = (query ?? {}) as Record<string, unknown>;
  const today = companyDate(new Date());

  const rawStart = q.startDate;
  const rawEnd = q.endDate;

  if (rawStart === undefined && rawEnd === undefined) {
    return { startDate: addDays(today, -(DEFAULT_RANGE_DAYS - 1)), endDate: today };
  }
  if (typeof rawStart !== 'string' || typeof rawEnd !== 'string') {
    return { error: 'startDate and endDate must both be supplied' };
  }
  if (!isValidDate(rawStart) || !isValidDate(rawEnd)) {
    return { error: 'startDate and endDate must be YYYY-MM-DD calendar dates' };
  }
  if (rawStart > rawEnd) {
    return { error: 'startDate must not be after endDate' };
  }
  if (daysBetween(rawStart, rawEnd) > MAX_RANGE_DAYS) {
    return { error: `range must not exceed ${MAX_RANGE_DAYS} days` };
  }
  return { startDate: rawStart, endDate: rawEnd };
}

function respondWithRangeError(res: Response, error: string): void {
  res.status(400).json({ success: false, error });
}

function actorId(req: Request): number | null {
  const id = req.user?.id;
  if (id === undefined || id === null) return null;
  const parsed = typeof id === 'number' ? id : Number.parseInt(String(id), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export const usageController = {
  /**
   * Ingest. Needs a login, not the admin capability: every signed-in person
   * generates usage, and only admins read it back.
   */
  async track(req: Request, res: Response): Promise<void> {
    const userId = actorId(req);
    if (userId === null) {
      res.status(401).json({ success: false, error: 'Not authenticated' });
      return;
    }
    try {
      const result = await ingestBatch(userId, req.body);
      res.json({ success: true, data: result });
    } catch (error) {
      console.error('[usage] failed to ingest intervals', error);
      res.status(500).json({ success: false, error: 'Failed to record usage' });
    }
  },

  async overview(req: Request, res: Response): Promise<void> {
    const range = parseRange(req.query);
    if ('error' in range) return respondWithRangeError(res, range.error);
    try {
      res.json({ success: true, data: await getOverview(range) });
    } catch (error) {
      console.error('[usage] failed to build the overview', error);
      res.status(500).json({ success: false, error: 'Failed to load usage overview' });
    }
  },

  async people(req: Request, res: Response): Promise<void> {
    const range = parseRange(req.query);
    if ('error' in range) return respondWithRangeError(res, range.error);
    try {
      res.json({ success: true, data: await getPeople(range) });
    } catch (error) {
      console.error('[usage] failed to list people', error);
      res.status(500).json({ success: false, error: 'Failed to load usage by person' });
    }
  },

  async personDetail(req: Request, res: Response): Promise<void> {
    const userId = Number.parseInt(req.params.userId ?? '', 10);
    if (!Number.isFinite(userId)) {
      res.status(400).json({ success: false, error: 'userId must be a number' });
      return;
    }
    const range = parseRange(req.query);
    if ('error' in range) return respondWithRangeError(res, range.error);
    try {
      res.json({ success: true, data: await getPersonDetail(userId, range) });
    } catch (error) {
      console.error('[usage] failed to load a person', error);
      res.status(500).json({ success: false, error: 'Failed to load usage for this person' });
    }
  },

  async personDaySessions(req: Request, res: Response): Promise<void> {
    const userId = Number.parseInt(req.params.userId ?? '', 10);
    const date = req.params.date ?? '';
    if (!Number.isFinite(userId)) {
      res.status(400).json({ success: false, error: 'userId must be a number' });
      return;
    }
    if (!isValidDate(date)) {
      res.status(400).json({ success: false, error: 'date must be YYYY-MM-DD' });
      return;
    }
    try {
      res.json({ success: true, data: await getPersonDaySessions(userId, date) });
    } catch (error) {
      console.error('[usage] failed to load work sessions', error);
      res.status(500).json({ success: false, error: 'Failed to load work sessions' });
    }
  },

  async features(req: Request, res: Response): Promise<void> {
    const range = parseRange(req.query);
    if ('error' in range) return respondWithRangeError(res, range.error);
    try {
      res.json({ success: true, data: await getFeatureReport(range) });
    } catch (error) {
      console.error('[usage] failed to build the feature report', error);
      res.status(500).json({ success: false, error: 'Failed to load usage by feature' });
    }
  },

  async logins(_req: Request, res: Response): Promise<void> {
    try {
      res.json({ success: true, data: await getOpenLogins() });
    } catch (error) {
      console.error('[usage] failed to list logins', error);
      res.status(500).json({ success: false, error: 'Failed to load logins' });
    }
  },

  async revokeLogin(req: Request, res: Response): Promise<void> {
    const sessionId = Number.parseInt(req.params.sessionId ?? '', 10);
    if (!Number.isFinite(sessionId)) {
      res.status(400).json({ success: false, error: 'sessionId must be a number' });
      return;
    }
    try {
      const revoked = await revokeLogin(sessionId);
      if (!revoked) {
        res.status(404).json({ success: false, error: 'Login not found' });
        return;
      }
      res.json({ success: true });
    } catch (error) {
      console.error('[usage] failed to revoke a login', error);
      res.status(500).json({ success: false, error: 'Failed to revoke login' });
    }
  },
};
