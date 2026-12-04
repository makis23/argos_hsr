// apps/server/src/modules/time/controller.ts
import type { Request, Response } from 'express';
import type {
  CalendarStatus,
  ForceSubmitWeekInput,
  PaymentBatchInput,
  ReportFilters,
  ReportResponse,
  ReportView,
  TimeCapabilities,
  WeekReopenInput,
  CalendarTokens,
} from '@argos/types';
import { listCategories } from './services/categoriesRepo';
import { createCategory, updateCategory } from './services/categoryWrites';
import {
  validateCategoryCreate,
  validateCategoryUpdate,
  isCodeTaken,
} from './services/categoryRules';
import { classifyWriteError } from './services/writeErrors';
import { listEntityConfig } from './services/entityConfig';
import { setEntityBillability } from './services/entityConfigWrites';
import { listProfiles, updateOwnTimezone } from './services/profiles';
import { listAssignableUsers } from './services/usersRepo';
import env from '../../config/env';
import { newState, buildConsentUrl, exchangeCode } from './services/calendarAuth';
import { statesMatch } from './services/calendarRules';
import { getCalendarEventsForUser } from './services/calendarEvents';
import { createProfile, updateProfile } from './services/profileWrites';
import { validateProfileCreate, validateProfileUpdate } from './services/profileRules';
import { listRates, addRate, deleteRate } from './services/rateWrites';
import { validateRateCreate } from './services/rateRules';
import { today } from './localToday';
import { parseLocalDateParam } from './parseLocalDateParam';
import {
  createEntry as createEntryService,
  updateEntry as updateEntryService,
  deleteEntry as deleteEntryService,
  setBillabilityOverride as setBillabilityOverrideService,
  clearBillabilityOverride as clearBillabilityOverrideService,
} from './services/entryWrites';
import { readDay, listRecentCombos, resolveOwnDailyContext } from './services/entryReads';
import {
  readTimer,
  startTimer as startTimerService,
  stopTimer as stopTimerService,
  pauseTimer as pauseTimerService,
  resumeTimer as resumeTimerService,
  discardTimer as discardTimerService,
} from './services/timerWrites';
import {
  validateEntryCreate,
  validateEntryUpdate,
  validateTimerStart,
  validateTimerStop,
  validateOverride,
  validateClear,
} from './services/entryRules';
import { TimerConfirmationError } from './services/timerErrors';
import { readWeek, listOutstandingWeeks } from './services/weekReads';
import {
  submitWeek as submitWeekService,
  forceSubmitWeek as forceSubmitWeekService,
  reopenWeek as reopenWeekService,
} from './services/weekWrites';
import { createPaymentBatch as createPaymentBatchService } from './services/paymentBatches';
import { weekStartFor } from './services/weeks';
import { exportColumnsFor } from './services/capabilities';
import { toCsv, CSV_CONTENT_TYPE } from './services/csv';
import { computeReportTotals } from './services/reportTotals';
import {
  MAX_CSV_RANGE_DAYS,
  MAX_RANGE_DAYS,
  MAX_REPORT_ROWS,
  maxReportRangeDays,
  rangeSpanDays,
  reportRowCap,
} from './services/reportFilters';
import { ReportTooLargeError, runEntryReport } from './services/reporting';
import { runSubmissionStatusReport, runUtilizationReport } from './services/reportViews';
import {
  PaymentBatchNotFoundError,
  listPaymentBatches as listPaymentBatchesService,
  runPaymentPrepReport,
} from './services/paymentPrep';
import { readReportFilterOptions } from './services/reportFilterOptions';
import { buildQboBillsCsv } from './services/qboBills';
import { runClientForecastReport } from './services/clientForecastReport';
import { log } from '../../utils/log';

/**
 * The capabilities on a request, or a 500.
 *
 * Every handler in this module checks its own capability rather than trusting
 * the mount point: the middleware's job stops at attaching them, and a handler
 * must not depend on how it is mounted.
 */
function requireCapabilities(req: Request, res: Response): TimeCapabilities | null {
  const capabilities = req.timeCapabilities;
  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return null;
  }
  if (!capabilities.canViewTime) {
    res.status(403).json({ success: false, error: 'Time module access required' });
    return null;
  }
  return capabilities;
}

/**
 * One error path for every Phase 2 handler.
 *
 * `TimerConfirmationError` is the only response in this module that carries
 * structured data beside its message: the long-stop dialog needs the elapsed
 * span and the segment preview to offer confirm, correct or discard. It is
 * checked before `classifyWriteError` because that function returns only
 * `{ status, error }` and would flatten it to a plain 409.
 *
 * `genericMessage` overrides only the unrecognised-error text, so a failed READ
 * does not tell the member their save failed. The typed errors' own messages are
 * actionable and are always forwarded as they are.
 */
function sendWriteError(
  res: Response,
  label: string,
  error: unknown,
  genericMessage?: string,
): void {
  if (error instanceof TimerConfirmationError) {
    res.status(409).json({
      success: false,
      error: error.message,
      elapsedMinutes: error.elapsedMinutes,
      canConfirm: error.canConfirm,
      preview: error.preview,
    });
    return;
  }
  const { status, error: message } = classifyWriteError(error);
  if (status >= 500) log.error('time', `${label} failed:`, error);
  res.status(status).json({
    success: false,
    error: status >= 500 && genericMessage ? genericMessage : message,
  });
}

/** Every `ReportView`, for validating the path parameter. Mirrors the union in
 *  `@argos/types`; a view added there without being added here 404s rather
 *  than running with an unvalidated string. */
const REPORT_VIEWS: readonly ReportView[] = [
  'team-time',
  'utilization',
  'client-labor',
  'payment-prep',
  'paid-leave',
  'submission-status',
  'client-forecast',
] as const;

