// apps/server/src/modules/benefits/services/policyAdminRepo.ts
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  BenefitPolicyRateRow,
  BenefitPolicyVersionDetail,
  BenefitPolicyVersionSummary,
  BenefitPolicyWriteRequest,
  PolicyFieldError,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { writeAuditEvent } from '../../time/services/auditWriter';
import { driverDateToLocalDate } from './calendar';
import { validatePolicyWrite } from './policyAdminValidation';
import {
  toPolicyBenefitRow,
  toPolicyFloorRow,
  toPolicyRateRow,
  toPolicyVersionSummary,
} from './policyAdminMappers';

/**
 * Reading and writing benefit policy versions (PC-04, PC-07, PC-10).
 *
 * The module's only write path for policy. Before this, changing an accrual
 * rate meant hand-written SQL against the production database, which is the
 * position most of the MSCO findings were about.
 *
 * Every write is one transaction covering the version header and the COMPLETE
 * set of its children — 4 benefit rows, 16 rate rows, N jurisdiction floors.
 * Children are never patched. A version is therefore atomic: entirely present
 * or entirely absent, with no history of edits to replay in order to know what
 * it holds.
 */

/** A write targeted a version something has already applied (PC-07). */
export class PolicyAppliedError extends Error {}

/** A write failed its own rules; carries the per-field detail for the form. */
export class PolicyValidationError extends Error {
  constructor(
    message: string,
    readonly errors: PolicyFieldError[],
  ) {
    super(message);
    this.name = 'PolicyValidationError';
  }
}

/**
 * The version summary columns, shared by the list and the detail read.
 *
 * A function taking a literal clause rather than one constant edited by string
 * replacement: the clause is a fixed string chosen here, never built from
 * input, and the alternative — rewriting the ORDER BY and FROM of a template
 * at the call site — is the kind of query that breaks silently when someone
 * reformats it.
 */
function summarySql(clause: 'ORDER BY v.effective_from DESC' | 'WHERE v.id = ?'): string {
  return `
  SELECT v.id, v.effective_from, v.effective_to, v.note,
         (SELECT COUNT(*) FROM benefit_ledger_transaction t
           WHERE t.policy_version_id = v.id)            AS ledger_refs,
         (SELECT COUNT(*) FROM benefit_weekly_tier w
           WHERE w.policy_version_id = v.id)            AS tier_refs,
         (SELECT COUNT(*) FROM benefit_policy_benefit b
           WHERE b.policy_version_id = v.id)            AS benefit_rows,
         (SELECT COUNT(*) FROM benefit_policy_rate r
           WHERE r.policy_version_id = v.id)            AS rate_rows,
         (SELECT COUNT(*) FROM benefit_jurisdiction_floor f
           WHERE f.policy_version_id = v.id)            AS floor_rows
    FROM benefit_policy_version v
   ${clause}`;
}

/** Every policy version, newest effective date first (PC-10). */
export async function listPolicyVersions(): Promise<BenefitPolicyVersionSummary[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.query<RowDataPacket[]>(
      summarySql('ORDER BY v.effective_from DESC'),
    );
    return rows.map(toPolicyVersionSummary);
  } finally {
    connection.release();
  }
}

