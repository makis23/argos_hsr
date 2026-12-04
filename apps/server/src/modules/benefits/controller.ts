// apps/server/src/modules/benefits/controller.ts
import type { Request, Response } from 'express';
import type { ReportRow } from '@argos/types';
import { argosPool } from '../../config/database';
import { validateMemberContext } from './services/memberContext';
import {
  listCoachOptions,
  listMemberContexts,
  readMemberContext,
  writeMemberContext,
} from './services/memberContextRepo';
import { listExceptions } from './services/exceptionsRepo';
import { readProfileLedger, readRosterBalances, readRosterLedger } from './services/balancesRepo';
import {
  BALANCE_EXPORT_COLUMNS,
  LEDGER_EXPORT_COLUMNS,
  exportFilename,
  toBalanceExportRows,
  toLedgerExportRows,
} from './services/balancesExport';
import { summariseExceptions } from './services/exceptionSummary';
import { runCascadeQueue } from './services/cascadeRunner';
import {
  AlreadyDecidedError,
  approveRequest,
  declineRequest,
  readDeclinedForWeek,
  readPendingApprovals,
} from './services/negativeApprovalsRepo';
import { listFloatingUsage, readFloatingPolicy } from './services/floatingRepo';
import {
  PolicyAppliedError,
  PolicyValidationError,
  createPolicyVersion,
  listPolicyVersions,
  readPolicyVersion,
  replacePolicyVersion,
} from './services/policyAdminRepo';
import { checkWriteShape } from './services/policyAdminValidation';
import { readMySummary } from './services/individualViewRepo';
import { ConflictError } from '../time/services/writeErrors';
// The CSV serializer is the time module's, imported rather than copied: it
// carries the UTF-8 BOM Excel needs and neutralises the formula leads that
// make a typed adjustment reason executable on open. A second copy of
// escaping logic that exists to stop that is the wrong kind of duplication.
import { CSV_CONTENT_TYPE, toCsv } from '../time/services/csv';
import { today } from '../time/localToday';
import { MAX_AUDIT_REASON_LENGTH } from '../time/services/audit';
import { log } from '../../utils/log';

/**
 * Benefits admin endpoints (MD-02, MD-04, MD-05, MD-08, PM-03).
 *
 * Every handler checks a named capability rather than an admin flag, so
 * introducing the real four-role model of §18 is a change in
 * `permissionMap.ts` alone.
 */

function requireCapability(
  req: Request,
  res: Response,
  capability: 'canViewBenefitsAdmin' | 'canManageMemberContext' | 'canManagePolicy',
): boolean {
  const capabilities = req.benefitsCapabilities;

  if (!capabilities) {
    res.status(500).json({ success: false, error: 'Capabilities not resolved' });
    return false;
  }
  if (!capabilities[capability]) {
    res.status(403).json({ success: false, error: 'Benefits administration access required' });
    return false;
  }

  return true;
}

/**
 * The export's one query parameter.
 *
 * Absent, and anything other than `true`, means active only — the roster the
 * screen shows. Widening the export is the deliberate act, so it takes the
 * explicit value.
 */
function parseIncludeInactive(req: Request): boolean {
  return req.query.includeInactive === 'true';
}

/**
 * A CSV response.
 *
 * `Content-Length` from the buffer so the browser can show real progress, and
 * the filename quoted in `Content-Disposition` — the same shape the time
 * module's report export uses, since a second convention for the same header
 * would only be a second thing to get wrong.
 */
function sendCsv(res: Response, columns: string[], rows: ReportRow[], filename: string): void {
  const body = Buffer.from(toCsv(columns, rows), 'utf8');

  res.setHeader('Content-Type', CSV_CONTENT_TYPE);
  res.setHeader('Content-Length', String(body.byteLength));
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send(body);
}

function parseProfileId(req: Request, res: Response): number | null {
  const profileId = Number(req.params.profileId);

  if (!Number.isInteger(profileId) || profileId < 1) {
    res.status(400).json({ success: false, error: 'Invalid profile id' });
    return null;
  }

  return profileId;
}