/** An optional positive-integer query parameter, or `undefined`. Returns
 *  `null` to mean "present but not a positive integer", which is a 400. */
function optionalPositiveInt(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  const asNumber = Number(value);
  if (!Number.isInteger(asNumber) || asNumber <= 0) return null;
  return asNumber;
}

/**
 * Everything both report handlers need, or null after sending the error.
 *
 * BOTH `GET /reports/:view` and `GET /reports/:view/export.csv` go through
 * this, so the two cannot diverge in which capability they check, which
 * columns they grant, or how they parse a filter (invariant I2). EX-04's
 * "exports respect the same permission checks" is true because there is one
 * function that makes those checks, not two that agree today.
 *
 * The column list IS the permission decision, made BEFORE any row is read
 * (§2.2): an empty list means this caller may not run this view at all, and
 * the handler returns 403 without touching the database.
 */
function resolveReportRequest(
  req: Request,
  res: Response,
  forCsv: boolean = false,
): { view: ReportView; columns: string[]; filters: ReportFilters } | null {
  const capabilities = requireCapabilities(req, res);
  if (!capabilities) return null;

  const view = REPORT_VIEWS.find((candidate) => candidate === req.params.view);
  if (!view) {
    res.status(404).json({ success: false, error: 'No such report view' });
    return null;
  }

  // The paid-leave admin cost opt-in (design D1). `exportColumnsFor` honours it
  // only when `canViewCost` is already true, so passing it unconditionally
  // cannot widen anything.
  const optIn = req.query.includeCost === '1' || req.query.includeCost === 'true';
  const columns = exportColumnsFor(view, capabilities, { includeCost: optIn });
  if (columns.length === 0) {
    res.status(403).json({
      success: false,
      error: 'You do not have access to this report',
    });
    return null;
  }

  const batchId = optionalPositiveInt(req.query.batchId);
  if (batchId === null) {
    res.status(400).json({ success: false, error: 'batchId must be a positive integer' });
    return null;
  }

  if (view === 'payment-prep') {
    if (batchId === undefined) {
      res.status(400).json({
        success: false,
        error: 'batchId is required: the payment-preparation report reports on one batch',
      });
      return null;
    }
    // Batch-scoped, so the date range is not consulted. `ReportFilters`
    // requires both `from` and `to`, and `runPaymentPrepReport` reads neither
    // — these are a scope-free placeholder, not a real default. Making the
    // dates optional on the type instead would force a null check into all
    // five range-scoped views to buy nothing.
    return {
      view,
      columns,
      filters: { from: '1970-01-01', to: '1970-01-01', batchId },
    };
  }

  const from = parseLocalDateParam(req.query.from);
  if (from === null) {
    res.status(400).json({ success: false, error: 'from must be a real date as YYYY-MM-DD' });
    return null;
  }
  const to = parseLocalDateParam(req.query.to);
  if (to === null) {
    res.status(400).json({ success: false, error: 'to must be a real date as YYYY-MM-DD' });
    return null;
  }
  if (from > to) {
    res.status(400).json({ success: false, error: 'from must not be after to' });
    return null;
  }
  const spanDays = rangeSpanDays(from, to);
  const maxRangeDays = maxReportRangeDays(forCsv);
  if (spanDays > maxRangeDays) {
    res.status(400).json({
      success: false,
      error: forCsv
        ? `the range from ${from} to ${to} spans ${spanDays} days; ` +
          `CSV export may not exceed ${MAX_CSV_RANGE_DAYS} days`
        : `the range from ${from} to ${to} spans ${spanDays} days — ` +
          `too large to show on screen (limit ${MAX_RANGE_DAYS} days). ` +
          `Use Export CSV for larger pulls (up to ${MAX_CSV_RANGE_DAYS} days), ` +
          `or narrow the date range`,
    });
    return null;
  }

  const profileId = optionalPositiveInt(req.query.profileId);
  if (profileId === null) {
    res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
    return null;
  }
  const clientRecordId = optionalPositiveInt(req.query.clientRecordId);
  if (clientRecordId === null) {
    res.status(400).json({ success: false, error: 'clientRecordId must be a positive integer' });
    return null;
  }
  const categoryId = optionalPositiveInt(req.query.categoryId);
  if (categoryId === null) {
    res.status(400).json({ success: false, error: 'categoryId must be a positive integer' });
    return null;
  }

  const filters: ReportFilters = { from, to };
  if (profileId !== undefined) filters.profileId = profileId;
  if (clientRecordId !== undefined) filters.clientRecordId = clientRecordId;
  if (categoryId !== undefined) filters.categoryId = categoryId;
  if (typeof req.query.role === 'string' && req.query.role !== '') filters.role = req.query.role;
  if (req.query.billable === 'true') filters.billable = true;
  if (req.query.billable === 'false') filters.billable = false;

  return { view, columns, filters };
}

/**
 * One report, for the screen or for the CSV.
 *
 * Same query for both endpoints (invariant I2). CSV may use a higher row cap
 * and a wider date range than the screen — that is #832, not a second query.
 */
async function buildReport(
  resolved: { view: ReportView; columns: string[]; filters: ReportFilters },
  rowCap: number = MAX_REPORT_ROWS,
): Promise<ReportResponse> {
  const report = await buildReportBody(resolved, rowCap);
  // The Grand Total is attached HERE, at the single boundary every view passes
  // through, rather than in each of the five branches below. A new view then
  // cannot ship without one by forgetting a line, and the screen and the CSV
  // read the same computed row.
  return { ...report, totals: computeReportTotals(report.columns, report.rows) };
}