/** Read one version's rate rows, which define its band structure. */
async function readRateRows(
  connection: PoolConnection,
  versionId: number,
): Promise<BenefitPolicyRateRow[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT r.category_id, tc.code, r.hours_band,
            r.tenure_from_months, r.tenure_to_months, r.accrual_rate
       FROM benefit_policy_rate r
       JOIN time_category tc ON tc.id = r.category_id
      WHERE r.policy_version_id = ?
      ORDER BY tc.display_order, r.hours_band, r.tenure_from_months`,
    [versionId],
  );
  return rows.map(toPolicyRateRow);
}

/**
 * One version with every child row, or null (PC-02, PC-10).
 *
 * Also what the create form reads to prefill, so cloning needs no separate
 * endpoint. Sequential rather than `Promise.all`: these share one connection
 * and mysql2 serialises commands on a connection anyway, so parallelism buys
 * nothing and only hides the order.
 */
export async function readPolicyVersion(id: number): Promise<BenefitPolicyVersionDetail | null> {
  const connection = await argosPool.getConnection();
  try {
    const [headers] = await connection.execute<RowDataPacket[]>(summarySql('WHERE v.id = ?'), [
      id,
    ]);

    const header = headers[0];
    if (header === undefined) return null;

    const [values] = await connection.execute<RowDataPacket[]>(
      `SELECT eligibility_worked_hours, eligibility_tenure_months, trailing_window_weeks,
              hours_band_boundary, approaching_max_proportion, holiday_eligibility_min_avg,
              floating_entitlement_count, floating_hours_at_or_above_boundary,
              floating_hours_below_boundary
         FROM benefit_policy_version WHERE id = ?`,
      [id],
    );
    const v = values[0];
    if (v === undefined) return null;

    const [benefitRows] = await connection.execute<RowDataPacket[]>(
      `SELECT b.category_id, tc.code, b.is_no_cap, b.max_balance_hours,
              b.negative_allowance_hours,
              b.is_exempt_from_eligibility, b.is_paid_at_termination, b.rehire_reinstate_months
         FROM benefit_policy_benefit b
         JOIN time_category tc ON tc.id = b.category_id
        WHERE b.policy_version_id = ?
        ORDER BY tc.display_order`,
      [id],
    );

    const rates = await readRateRows(connection, id);

    const [floorRows] = await connection.execute<RowDataPacket[]>(
      `SELECT f.category_id, tc.code, f.work_country, f.work_region,
              f.min_accrual_rate, f.floor_reason
         FROM benefit_jurisdiction_floor f
         JOIN time_category tc ON tc.id = f.category_id
        WHERE f.policy_version_id = ?
        ORDER BY f.work_country, f.work_region, tc.display_order`,
      [id],
    );

    return {
      ...toPolicyVersionSummary(header),
      eligibilityWorkedHours: Number(v.eligibility_worked_hours),
      eligibilityTenureMonths: Number(v.eligibility_tenure_months),
      trailingWindowWeeks: Number(v.trailing_window_weeks),
      hoursBandBoundary: Number(v.hours_band_boundary),
      approachingMaxProportion: Number(v.approaching_max_proportion),
      holidayEligibilityMinAvg: Number(v.holiday_eligibility_min_avg),
      floatingEntitlementCount: Number(v.floating_entitlement_count),
      floatingHoursAtOrAboveBoundary: Number(v.floating_hours_at_or_above_boundary),
      floatingHoursBelowBoundary: Number(v.floating_hours_below_boundary),
      benefits: benefitRows.map(toPolicyBenefitRow),
      rates,
      floors: floorRows.map(toPolicyFloorRow),
    };
  } finally {
    connection.release();
  }
}

/** How many ledger and tier rows reference a version (PC-07). */
async function countReferences(
  connection: PoolConnection,
  versionId: number,
): Promise<{ ledger: number; tier: number }> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT (SELECT COUNT(*) FROM benefit_ledger_transaction WHERE policy_version_id = ?) AS ledger,
            (SELECT COUNT(*) FROM benefit_weekly_tier        WHERE policy_version_id = ?) AS tier`,
    [versionId, versionId],
  );
  return { ledger: Number(rows[0]?.ledger ?? 0), tier: Number(rows[0]?.tier ?? 0) };
}

