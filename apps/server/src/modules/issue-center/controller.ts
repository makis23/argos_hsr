// apps/server/src/modules/issue-center/controller.ts
import type { Request, Response } from 'express';
import { log } from '../../utils/log';
import {
  ALLOWED_DAYS,
  IssueDataUnavailableError,
  getDashboard,
  getIssue,
  listIssues,
  listModuleChecks,
  getCheckDetail,
  getWebsiteCounts,
} from './service';

/** A trimmed query value, or undefined when it was absent or blank. */
const str = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s === '' ? undefined : s;
};

/** Only the three windows the screen offers; anything else is a bad request. */
function parseDays(raw: unknown): number | null {
  const days = Number(raw ?? 7);
  return (ALLOWED_DAYS as readonly number[]).includes(days) ? days : null;
}

/**
 * An optional window. Absent means no window at all — unlike `parseDays`, which
 * defaults to 7 because the dashboard always measures over one. Using that
 * default here silently filtered every list down to the last 7 days.
 */
function parseWindow(raw: unknown): number | undefined {
  if (raw === undefined) return undefined;
  const days = Number(raw);
  return (ALLOWED_DAYS as readonly number[]).includes(days) ? days : undefined;
}

export async function dashboard(req: Request, res: Response): Promise<void> {
  const days = parseDays(req.query.days);
  if (days === null) {
    res.status(400).json({ success: false, error: `days must be one of ${ALLOWED_DAYS.join(', ')}` });
    return;
  }
  // Absent means All Clients: aggregate across every website.
  const websiteId = str(req.query.websiteId);
  try {
    res.json({ success: true, data: await getDashboard(days, websiteId) });
  } catch (error) {
    if (error instanceof IssueDataUnavailableError) {
      // Not an error in this server's behaviour — say so plainly and don't log
      // it as a fault.
      log.info('issue-center', 'Issue tables are not present in this database', { days });
      res.status(503).json({ success: false, error: error.message });
      return;
    }
    log.error('issue-center', 'Failed to load the dashboard', { days }, error as Error);
    res.status(500).json({ success: false, error: 'Failed to load the dashboard' });
  }
}

/** Shared error handling: an absent table is a deployment state, not a fault. */
function fail(res: Response, error: unknown, what: string, context: object): void {
  if (error instanceof IssueDataUnavailableError) {
    log.info('issue-center', 'Issue tables are not present in this database', context);
    res.status(503).json({ success: false, error: error.message });
    return;
  }
  log.error('issue-center', `Failed to ${what}`, context, error as Error);
  res.status(500).json({ success: false, error: `Failed to ${what}` });
}


export async function issues(req: Request, res: Response): Promise<void> {
  const websiteId = str(req.query.websiteId);
  const filters = {
    websiteId,
    module: str(req.query.module),
    severity: str(req.query.severity),
    status: str(req.query.status),
    search: str(req.query.search),
    firstSeenWithinDays: parseWindow(req.query.firstSeenWithinDays),
  } as Parameters<typeof listIssues>[0];
  try {
    res.json({ success: true, data: await listIssues(filters) });
  } catch (error) {
    fail(res, error, 'load the issues', { ...filters });
  }
}

export async function issue(req: Request, res: Response): Promise<void> {
  const { fingerprint } = req.params;
  try {
    const found = await getIssue(String(fingerprint));
    if (!found) {
      res.status(404).json({ success: false, error: 'Issue not found' });
      return;
    }
    res.json({ success: true, data: found });
  } catch (error) {
    fail(res, error, 'load the issue', { fingerprint });
  }
}

export async function moduleChecks(req: Request, res: Response): Promise<void> {
  const websiteId = str(req.query.websiteId);
  const module = str(req.params.module);
  if (!module) {
    res.status(400).json({ success: false, error: 'module is required' });
    return;
  }
  try {
    res.json({ success: true, data: await listModuleChecks(module, websiteId) });
  } catch (error) {
    fail(res, error, 'load the checks', { module, websiteId });
  }
}

export async function checkDetail(req: Request, res: Response): Promise<void> {
  const websiteId = str(req.query.websiteId);
  const { id } = req.params;
  try {
    const found = await getCheckDetail(String(id), websiteId);
    if (!found) {
      res.status(404).json({ success: false, error: 'Check not found' });
      return;
    }
    res.json({ success: true, data: found });
  } catch (error) {
    fail(res, error, 'load the check', { id, websiteId });
  }
}

export async function websiteCounts(_req: Request, res: Response): Promise<void> {
  try {
    res.json({ success: true, data: await getWebsiteCounts() });
  } catch (error) {
    fail(res, error, 'load the website counts', {});
  }
}
