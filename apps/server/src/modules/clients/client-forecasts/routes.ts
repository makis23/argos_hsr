// apps/server/src/modules/clients/client-forecasts/routes.ts
import { Router, Request, Response } from 'express';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { listForecasts } from './forecastList';
import { parseForecastCsv } from './forecastImport';
import { buildPreview, listClientNames, readCurrentSemShares, writeForecastLoad } from './forecastRepo';
import { log } from '../../../utils/log';
import { refreshForecastMonths } from '../../time/services/profitability/forecastRefresh';

const router: Router = Router();

/**
 * All three routes require clients:ADMIN, not clients:access (design D3).
 *
 * The Clients module also serves portfolio performance, email sending and the
 * team directory, so `access` is a far wider audience than the group that can
 * see per-client revenue today. Moving this page must not widen it.
 */
const requireAdmin = checkModulePermission('clients', 'admin');

/** Jan 1 – Dec 31 of the current year (design D5). Applied when the caller
 *  sends no range, so a bare request still returns something sensible. */
function defaultRange(): { from: string; to: string } {
  const year = new Date().getFullYear();
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

function optionalPositiveInt(value: unknown): number | undefined | null {
  if (value === undefined || value === '') return undefined;
  const asNumber = Number(value);
  if (!Number.isInteger(asNumber) || asNumber <= 0) return null;
  return asNumber;
}

router.get('/forecasts', requireAdmin, async (req: Request, res: Response) => {
  const fallback = defaultRange();
  const from = typeof req.query.from === 'string' ? req.query.from : fallback.from;
  const to = typeof req.query.to === 'string' ? req.query.to : fallback.to;

  const clientRecordId = optionalPositiveInt(req.query.clientRecordId);
  if (clientRecordId === null) {
    res.status(400).json({ success: false, error: 'clientRecordId must be a positive integer' });
    return;
  }

  const status = req.query.status === 'Active' || req.query.status === 'Inactive'
    ? req.query.status
    : undefined;

  try {
    const data = await listForecasts({
      from,
      to,
      clientRecordId,
      service: typeof req.query.service === 'string' && req.query.service !== ''
        ? req.query.service
        : undefined,
      status,
      includeSuperseded: req.query.includeSuperseded === '1'
        || req.query.includeSuperseded === 'true',
    });
    res.json({ success: true, data });
  } catch (error) {
    log.error('client-forecasts', 'Error listing client forecasts:', error);
    res.status(500).json({ success: false, error: 'Failed to load forecasts' });
  }
});

router.post('/forecasts/preview', requireAdmin, async (req: Request, res: Response) => {
  const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
  if (csv.trim() === '') {
    res.status(400).json({ success: false, error: 'No CSV content supplied' });
    return;
  }
  try {
    const parsed = parseForecastCsv(csv);
    const clients = await listClientNames();
    const semShares = await readCurrentSemShares(parsed.monthsCovered);
    res.json({ success: true, data: buildPreview(parsed.rows, clients, semShares) });
  } catch (error) {
    // A parse failure is the caller's malformed sheet, and its message names
    // the offending client/service/month — so it is a 400 carrying that
    // message, not a swallowed 500.
    if (error instanceof Error && error.message.startsWith('Forecast sheet:')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    log.error('client-forecasts', 'Error previewing forecast import:', error);
    res.status(500).json({ success: false, error: 'Failed to read the forecast sheet' });
  }
});

router.post('/forecasts', requireAdmin, async (req: Request, res: Response) => {
  const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
  if (csv.trim() === '') {
    res.status(400).json({ success: false, error: 'No CSV content supplied' });
    return;
  }
  const actorUserId = Number(req.user?.id);
  try {
    const parsed = parseForecastCsv(csv);
    const clients = await listClientNames();
    const data = await writeForecastLoad(parsed.rows, clients, actorUserId);
    // D16: a new forecast recalculates expected hours for the upcoming months it covers. Runs after
    // the load is committed and reports per month, so a failure here never undoes the upload.
    if (data.rowsWritten > 0) {
      data.forecastRefresh = await refreshForecastMonths(actorUserId, parsed.monthsCovered);
    }
    res.status(201).json({ success: true, data });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Forecast sheet:')) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    // A duplicate key means the SHEET lists one client-website-month-service
    // twice — a fixable data problem, not a server fault.
    if (typeof error === 'object' && error !== null
      && (error as { code?: unknown }).code === 'ER_DUP_ENTRY') {
      res.status(400).json({
        success: false,
        error: 'The sheet lists the same client, website, month and service twice. '
          + 'Remove the duplicate row and load again.',
      });
      return;
    }
    log.error('client-forecasts', 'Error loading forecasts:', error);
    res.status(500).json({ success: false, error: 'Failed to load forecasts' });
  }
});

export const clientForecastsRoutes = router;