/** The rows themselves, per view. Wrapped by `buildReport`, which adds totals. */
async function buildReportBody(
  resolved: { view: ReportView; columns: string[]; filters: ReportFilters },
  rowCap: number = MAX_REPORT_ROWS,
): Promise<Omit<ReportResponse, 'totals'>> {
  const { view, columns, filters } = resolved;

  if (view === 'utilization') {
    return { view, columns, rows: await runUtilizationReport(filters), summary: null };
  }
  if (view === 'submission-status') {
    return {
      view,
      columns,
      summary: null,
      rows: await runSubmissionStatusReport(filters),
    };
  }
  if (view === 'client-forecast') {
    // No `summary`: `ReportSummary` rolls entry-grain rows up per client, and
    // this view's rows ARE per client already — a roll-up of a roll-up.
    return { view, columns, rows: await runClientForecastReport(filters), summary: null };
  }
  if (view === 'payment-prep') {
    // `resolveReportRequest` guarantees this for payment-prep.
    const batchId = filters.batchId as number;
    const result = await runPaymentPrepReport(batchId, columns);
    return {
      view,
      columns,
      rows: result.rows,
      summary: result.summary,
      paymentWeeks: result.paymentWeeks,
    };
  }

  const result = await runEntryReport(view, columns, filters, rowCap);
  return { view, columns, rows: result.rows, summary: result.summary };
}

/** A filename that says what the file is without needing the download dialog's
 *  context. Built only from the view name and the scope, both already
 *  validated, so nothing user-supplied reaches the header. */
function reportFilename(resolved: { view: ReportView; filters: ReportFilters }): string {
  if (resolved.view === 'payment-prep') {
    return `${resolved.view}-batch-${resolved.filters.batchId}.csv`;
  }
  return `${resolved.view}-${resolved.filters.from}-to-${resolved.filters.to}.csv`;
}