/** A positive integer path id, or a 400. Mirrors `parseProfileId`. */
function parsePolicyId(req: Request, res: Response): number | null {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ success: false, error: 'Invalid policy version id' });
    return null;
  }

  return id;
}

/**
 * Turn a policy write failure into the right status.
 *
 * PolicyAppliedError is a 409, not a 400: the request was well formed and the
 * world disagreed with it. The client shows the two differently — a 400 marks
 * fields, a 409 says the version has been used and must be superseded.
 */
function respondToPolicyError(res: Response, error: unknown, action: string): void {
  if (error instanceof PolicyValidationError) {
    res.status(400).json({ success: false, error: error.message, errors: error.errors });
    return;
  }
  if (error instanceof PolicyAppliedError) {
    res.status(409).json({ success: false, error: error.message });
    return;
  }

  log.error('benefits', `failed to ${action} policy version:`, error);
  res.status(500).json({ success: false, error: `Failed to ${action} the policy version` });
}

export const benefitsController = {
  /**
   * Every policy version (PC-10).
   *
   * `canManagePolicy`, not the view capability: today they resolve to the same
   * admin flag, but PR-15 separates the benefits policy admin from the
   * time/finance admin and this is the route that should move.
   */
  async getPolicyVersions(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManagePolicy')) return;

    try {
      res.json({ success: true, data: await listPolicyVersions() });
    } catch (error) {
      log.error('benefits', 'failed to list policy versions:', error);
      res.status(500).json({ success: false, error: 'Failed to load policy versions' });
    }
  },

  /** One version with every child row — also what the create form prefills from. */
  async getPolicyVersion(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManagePolicy')) return;

    const id = parsePolicyId(req, res);
    if (id === null) return;

    try {
      const detail = await readPolicyVersion(id);
      if (detail === null) {
        res.status(404).json({ success: false, error: 'No such policy version' });
        return;
      }
      res.json({ success: true, data: detail });
    } catch (error) {
      log.error('benefits', 'failed to read policy version:', error);
      res.status(500).json({ success: false, error: 'Failed to load the policy version' });
    }
  },

  /**
   * Create an effective-dated version, cloned from an existing one (PC-04).
   *
   * The body is validated inside the transaction rather than here: the band
   * rule compares against the source version's rows, which have to be read on
   * the same connection that locks it.
   */
  async createPolicy(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManagePolicy')) return;

    // Shape first. The repository's validation takes a typed request and calls
    // .map on its arrays, so an unchecked body turns a malformed POST into a
    // TypeError and a 500 where the client deserves a 400.
    const shapeErrors = checkWriteShape(req.body);
    if (shapeErrors.length > 0) {
      res.status(400).json({
        success: false,
        error: 'The policy version is incomplete',
        errors: shapeErrors,
      });
      return;
    }

    try {
      const id = await createPolicyVersion(req.body, Number(req.user?.id));
      res.status(201).json({ success: true, data: { id } });
    } catch (error) {
      respondToPolicyError(res, error, 'create');
    }
  },

  /** Replace an unapplied version's contents (PC-07, PC-10). */
  async updatePolicy(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManagePolicy')) return;

    const id = parsePolicyId(req, res);
    if (id === null) return;

    const shapeErrors = checkWriteShape(req.body);
    if (shapeErrors.length > 0) {
      res.status(400).json({
        success: false,
        error: 'The policy version is incomplete',
        errors: shapeErrors,
      });
      return;
    }

    try {
      await replacePolicyVersion(id, req.body, Number(req.user?.id));
      res.json({ success: true, data: { id } });
    } catch (error) {
      respondToPolicyError(res, error, 'update');
    }
  },

  /** Every team member, with what is still missing before accrual can run. */
  async getMemberContexts(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    try {
      res.json({ success: true, data: await listMemberContexts() });
    } catch (error) {
      log.error('benefits', 'failed to list member contexts:', error);
      res.status(500).json({ success: false, error: 'Failed to load team members' });
    }
  },

  /** Candidate coaches. Active profiles only, excluding the member themselves. */
  async getCoachOptions(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    const exclude = req.query.excludeProfileId;
    const excludeProfileId = exclude === undefined ? undefined : Number(exclude);

    if (excludeProfileId !== undefined && !Number.isInteger(excludeProfileId)) {
      res.status(400).json({ success: false, error: 'Invalid profile id' });
      return;
    }

    try {
      res.json({ success: true, data: await listCoachOptions(excludeProfileId) });
    } catch (error) {
      log.error('benefits', 'failed to list coach options:', error);
      res.status(500).json({ success: false, error: 'Failed to load coaches' });
    }
  },

  /**
   * The exception queue (EQ-01, EQ-04, EQ-05).
   *
   * Everything the module is currently complaining about, blocking first.
   * Read-only: resolving an exception means fixing the underlying record — a
   * missing field, a pending approval, a queued cascade — so there is nothing
   * here to dismiss. EQ-04's "resolvable" is about the data, not the row.
   */
  async getExceptions(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    try {
      res.json({ success: true, data: summariseExceptions(await listExceptions()) });
    } catch (error) {
      log.error('benefits', 'failed to list exceptions:', error);
      res.status(500).json({ success: false, error: 'Failed to load exceptions' });
    }
  },

  /**
   * Every active team member's balance in every benefit (LG-05, EL-17, CP-07).
   *
   * Read-only, and the module's verification surface: balances are a sum over
   * the ledger rather than a stored figure, so this is the first place the
   * arithmetic becomes visible to a person rather than a query.
   */
  async getBalances(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    try {
      res.json({ success: true, data: await readRosterBalances() });
    } catch (error) {
      log.error('benefits', 'failed to read roster balances:', error);
      res.status(500).json({ success: false, error: 'Failed to load balances' });
    }
  },

  /**
   * One team member's ledger, behind a roster row (LG-06).
   *
   * A balance nobody can interrogate is a number to be taken on trust, which
   * is the position the legacy workbook left everyone in.
   */
  async getProfileLedger(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    const profileId = parseProfileId(req, res);
    if (profileId === null) return;

    try {
      res.json({ success: true, data: await readProfileLedger(profileId) });
    } catch (error) {
      log.error('benefits', 'failed to read profile ledger:', error);
      res.status(500).json({ success: false, error: 'Failed to load ledger' });
    }
  },

  /**
   * The roster's balances as CSV (LG-05).
   *
   * The same read the screen uses, so the file and the table cannot disagree
   * — the only difference is `includeInactive`, which the screen never asks
   * for and the export offers because a departed member's balance is exactly
   * what a final-pay question is about.
   */
  async exportBalancesCsv(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    const includeInactive = parseIncludeInactive(req);

    try {
      const rows = await readRosterBalances(includeInactive);
      sendCsv(res, BALANCE_EXPORT_COLUMNS, toBalanceExportRows(rows),
        exportFilename('balances', includeInactive, today()));
    } catch (error) {
      log.error('benefits', 'failed to export balances:', error);
      res.status(500).json({ success: false, error: 'Failed to export balances' });
    }
  },

  /**
   * Every transaction behind those balances, as CSV (LG-06).
   *
   * Buffered rather than streamed, the same call the time module's report
   * export makes: the ledger holds a few thousand rows at current volume, and
   * a buffer lets `Content-Length` be set so the browser shows real progress.
   * If the ledger ever outgrows that, streaming is the change — not a cap,
   * because a silently truncated ledger is worse than a slow one.
   */
  async exportLedgerCsv(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    const includeInactive = parseIncludeInactive(req);

    try {
      const rows = await readRosterLedger(includeInactive);
      sendCsv(res, LEDGER_EXPORT_COLUMNS, toLedgerExportRows(rows),
        exportFilename('ledger', includeInactive, today()));
    } catch (error) {
      log.error('benefits', 'failed to export ledger:', error);
      res.status(500).json({ success: false, error: 'Failed to export the ledger' });
    }
  },

  /**
   * Drain the correction cascade (CO-16).
   *
   * Manual for now, and deliberately so: the queue only fills on
   * resubmission, and running it by hand while the module is new means a
   * correction's effect is inspected rather than discovered. Attaching it to
   * a schedule is a one-line change once the corrections have been watched a
   * few times.
   *
   * Gated on canManageMemberContext rather than the view capability: this
   * posts ledger rows.
   */
  async runCascade(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManageMemberContext')) return;

    try {
      res.json({ success: true, data: await runCascadeQueue() });
    } catch (error) {
      log.error('benefits', 'cascade run failed:', error);
      res.status(500).json({ success: false, error: 'Cascade run failed' });
    }
  },

  /** Undecided negative-balance requests (NB-06). */
  async getPendingApprovals(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    try {
      res.json({ success: true, data: await readPendingApprovals() });
    } catch (error) {
      log.error('benefits', 'failed to list pending approvals:', error);
      res.status(500).json({ success: false, error: 'Failed to load approvals' });
    }
  },

  /**
   * Approve a negative-balance request (NB-06, NB-07).
   *
   * `canManageMemberContext` rather than the view capability: this changes a
   * balance, which is the same bar the cascade run is held to.
   */
  async approveNegativeBalance(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManageMemberContext')) return;

    const approvalId = Number(req.params.approvalId);
    if (!Number.isInteger(approvalId) || approvalId < 1) {
      res.status(400).json({ success: false, error: 'Invalid approval id' });
      return;
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    if (reason.trim() === '') {
      res.status(400).json({ success: false, error: 'A reason is required' });
      return;
    }
    if (reason.length > MAX_AUDIT_REASON_LENGTH) {
      res.status(400).json({
        success: false,
        error: `A reason may be at most ${MAX_AUDIT_REASON_LENGTH} characters`,
      });
      return;
    }

    try {
      await approveRequest(approvalId, reason, Number(req.user?.id));
      res.json({ success: true, data: await readPendingApprovals() });
    } catch (error) {
      if (error instanceof AlreadyDecidedError) {
        res.status(409).json({ success: false, error: 'This request was already decided' });
        return;
      }
      log.error('benefits', 'approve failed:', error);
      res.status(500).json({ success: false, error: 'Failed to approve the request' });
    }
  },

  /** Decline a negative-balance request (NB-12). */
  async declineNegativeBalance(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManageMemberContext')) return;

    const approvalId = Number(req.params.approvalId);
    if (!Number.isInteger(approvalId) || approvalId < 1) {
      res.status(400).json({ success: false, error: 'Invalid approval id' });
      return;
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    if (reason.trim() === '') {
      res.status(400).json({ success: false, error: 'A reason is required' });
      return;
    }
    if (reason.length > MAX_AUDIT_REASON_LENGTH) {
      res.status(400).json({
        success: false,
        error: `A reason may be at most ${MAX_AUDIT_REASON_LENGTH} characters`,
      });
      return;
    }

    try {
      await declineRequest(approvalId, reason, Number(req.user?.id));
      res.json({ success: true, data: await readPendingApprovals() });
    } catch (error) {
      if (error instanceof AlreadyDecidedError) {
        res.status(409).json({ success: false, error: 'This request was already decided' });
        return;
      }
      log.error('benefits', 'decline failed:', error);
      res.status(500).json({ success: false, error: 'Failed to decline the request' });
    }
  },

  /**
   * The caller's own declined requests for a week (NB-12).
   *
   * Deliberately NOT capability-gated: a team member must see their own
   * decline. The profile comes from the session, never from a parameter.
   */
  async getMyDeclinedApprovals(req: Request, res: Response): Promise<void> {
    const weekStart = String(req.query.weekStart ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
      res.status(400).json({ success: false, error: 'Invalid weekStart' });
      return;
    }

    try {
      res.json({
        success: true,
        data: await readDeclinedForWeek(Number(req.user?.id), weekStart),
      });
    } catch (error) {
      log.error('benefits', 'failed to read declined approvals:', error);
      res.status(500).json({ success: false, error: 'Failed to load declined approvals' });
    }
  },

  /**
   * The caller's own benefits view (§14, MV-01 to MV-10, HD-06).
   *
   * No capability check and no profile id in the request: the scope is the
   * session's own profile, the same shape as the declined-approvals notice
   * above. `resolveOwnProfile` throws `ConflictError` for a member with no
   * profile or an inactive one, which is a 409 with a sentence explaining what
   * to do rather than an empty view.
   */
  async getMySummary(req: Request, res: Response): Promise<void> {
    try {
      // `compact=1` omits the ledger for the Daily Log strip, which shows
      // balances only. Anything else, including its absence, is the full view.
      const compact = req.query.compact === '1';

      res.json({ success: true, data: await readMySummary(Number(req.user?.id), { compact }) });
    } catch (error) {
      if (error instanceof ConflictError) {
        res.status(409).json({ success: false, error: error.message });
        return;
      }
      log.error('benefits', 'failed to read individual summary:', error);
      res.status(500).json({ success: false, error: 'Failed to load your benefits' });
    }
  },

  /**
   * Floating holidays used and remaining, per team member (HD-06).
   *
   * The entitlement comes from the policy version in force, never from a
   * constant here — HD-04 holds five as a policy value, and a version that
   * changed it would otherwise be ignored.
   */
  async getFloatingHolidays(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canViewBenefitsAdmin')) return;

    const requested = req.query.benefitYear;
    const benefitYear = requested === undefined
      ? Number(today().slice(0, 4))
      : Number(requested);

    if (!Number.isInteger(benefitYear) || benefitYear < 2000 || benefitYear > 2100) {
      res.status(400).json({ success: false, error: 'Invalid benefit year' });
      return;
    }

    try {
      const connection = await argosPool.getConnection();
      try {
        // Resolved at the end of the benefit year, or today for the year in
        // progress — the version that actually governed the usage being shown.
        const onDate = `${benefitYear}-12-31` < today() ? `${benefitYear}-12-31` : today();
        const floatingPolicy = await readFloatingPolicy(connection, onDate);

        if (floatingPolicy === null) {
          res.status(409).json({
            success: false,
            error: `No policy version covers ${benefitYear}, so the entitlement is unknown`,
          });
          return;
        }

        res.json({
          success: true,
          data: {
            benefitYear,
            entitlement: floatingPolicy.entitlement,
            members: await listFloatingUsage(connection, benefitYear, floatingPolicy),
          },
        });
      } finally {
        connection.release();
      }
    } catch (error) {
      log.error('benefits', 'failed to list floating holidays:', error);
      res.status(500).json({ success: false, error: 'Failed to load floating holidays' });
    }
  },

  async updateMemberContext(req: Request, res: Response): Promise<void> {
    if (!requireCapability(req, res, 'canManageMemberContext')) return;

    const profileId = parseProfileId(req, res);
    if (profileId === null) return;

    // PM-03: the check is here, not in the dropdown. An API caller never sees
    // a select, and PC-09 matches jurisdiction floors on country and region
    // exactly — free text would silently fail to match and quietly deny
    // someone a statutory minimum rate.
    const validated = validateMemberContext(req.body, { profileId, today: today() });

    if (!validated.ok) {
      res.status(400).json({ success: false, error: 'Invalid values', errors: validated.errors });
      return;
    }

    try {
      const existing = await readMemberContext(profileId);
      if (!existing) {
        res.status(404).json({ success: false, error: 'No such team member' });
        return;
      }

      await writeMemberContext(profileId, validated.value);
      res.json({ success: true, data: await readMemberContext(profileId) });
    } catch (error) {
      log.error('benefits', 'failed to update member context:', error);
      res.status(500).json({ success: false, error: 'Failed to save' });
    }
  },
};