/** Write a version's complete set of children. Shared by create and replace. */
async function writeChildren(
  connection: PoolConnection,
  versionId: number,
  request: BenefitPolicyWriteRequest,
): Promise<void> {
  // `query`, not `execute`: the `VALUES ?` bulk placeholder is a mysql2
  // client-side expansion and prepared statements do not support it.
  await connection.query(
    `INSERT INTO benefit_policy_benefit
       (policy_version_id, category_id, is_no_cap, max_balance_hours,
        negative_allowance_hours,
        is_exempt_from_eligibility, is_paid_at_termination, rehire_reinstate_months)
     VALUES ?`,
    [
      request.benefits.map((b) => [
        versionId,
        b.categoryId,
        b.isNoCap ? 1 : 0,
        b.maxBalanceHours,
        b.negativeAllowanceHours,
        b.isExemptFromEligibility ? 1 : 0,
        b.isPaidAtTermination ? 1 : 0,
        b.rehireReinstateMonths,
      ]),
    ],
  );

  await connection.query(
    `INSERT INTO benefit_policy_rate
       (policy_version_id, category_id, hours_band,
        tenure_from_months, tenure_to_months, accrual_rate)
     VALUES ?`,
    [
      request.rates.map((r) => [
        versionId,
        r.categoryId,
        r.hoursBand,
        r.tenureFromMonths,
        r.tenureToMonths,
        r.accrualRate,
      ]),
    ],
  );

  if (request.floors.length > 0) {
    // work_region_key is deliberately absent: it is a STORED generated column
    // and MySQL rejects an explicit value for one.
    await connection.query(
      `INSERT INTO benefit_jurisdiction_floor
         (policy_version_id, category_id, work_country, work_region,
          min_accrual_rate, floor_reason)
       VALUES ?`,
      [
        request.floors.map((f) => [
          versionId,
          f.categoryId,
          f.workCountry,
          f.workRegion,
          f.minAccrualRate,
          f.floorReason,
        ]),
      ],
    );
  }
}

/**
 * Create an effective-dated version by cloning an existing one (PC-04, PC-10).
 *
 * The source version is locked `FOR UPDATE` before anything is read from it.
 * A create does not modify the source's contents, but it does close its
 * `effective_to`, and the lock is what makes reading its band structure and
 * closing it one decision rather than two.
 *
 * Nothing here forbids a future `effectiveFrom` — that is PC-04, and the only
 * date rule is PC-03's Monday, checked in validation.
 */