export const timeController = {
  async getSetup(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canViewTime) {
      res.status(403).json({ success: false, error: 'Time module access required' });
      return;
    }
    try {
      // The caller's own timezone rides along on this payload because the client
      // caches it for the page load and the entry screen needs it to notice the
      // browser disagrees. Resolved leniently: no profile is a legitimate state
      // here, and GET /entries is what explains it.
      const [categories, entities, own] = await Promise.all([
        listCategories(),
        listEntityConfig(),
        resolveOwnDailyContext(Number(req.user?.id)),
      ]);
      res.json({
        success: true,
        data: {
          categories,
          entities,
          canManage: capabilities.canManageProfiles,
          canOverrideBillability: capabilities.canOverrideBillability,
          ownTimezone: own === null ? null : own.timezone,
          // Additive (A2): the two booleans above stay untouched for the
          // screens already reading them. The Reports screen needs the full
          // set to decide which views to even offer — see the doc comment on
          // `TimeSetupPayload.capabilities`.
          capabilities,
        },
      });
    } catch (error) {
      log.error('time', 'getSetup failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load setup' });
    }
  },

  async getCategories(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    // Checked here as well as at the mount point: the middleware's job stops at
    // attaching capabilities, and a handler must not depend on how it is mounted.
    if (!capabilities.canViewTime) {
      res.status(403).json({ success: false, error: 'Time module access required' });
      return;
    }

    try {
      res.json({ success: true, data: await listCategories() });
    } catch (error) {
      log.error('time', 'getCategories failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load categories' });
    }
  },

  async getEntityConfig(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canViewTime) {
      res.status(403).json({ success: false, error: 'Time module access required' });
      return;
    }

    try {
      res.json({ success: true, data: await listEntityConfig() });
    } catch (error) {
      log.error('time', 'getEntityConfig failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load entity config' });
    }
  },

  async getProfiles(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }

    // Spec §7: /admin/profiles requires canManageProfiles. The response carries
    // isPaidHourly and the rate row's roleName and expectedWeeklyHours, none of
    // which appear in any general column list in services/capabilities.ts.
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Profile management access required' });
      return;
    }

    // A missing asOf defaults to today. A present-but-invalid one is a 400:
    // silently substituting a different date on a rate read would hand the
    // caller today's rates while they believe they asked for a historical date.
    let asOf: string;
    if (req.query.asOf === undefined) {
      asOf = today();
    } else {
      const parsed = parseLocalDateParam(req.query.asOf);
      if (parsed === null) {
        res.status(400).json({
          success: false,
          error: 'asOf must be a valid calendar date formatted YYYY-MM-DD',
        });
        return;
      }
      asOf = parsed;
    }

    try {
      const profiles = await listProfiles(asOf, { includeCost: capabilities.canViewCost });
      res.json({ success: true, data: profiles });
    } catch (error) {
      log.error('time', 'getProfiles failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load profiles' });
    }
  },

  async getAssignableUsers(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    // Gated the same as the other admin reads on this controller: this is the
    // new-profile dropdown's user directory, not a general-purpose user list.
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Profile management access required' });
      return;
    }

    try {
      res.json({ success: true, data: await listAssignableUsers() });
    } catch (error) {
      log.error('time', 'getAssignableUsers failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load users' });
    }
  },

  async createCategory(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Reference data management access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      const input = validateCategoryCreate(req.body);
      const existing = await listCategories();
      if (isCodeTaken(input.code, existing)) {
        res.status(409).json({ success: false, error: `code "${input.code}" already exists` });
        return;
      }
      res.status(201).json({ success: true, data: await createCategory(input, actorUserId) });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'createCategory failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async updateCategory(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Reference data management access required' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      const patch = validateCategoryUpdate(req.body);
      res.json({ success: true, data: await updateCategory(id, patch, actorUserId) });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'updateCategory failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async setEntityBillability(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Reference data management access required' });
      return;
    }
    const clientRecordId = Number(req.params.clientRecordId);
    if (!Number.isInteger(clientRecordId) || clientRecordId <= 0) {
      res.status(400).json({ success: false, error: 'clientRecordId must be a positive integer' });
      return;
    }
    const { defaultBillable } = req.body as { defaultBillable?: unknown };
    if (typeof defaultBillable !== 'boolean') {
      res.status(400).json({ success: false, error: 'defaultBillable must be a boolean' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      await setEntityBillability(clientRecordId, defaultBillable, actorUserId);
      res.json({ success: true, data: { clientRecordId, defaultBillable } });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'setEntityBillability failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async createProfile(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Profile management access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      const input = validateProfileCreate(req.body);
      res.status(201).json({ success: true, data: await createProfile(input, actorUserId) });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'createProfile failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async updateProfile(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles) {
      res.status(403).json({ success: false, error: 'Profile management access required' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      const patch = validateProfileUpdate(req.body);
      res.json({ success: true, data: await updateProfile(id, patch, actorUserId) });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'updateProfile failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async listRates(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    // Both checked, not just canManageProfiles: this returns full
    // TimeProfileRate rows including costRate and billableRate, and spec §2
    // anticipates a tier that manages profiles without seeing cost rates.
    if (!capabilities.canManageProfiles || !capabilities.canViewCost) {
      res.status(403).json({ success: false, error: 'Rate access required' });
      return;
    }
    const profileId = Number(req.params.id);
    if (!Number.isInteger(profileId) || profileId <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }

    try {
      res.json({ success: true, data: await listRates(profileId) });
    } catch (error) {
      log.error('time', 'listRates failed:', error);
      res.status(500).json({ success: false, error: 'Failed to load rates' });
    }
  },

  async addRate(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles || !capabilities.canViewCost) {
      res.status(403).json({ success: false, error: 'Rate access required' });
      return;
    }
    const profileId = Number(req.params.id);
    if (!Number.isInteger(profileId) || profileId <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      const input = validateRateCreate(req.body);
      res.status(201).json({ success: true, data: await addRate(profileId, input, actorUserId) });
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'addRate failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async deleteRate(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canManageProfiles || !capabilities.canViewCost) {
      res.status(403).json({ success: false, error: 'Rate access required' });
      return;
    }
    const profileId = Number(req.params.id);
    if (!Number.isInteger(profileId) || profileId <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }
    const rateId = Number(req.params.rateId);
    if (!Number.isInteger(rateId) || rateId <= 0) {
      res.status(400).json({ success: false, error: 'rateId must be a positive integer' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    try {
      await deleteRate(profileId, rateId, actorUserId);
      res.status(204).send();
    } catch (error) {
      const { status, error: message } = classifyWriteError(error);
      if (status >= 500) log.error('time', 'deleteRate failed:', error);
      res.status(status).json({ success: false, error: message });
    }
  },

  async setOwnTimezone(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      const body = req.body as { timezone?: unknown } | undefined;
      if (typeof body?.timezone !== 'string' || body.timezone.trim() === '') {
        res.status(400).json({ success: false, error: 'timezone must be a non-empty string' });
        return;
      }
      // No capability beyond module access, and no id in the path: the profile is
      // resolved from the session, so this can only ever change the caller's own.
      const actorUserId = Number(req.user?.id);
      res.json({
        success: true,
        data: await updateOwnTimezone(actorUserId, body.timezone.trim(), actorUserId),
      });
    } catch (error) {
      sendWriteError(res, 'setOwnTimezone', error);
    }
  },

  async getEntries(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const userId = Number(req.user?.id);

    try {
      // An explicit profileId views someone else's day — all time is visible
      // (TE-03, AC-6) — and then the date is required, because the server has no
      // business guessing which day of another member's week was meant. Without
      // it, the caller's own profile answers both questions.
      const requestedProfileId =
        req.query.profileId === undefined ? null : Number(req.query.profileId);
      if (
        requestedProfileId !== null &&
        (!Number.isInteger(requestedProfileId) || requestedProfileId <= 0)
      ) {
        res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
        return;
      }

      let date = req.query.date === undefined ? null : parseLocalDateParam(req.query.date);
      if (req.query.date !== undefined && date === null) {
        res.status(400).json({ success: false, error: 'date must be a real date as YYYY-MM-DD' });
        return;
      }

      // The caller's profile is resolved ONLY when the request leaves something
      // unanswered: whose day to read, or which day. When the client supplies
      // both — every call after the first, because the first response tells it
      // its own profile id and the date it was given — this lookup is skipped and
      // `readDay` resolves the ownership half of `canEdit` inside its own query.
      //
      // That is worth doing because latency in this deployment is round-trip
      // COUNT, not query cost: measured through the Cloud SQL proxy, `SELECT 1`
      // takes the same ~200ms as the heaviest read in the module. Removing one
      // trip from the most frequent request is the whole saving.
      let targetProfileId = requestedProfileId;

      if (targetProfileId === null || date === null) {
        const own = await resolveOwnDailyContext(userId);
        if (own === null) {
          // Nothing honest to fall back to. Without a profile there is no
          // timezone to derive today from, and no own day to read.
          res.status(409).json({
            success: false,
            error:
              'You do not have a time profile yet. An admin can create one under ' +
              'Time Tracking > Profiles.',
          });
          return;
        }
        targetProfileId = targetProfileId ?? own.profileId;
        date = date ?? own.today;
      }

      const data = await readDay(targetProfileId, date, {
        includeCost: capabilities.canViewCost,
        canEditOthers: capabilities.canEditOthersTime,
        ownUserId: userId,
      });
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'getEntries', error, 'Failed to load your time entries');
    }
  },

  async getRecentCombos(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const userId = Number(req.user?.id);

    try {
      // An empty list rather than an error: the entry form's pinned shortcuts
      // are a convenience, and a member with no profile has a bigger problem
      // that GET /entries already reports.
      const own = await resolveOwnDailyContext(userId);
      if (own === null) {
        res.json({ success: true, data: [] });
        return;
      }

      res.json({ success: true, data: await listRecentCombos(own.profileId, own.today) });
    } catch (error) {
      sendWriteError(res, 'getRecentCombos', error, 'Failed to load recent selections');
    }
  },

  async createEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);

    try {
      const input = validateEntryCreate(req.body);
      res.status(201).json({
        success: true,
        data: await createEntryService(input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'createEntry', error);
    }
  },

  async updateEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const patch = validateEntryUpdate(req.body);
      res.json({
        success: true,
        data: await updateEntryService(entryId, patch, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'updateEntry', error);
    }
  },

  async deleteEntry(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      await deleteEntryService(entryId, actorUserId, capabilities);
      res.status(204).end();
    } catch (error) {
      sendWriteError(res, 'deleteEntry', error);
    }
  },

  async setBillabilityOverride(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    if (!capabilities.canOverrideBillability) {
      res.status(403).json({ success: false, error: 'Billability override access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const input = validateOverride(req.body);
      res.json({
        success: true,
        data: await setBillabilityOverrideService(entryId, input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'setBillabilityOverride', error);
    }
  },

  async clearBillabilityOverride(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    if (!capabilities.canOverrideBillability) {
      res.status(403).json({ success: false, error: 'Billability override access required' });
      return;
    }
    const actorUserId = Number(req.user?.id);
    const entryId = Number(req.params.id);
    if (!Number.isInteger(entryId) || entryId <= 0) {
      res.status(400).json({ success: false, error: 'entry id must be a positive integer' });
      return;
    }

    try {
      const input = validateClear(req.body);
      res.json({
        success: true,
        data: await clearBillabilityOverrideService(entryId, input, actorUserId, capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'clearBillabilityOverride', error);
    }
  },

  async getTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      res.json({ success: true, data: await readTimer(Number(req.user?.id)) });
    } catch (error) {
      sendWriteError(res, 'getTimer', error, 'Failed to load the running timer');
    }
  },

  async startTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      const input = validateTimerStart(req.body);
      res.status(201).json({
        success: true,
        data: await startTimerService(input, Number(req.user?.id)),
      });
    } catch (error) {
      sendWriteError(res, 'startTimer', error);
    }
  },

  async stopTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      const input = validateTimerStop(req.body);
      res.json({
        success: true,
        data: await stopTimerService(input, Number(req.user?.id), capabilities),
      });
    } catch (error) {
      sendWriteError(res, 'stopTimer', error);
    }
  },

  /** Pause and resume take no body — the timer is identified by the session and
   *  there is nothing to choose — so neither has a validator. */
  async pauseTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      res.json({ success: true, data: await pauseTimerService(Number(req.user?.id)) });
    } catch (error) {
      sendWriteError(res, 'pauseTimer', error);
    }
  },

  async resumeTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      res.json({ success: true, data: await resumeTimerService(Number(req.user?.id)) });
    } catch (error) {
      sendWriteError(res, 'resumeTimer', error);
    }
  },

  async discardTimer(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      await discardTimerService(Number(req.user?.id));
      res.status(204).end();
    } catch (error) {
      sendWriteError(res, 'discardTimer', error);
    }
  },

  async getOutstandingWeeks(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    // Its own capability, not canViewTime: the submission dashboard shows
    // every profile's status, which is a different audience than "may log
    // and view your own time".
    if (!capabilities.canViewSubmissions) {
      res.status(403).json({ success: false, error: 'Submission dashboard access required' });
      return;
    }

    const from = parseLocalDateParam(req.query.from);
    if (from === null) {
      res.status(400).json({ success: false, error: 'from must be a real date as YYYY-MM-DD' });
      return;
    }
    const to = parseLocalDateParam(req.query.to);
    if (to === null) {
      res.status(400).json({ success: false, error: 'to must be a real date as YYYY-MM-DD' });
      return;
    }
    if (from > to) {
      res.status(400).json({ success: false, error: 'from must not be after to' });
      return;
    }

    // listOutstandingWeeks materialises active profiles x every Monday in the
    // range (see its own doc comment) — a FIXED-cost query per week, but an
    // unbounded range still multiplies that fixed cost by however many weeks
    // the caller names. 371 days (53 weeks) is chosen as the cap: a rolling
    // year of dashboard history plus a week of buffer is generous for any
    // real submission-status view, while refusing an accidental request for
    // a decade's worth of weeks across ~29 profiles.
    const MAX_RANGE_DAYS = 371;
    const spanDays = Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
    );
    if (spanDays > MAX_RANGE_DAYS) {
      res.status(400).json({
        success: false,
        error:
          `the range from ${from} to ${to} spans ${spanDays} days; ` +
          `it may not exceed ${MAX_RANGE_DAYS} days`,
      });
      return;
    }

    try {
      const data = await listOutstandingWeeks(
        { from, to },
        { includeCost: capabilities.canViewCost },
      );
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'getOutstandingWeeks', error, 'Failed to load outstanding weeks');
    }
  },

  async getWeek(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const userId = Number(req.user?.id);

    const weekStart = parseLocalDateParam(req.params.weekStart);
    if (weekStart === null) {
      res
        .status(400)
        .json({ success: false, error: 'weekStart must be a real date as YYYY-MM-DD' });
      return;
    }
    // TS-01: weeks run Monday-Sunday. A caller asking for a non-Monday has a
    // bug — silently snapping to the containing week (weekStartFor's own
    // rule, reused rather than re-derived) would hide that bug instead of
    // surfacing it.
    if (weekStartFor(weekStart) !== weekStart) {
      res.status(400).json({
        success: false,
        error: `weekStart must be a Monday; ${weekStart} is not the start of its week`,
      });
      return;
    }

    // An explicit profileId views someone else's week — all time is visible
    // (TE-03, AC-6) — otherwise the caller's own profile answers it.
    const requestedProfileId =
      req.query.profileId === undefined ? null : Number(req.query.profileId);
    if (
      requestedProfileId !== null &&
      (!Number.isInteger(requestedProfileId) || requestedProfileId <= 0)
    ) {
      res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
      return;
    }

    try {
      let targetProfileId = requestedProfileId;
      if (targetProfileId === null) {
        const own = await resolveOwnDailyContext(userId);
        if (own === null) {
          // Same wording as GET /entries: one explanation for "no profile",
          // not two different ones depending on which screen hit it.
          res.status(409).json({
            success: false,
            error:
              'You do not have a time profile yet. An admin can create one under ' +
              'Time Tracking > Profiles.',
          });
          return;
        }
        targetProfileId = own.profileId;
      }

      const data = await readWeek(targetProfileId, weekStart, {
        includeCost: capabilities.canViewCost,
        canEditOthers: capabilities.canEditOthersTime,
        ownUserId: userId,
      });
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'getWeek', error, 'Failed to load this week');
    }
  },

  async submitWeek(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const actorUserId = Number(req.user?.id);

    const weekStart = parseLocalDateParam(req.params.weekStart);
    if (weekStart === null) {
      res
        .status(400)
        .json({ success: false, error: 'weekStart must be a real date as YYYY-MM-DD' });
      return;
    }
    if (weekStartFor(weekStart) !== weekStart) {
      res.status(400).json({
        success: false,
        error: `weekStart must be a Monday; ${weekStart} is not the start of its week`,
      });
      return;
    }

    try {
      // Own week only — submitWeek resolves the profile from the session, so
      // there is no profileId to accept or validate here.
      const data = await submitWeekService(weekStart, actorUserId, capabilities);
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'submitWeek', error);
    }
  },

  /**
   * Force-submit ANOTHER profile's week (admin override). Distinct from
   * `submitWeek`, which resolves the profile from the session — this route
   * names the target profile in the body, so it needs a capability check of
   * its own rather than reusing `requireCapabilities`' bare module-access
   * floor.
   */
  async forceSubmitWeek(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canEditOthersTime) {
      res.status(403).json({ success: false, error: 'Access to edit others’ time required' });
      return;
    }

    const weekStart = parseLocalDateParam(req.params.weekStart);
    if (weekStart === null) {
      res
        .status(400)
        .json({ success: false, error: 'weekStart must be a real date as YYYY-MM-DD' });
      return;
    }
    if (weekStartFor(weekStart) !== weekStart) {
      res.status(400).json({
        success: false,
        error: `weekStart must be a Monday; ${weekStart} is not the start of its week`,
      });
      return;
    }

    const body = req.body as { profileId?: unknown; reason?: unknown } | undefined;
    const profileId = Number(body?.profileId);
    if (!Number.isInteger(profileId) || profileId <= 0) {
      res.status(400).json({ success: false, error: 'profileId must be a positive integer' });
      return;
    }
    // Only the shape is checked here, matching `reopenWeek` — the service's
    // own `validateClear` owns the length bound.
    if (typeof body?.reason !== 'string' || body.reason.trim() === '') {
      res.status(400).json({ success: false, error: 'reason must be a non-empty string' });
      return;
    }
    const actorUserId = Number(req.user?.id);

    try {
      const input: ForceSubmitWeekInput = { profileId, reason: body.reason };
      const data = await forceSubmitWeekService(profileId, weekStart, input, actorUserId, capabilities);
      res.json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'forceSubmitWeek', error);
    }
  },

  async reopenWeek(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canLockPayment) {
      res.status(403).json({ success: false, error: 'Payment lock access required' });
      return;
    }
    const timesheetWeekId = Number(req.params.id);
    if (!Number.isInteger(timesheetWeekId) || timesheetWeekId <= 0) {
      res.status(400).json({ success: false, error: 'id must be a positive integer' });
      return;
    }
    // Only the shape is checked here — non-empty string. The service's own
    // validateClear (reused from Phase 2's billability-clear reason) owns the
    // length bound, so it is not duplicated at this layer.
    const body = req.body as { reason?: unknown } | undefined;
    if (typeof body?.reason !== 'string' || body.reason.trim() === '') {
      res.status(400).json({ success: false, error: 'reason must be a non-empty string' });
      return;
    }
    const actorUserId = Number(req.user?.id);

    try {
      const input: WeekReopenInput = { reason: body.reason };
      await reopenWeekService(timesheetWeekId, input, actorUserId);
      res.status(204).end();
    } catch (error) {
      sendWriteError(res, 'reopenWeek', error);
    }
  },

  async createPaymentBatch(req: Request, res: Response): Promise<void> {
    const capabilities = req.timeCapabilities;
    if (!capabilities) {
      res.status(500).json({ success: false, error: 'Capabilities not resolved' });
      return;
    }
    if (!capabilities.canLockPayment) {
      res.status(403).json({ success: false, error: 'Payment lock access required' });
      return;
    }

    const body = req.body as { periodStart?: unknown; periodEnd?: unknown } | undefined;
    const periodStart = parseLocalDateParam(body?.periodStart);
    if (periodStart === null) {
      res
        .status(400)
        .json({ success: false, error: 'periodStart must be a real date as YYYY-MM-DD' });
      return;
    }
    const periodEnd = parseLocalDateParam(body?.periodEnd);
    if (periodEnd === null) {
      res
        .status(400)
        .json({ success: false, error: 'periodEnd must be a real date as YYYY-MM-DD' });
      return;
    }
    // The service validates this too, but a 400 from the route is a better
    // answer than a 500-shaped surprise from a transaction that never opens.
    if (periodStart > periodEnd) {
      res.status(400).json({ success: false, error: 'periodStart must not be after periodEnd' });
      return;
    }
    const actorUserId = Number(req.user?.id);

    try {
      const input: PaymentBatchInput = { periodStart, periodEnd };
      // Locks the weeks against further editing — what was locked (batch id,
      // week count, hours and cost) is exactly what createPaymentBatch returns.
      const data = await createPaymentBatchService(input, actorUserId);
      res.status(201).json({ success: true, data });
    } catch (error) {
      sendWriteError(res, 'createPaymentBatch', error);
    }
  },

  async getReport(req: Request, res: Response): Promise<void> {
    const resolved = resolveReportRequest(req, res);
    if (!resolved) return;

    try {
      res.json({ success: true, data: await buildReport(resolved) });
    } catch (error) {
      if (error instanceof ReportTooLargeError) {
        res.status(400).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof PaymentBatchNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      sendWriteError(res, 'getReport', error, 'Failed to run the report');
    }
  },

  /**
   * The same report as `getReport`, serialized as CSV.
   *
   * Buffered, not streamed (parent spec §6.5 / #832): CSV is allowed a wider
   * date range and a higher row cap than the screen so the imported Harvest
   * history (~38,799 rows, 2025–2026) can download. Over the CSV cap the
   * request is still refused rather than truncated. `Content-Length` is set
   * from the buffer so the browser can show real progress.
   */
  async getReportCsv(req: Request, res: Response): Promise<void> {
    const resolved = resolveReportRequest(req, res, true);
    if (!resolved) return;

    try {
      const report = await buildReport(resolved, reportRowCap(true));
      // `report.columns` is the granted list, so a column this caller was
      // never given cannot appear in the header or in a row.
      const csv = toCsv(report.columns, report.rows, report.totals);
      const body = Buffer.from(csv, 'utf8');
      res.setHeader('Content-Type', CSV_CONTENT_TYPE);
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(resolved)}"`);
      res.status(200).send(body);
    } catch (error) {
      if (error instanceof ReportTooLargeError) {
        res.status(400).json({ success: false, error: error.message });
        return;
      }
      if (error instanceof PaymentBatchNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      sendWriteError(res, 'getReportCsv', error, 'Failed to export the report');
    }
  },

  /**
   * Everything the Reports filter bar needs, in one request.
   *
   * `canViewTime` only: the payload's shape already narrows itself — `members`
   * comes back empty unless the caller holds `canManageProfiles`, and
   * `capabilities` is what the screen uses to decide which views to offer at
   * all. Nothing here is cost data.
   */
  async getReportFilterOptions(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    try {
      res.json({ success: true, data: await readReportFilterOptions(capabilities) });
    } catch (error) {
      sendWriteError(res, 'getReportFilterOptions', error, 'Failed to load report filters');
    }
  },

  async listPaymentBatches(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    // Its own capability: the batch list is payment information, not team time.
    if (!capabilities.canLockPayment) {
      res.status(403).json({ success: false, error: 'Payment access required' });
      return;
    }

    try {
      res.json({ success: true, data: await listPaymentBatchesService() });
    } catch (error) {
      sendWriteError(res, 'listPaymentBatches', error, 'Failed to load payment batches');
    }
  },

  /**
   * One batch's bills, in QuickBooks Online's import format.
   *
   * `canLockPayment` AND `canViewCost`, the same pair the payment-prep view
   * requires: the file is nothing but payment amounts.
   */
  async getPaymentBatchQboCsv(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    if (!capabilities.canLockPayment || !capabilities.canViewCost) {
      res.status(403).json({ success: false, error: 'Payment access required' });
      return;
    }
    const batchId = optionalPositiveInt(req.params.id);
    if (batchId === undefined || batchId === null) {
      res.status(400).json({ success: false, error: 'batch id must be a positive integer' });
      return;
    }

    try {
      const body = Buffer.from(await buildQboBillsCsv(batchId), 'utf8');
      res.setHeader('Content-Type', CSV_CONTENT_TYPE);
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader('Content-Disposition', `attachment; filename="qbo-bills-batch-${batchId}.csv"`);
      res.status(200).send(body);
    } catch (error) {
      if (error instanceof PaymentBatchNotFoundError) {
        res.status(404).json({ success: false, error: error.message });
        return;
      }
      sendWriteError(res, 'getPaymentBatchQboCsv', error, 'Failed to export the QBO bills');
    }
  },

  async getCalendarStatus(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    const grant = req.session.timeCalendar;
    const status: CalendarStatus = {
      // A non-empty token, not merely a string. Between connect and callback
      // the session holds a nonce and no token, and that must read as
      // disconnected or the panel offers no way to finish connecting.
      connected: typeof grant?.accessToken === 'string' && grant.accessToken.length > 0,
      expiresAtUtc: grant?.expiryDate ? new Date(grant.expiryDate).toISOString() : null,
    };
    res.json({ success: true, data: status });
  },

  async connectCalendar(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    // The nonce is stored before the redirect and checked on return (I2).
    const state = newState();
    // Seeded with only the nonce: there is no token until the callback
    // completes, and `accessToken` is optional precisely so this state is
    // representable without a placeholder that looks like a real token.
    req.session.timeCalendar = { ...(req.session.timeCalendar ?? {}), state };
    res.redirect(buildConsentUrl(state));
  },

  /**
   * Google's redirect target. Mounted OUTSIDE the `/time` permission gate
   * (see `routes/index.ts`) and touches NO session on purpose.
   *
   * Google's redirect back from consent is a cross-site top-level navigation,
   * and the session cookie is `SameSite=Strict` in production, so this
   * request arrives with no session — a permission check or a session read
   * here could only ever fail or see nothing. Instead this serves a tiny,
   * dependency-free HTML page that reads `code` and `state` from its OWN
   * `window.location.search` (never server-interpolated — a query value
   * templated into HTML/JS here would be an XSS hole) and immediately POSTs
   * them to `/api/time/calendar/complete` with `credentials: 'include'`. That
   * request is same-site, so the Strict cookie IS sent, and
   * `completeCalendarConnection` does the session work this handler used to
   * do: the nonce check, the permission check, and the token exchange.
   */
  async calendarCallback(req: Request, res: Response): Promise<void> {
    // `env.CORS_ORIGIN` is trusted server configuration, not a request value —
    // it is interpolated into this page the same way `routes/auth.ts` already
    // returns the user to the client after the login callback. This is NOT the
    // XSS surface the earlier ruling avoided: that ruling was about never
    // templating REQUEST values (`code`, `state`) into the page, which this
    // still does not do — both are read client-side from `window.location.search`.
    const clientOrigin = env.CORS_ORIGIN;
    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Connecting Google Calendar…</title></head>
<body>
<p id="message">Connecting your Google Calendar…</p>
<p><a id="back-link" href="${clientOrigin}/time/daily" style="display:none">Back to the Daily Log</a></p>
<script>
(function () {
  var params = new URLSearchParams(window.location.search);
  var code = params.get('code');
  var state = params.get('state');
  var messageEl = document.getElementById('message');
  var linkEl = document.getElementById('back-link');

  function fail(text) {
    messageEl.textContent = text;
    linkEl.style.display = '';
  }

  if (!code || !state) {
    fail('Google did not return the expected information. Start again from the Daily Log.');
    return;
  }

  fetch('/api/time/calendar/complete', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code, state: state }),
  }).then(function (response) {
    if (!response.ok) {
      fail('Could not complete the Google connection. Start again from the Daily Log.');
      return;
    }
    window.location.replace('${clientOrigin}/time/daily?calendar=connected');
  }).catch(function () {
    fail('Could not complete the Google connection. Start again from the Daily Log.');
  });
})();
</script>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html');
    // F5: defence in depth. The code in this URL is single-use and already
    // consumed by the time a human could act on it, but the page still must
    // not be cached or leaked via a Referer header.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(200).send(html);
  },

  /**
   * The same-site follow-up to `calendarCallback` (design: SameSite=Strict).
   *
   * Everything the callback used to do lives here instead, because this
   * request — a same-site fetch from the page the callback served — DOES
   * carry the session cookie even under `SameSite=Strict` in production.
   */
  async completeCalendarConnection(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    const body = req.body as { code?: unknown; state?: unknown } | undefined;
    const code = typeof body?.code === 'string' ? body.code : null;
    const actual = typeof body?.state === 'string' ? body.state : undefined;
    if (code === null) {
      res.status(400).json({ success: false, error: 'code must be a string' });
      return;
    }
    if (actual === undefined) {
      res.status(400).json({ success: false, error: 'state must be a string' });
      return;
    }

    const expected = req.session.timeCalendar?.state;
    // Cleared whether the check passes or fails, so a nonce is never reusable.
    if (req.session.timeCalendar) delete req.session.timeCalendar.state;

    if (!statesMatch(expected, actual)) {
      res
        .status(400)
        .json({
          success: false,
          error: 'Calendar connection could not be verified. Start again from the Daily Log.',
        });
      return;
    }

    try {
      const tokens = await exchangeCode(code);
      req.session.timeCalendar = tokens;
      res.json({ success: true });
    } catch (error) {
      // Never log the error object wholesale — a token exchange failure can
      // carry the code and the client secret in its response body.
      log.error('time', 'calendar token exchange failed');
      res.status(502).json({ success: false, error: 'Could not complete the Google connection' });
    }
  },

  async disconnectCalendar(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;
    delete req.session.timeCalendar;
    res.status(204).send();
  },

  /**
   * The day's importable events.
   *
   * THREE calls with NO overlap: a connection is acquired to read the profile
   * (for its timezone) and released before Google is ever called, Google is
   * called holding no connection, and `suggestDefaults` acquires and releases
   * its own for the grouped title-default query. Previously the same three
   * calls held one pool connection across the whole span, including the
   * Google round trip and a possible token refresh with no default timeout —
   * with `connectionLimit: 5` in production, that starves the pool for the
   * entire application, not just this module (see `services/calendarEvents.ts`).
   *
   * The Google window is deliberately a day wider on each side than the day
   * being shown — `toDrafts` selects the local day from the results using the
   * module's tested `localDateIn`, rather than this handler computing a
   * local-date-to-UTC window and becoming a sixth date substrate (design I1).
   */
  async getCalendarEvents(req: Request, res: Response): Promise<void> {
    const capabilities = requireCapabilities(req, res);
    if (!capabilities) return;

    const date = parseLocalDateParam(req.query.date);
    if (date === null) {
      res.status(400).json({ success: false, error: 'date must be a real date as YYYY-MM-DD' });
      return;
    }

    const grant = req.session.timeCalendar;
    if (!grant?.accessToken) {
      res.status(409).json({ success: false, error: 'Google Calendar is not connected' });
      return;
    }

    // Rebuilt rather than passed straight through: narrowing `grant.accessToken`
    // above narrows that one property access, not the whole `grant` object, so
    // `authorizedClient` (which requires a non-optional `accessToken`) needs an
    // object TypeScript can see is fully formed.
    const tokens: CalendarTokens = {
      accessToken: grant.accessToken,
      ...(grant.refreshToken ? { refreshToken: grant.refreshToken } : {}),
      ...(grant.expiryDate ? { expiryDate: grant.expiryDate } : {}),
    };

    try {
      const events = await getCalendarEventsForUser(Number(req.user?.id), date, tokens);
      if (events === null) {
        res.status(409).json({ success: false, error: 'You do not have a time profile yet' });
        return;
      }
      res.json({ success: true, data: events });
    } catch (error) {
      // I5: a calendar failure is not an entry failure. The Daily Log keeps
      // working; only the panel reports the problem.
      log.error('time', 'calendar events failed');
      res
        .status(502)
        .json({ success: false, error: 'Could not read your Google Calendar. Try reconnecting.' });
    }
  },
};