export async function createPolicyVersion(
  request: BenefitPolicyWriteRequest,
  actorUserId: number,
): Promise<number> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [sources] = await connection.execute<RowDataPacket[]>(
      'SELECT id, effective_from FROM benefit_policy_version WHERE id = ? FOR UPDATE',
      [request.sourceVersionId],
    );
    if (sources[0] === undefined) {
      throw new PolicyValidationError('That policy version does not exist', [
        { field: 'sourceVersionId', message: 'The version this was based on no longer exists.' },
      ]);
    }

    const errors = validatePolicyWrite(
      request,
      await readRateRows(connection, request.sourceVersionId),
    );
    if (errors.length > 0) {
      throw new PolicyValidationError('The policy version has problems', errors);
    }

    const [inserted] = await connection.execute<ResultSetHeader>(
      `INSERT INTO benefit_policy_version
         (effective_from, effective_to, eligibility_worked_hours, eligibility_tenure_months,
          trailing_window_weeks, hours_band_boundary, approaching_max_proportion,
          holiday_eligibility_min_avg, floating_entitlement_count,
          floating_hours_at_or_above_boundary, floating_hours_below_boundary,
          note, created_by)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        request.effectiveFrom,
        request.eligibilityWorkedHours,
        request.eligibilityTenureMonths,
        request.trailingWindowWeeks,
        request.hoursBandBoundary,
        request.approachingMaxProportion,
        request.holidayEligibilityMinAvg,
        request.floatingEntitlementCount,
        request.floatingHoursAtOrAboveBoundary,
        request.floatingHoursBelowBoundary,
        request.note,
        actorUserId,
      ],
    );
    const versionId = inserted.insertId;

    await writeChildren(connection, versionId, request);

    // Close the predecessor. Scoped to versions that start BEFORE this one, so
    // a further-future version already on the books is left alone, and
    // excluding this row so a same-transaction self-close is impossible.
    //
    // Not required for correctness — findEffectiveVersion resolves overlap by
    // latest start and documents that it does — but that function says the
    // data "should not contain" overlaps, and leaving a superseded version
    // open makes the data disagree with the invariant the code describes.
    await connection.execute(
      `UPDATE benefit_policy_version
          SET effective_to = ?
        WHERE effective_to IS NULL
          AND id <> ?
          AND effective_from < ?`,
      [request.effectiveFrom, versionId, request.effectiveFrom],
    );

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'benefit_policy.create',
      recordType: 'benefit_policy_version',
      recordId: versionId,
      priorValue: null,
      newValue: {
        effectiveFrom: request.effectiveFrom,
        sourceVersionId: request.sourceVersionId,
        benefitRows: request.benefits.length,
        rateRows: request.rates.length,
        floorRows: request.floors.length,
      },
      reason: request.note,
    });

    await connection.commit();
    return versionId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Replace an unapplied version's contents (PC-07, PC-10).
 *
 * APPLIED BEATS FUTURE. PC-10 permits editing "future or unapplied" versions,
 * which read loosely would leave a future-dated version editable after
 * something applied it. It is read here as unapplied only: one ledger or tier
 * row freezes a version whatever its effective date, because PC-07 protects
 * what has been USED, not what is still to come.
 *
 * `effective_from` is not updated. Moving a version's start changes which
 * weeks it governs, and where a predecessor has already been closed at the old
 * date it would mean editing two versions at once.
 *
 * THE SCOPED DELETE. Replacing children means removing the old ones, and
 * `CLAUDE.md` forbids `DELETE FROM` without the project owner's approval —
 * given for this function on 2026-09-09. It is bounded to a single
 * `policy_version_id` that the reference check above has just proven unapplied,
 * and the bound is this function's own parameter, so an unbounded call is not
 * expressible.
 */
export async function replacePolicyVersion(
  id: number,
  request: BenefitPolicyWriteRequest,
  actorUserId: number,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();

    const [existing] = await connection.execute<RowDataPacket[]>(
      'SELECT id, effective_from, note FROM benefit_policy_version WHERE id = ? FOR UPDATE',
      [id],
    );
    const prior = existing[0];
    if (prior === undefined) {
      throw new PolicyValidationError('That policy version does not exist', [
        { field: 'id', message: 'This policy version no longer exists.' },
      ]);
    }

    const refs = await countReferences(connection, id);
    if (refs.ledger > 0 || refs.tier > 0) {
      throw new PolicyAppliedError(
        `This version has already been applied — ${refs.ledger} ledger transactions and `
          + `${refs.tier} weekly tiers reference it. Create a new version instead.`,
      );
    }

    // The bands must match what this version already has, not merely what the
    // client sent alongside them.
    const errors = validatePolicyWrite(request, await readRateRows(connection, id));
    if (errors.length > 0) {
      throw new PolicyValidationError('The policy version has problems', errors);
    }

    await connection.execute(
      `UPDATE benefit_policy_version
          SET eligibility_worked_hours = ?, eligibility_tenure_months = ?,
              trailing_window_weeks = ?, hours_band_boundary = ?,
              approaching_max_proportion = ?, holiday_eligibility_min_avg = ?,
              floating_entitlement_count = ?, floating_hours_at_or_above_boundary = ?,
              floating_hours_below_boundary = ?, note = ?
        WHERE id = ?`,
      [
        request.eligibilityWorkedHours,
        request.eligibilityTenureMonths,
        request.trailingWindowWeeks,
        request.hoursBandBoundary,
        request.approachingMaxProportion,
        request.holidayEligibilityMinAvg,
        request.floatingEntitlementCount,
        request.floatingHoursAtOrAboveBoundary,
        request.floatingHoursBelowBoundary,
        request.note,
        id,
      ],
    );

    await connection.execute('DELETE FROM benefit_policy_benefit WHERE policy_version_id = ?', [id]);
    await connection.execute('DELETE FROM benefit_policy_rate WHERE policy_version_id = ?', [id]);
    await connection.execute('DELETE FROM benefit_jurisdiction_floor WHERE policy_version_id = ?', [
      id,
    ]);

    await writeChildren(connection, id, request);

    await writeAuditEvent(connection, {
      actorUserId,
      action: 'benefit_policy.replace',
      recordType: 'benefit_policy_version',
      recordId: id,
      priorValue: {
        effectiveFrom: driverDateToLocalDate(prior.effective_from),
        note: (prior.note as string | null) ?? null,
      },
      newValue: {
        benefitRows: request.benefits.length,
        rateRows: request.rates.length,
        floorRows: request.floors.length,
      },
      reason: request.note,
    });

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
