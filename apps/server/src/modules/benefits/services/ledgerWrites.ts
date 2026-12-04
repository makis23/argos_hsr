// apps/server/src/modules/benefits/services/ledgerWrites.ts
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import type { BenefitPlannedTransaction, BenefitWeekPlan, LedgerWriteContext } from '@argos/types';
import { LEDGER_COLUMNS, toLedgerRow } from './ledgerMappers';

/**
 * Persisting a week's plan (AC-01, AC-03, LG-01 to LG-07).
 *
 * Takes the caller's connection rather than acquiring its own. AC-01 makes
 * weekly submission the authoritative posting event, and the engine runs
 * inside the transaction that writes the week status — so if accrual fails,
 * submission fails, and a week that submitted but did not accrue is not
 * reachable.
 *
 * Deliberately thin: everything that could be got wrong is in the pure mapper,
 * which refuses a row the database would reject anyway but with a message
 * naming the benefit and the week.
 *
 * NOT IDEMPOTENT BY ITSELF, AND DELIBERATELY SO. Two guards in the schema make
 * a second write of the same week fail loudly rather than double-post:
 * uq_blt_sequence on (profile, category, week, sequence), and uq_blt_accrual,
 * which permits exactly one accrual per member, benefit type and week. A
 * correction is meant to arrive as a System Adjustment (CO-05), never as a
 * re-post, and letting the database say so is stronger than remembering to.
 */

const PLACEHOLDERS = LEDGER_COLUMNS.map(() => '?').join(', ');

export async function writeTransactions(
  connection: PoolConnection,
  transactions: readonly BenefitPlannedTransaction[],
  context: LedgerWriteContext,
): Promise<number> {
  if (transactions.length === 0) return 0;

  // Mapped first, so a row that would violate a CHECK is refused before
  // anything is written and the caller's transaction is left clean.
  const rows = transactions.map((txn) => toLedgerRow(txn, context));

  const values = rows.map((row) => LEDGER_COLUMNS.map((column) => row[column]));
  const [result] = await connection.query<ResultSetHeader>(
    `INSERT INTO benefit_ledger_transaction (${LEDGER_COLUMNS.join(', ')}) VALUES ?`,
    [values],
  );

  return result.affectedRows;
}

export async function writeWeekPlan(
  connection: PoolConnection,
  plan: BenefitWeekPlan,
  context: LedgerWriteContext,
): Promise<number> {
  return writeTransactions(connection, plan.transactions, context);
}

/**
 * Store the shared derived tier for the week (EL-17, EL-18).
 *
 * One row per team member per week, which uq_bwt_profile_week enforces. Every
 * consumer reads this rather than recomputing — the accrual engine, holiday
 * entitlement, and the explanation fields in the individual view — so the
 * figure a team member sees and the figure the system decided on stay the same
 * figure.
 */
export async function writeWeeklyTier(
  connection: PoolConnection,
  plan: BenefitWeekPlan,
  context: Pick<LedgerWriteContext, 'profileId' | 'weekStartDate'>,
  policyVersionId: number,
): Promise<void> {
  const { tier } = plan;

  await connection.execute(
    `INSERT INTO benefit_weekly_tier
       (profile_id, week_start_date, policy_version_id,
        trailing_avg_unrounded, trailing_avg_rounded, hours_band,
        numerator_hours, denominator_weeks, tenure_months)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      context.profileId,
      context.weekStartDate,
      policyVersionId,
      tier.unrounded,
      tier.rounded,
      tier.hoursBand,
      tier.numeratorHours,
      tier.denominatorWeeks,
      // MD-03: null where the start date is missing. The row still records the
      // trailing average, so holiday entitlement works while accrual is
      // blocked by the exception rather than by a defaulted tenure.
      tier.tenureMonths,
    ],
  );
}

/**
 * Replace the stored tier for a week that has been recomputed (CO-16).
 *
 * The separate function, rather than an upsert in `writeWeeklyTier`, is the
 * point. On the submission path a second write of the same week is a
 * double-post and uq_bwt_profile_week SHOULD refuse it; making that insert
 * tolerant would remove the guard for every caller in order to serve the one
 * that legitimately overwrites.
 *
 * Overwriting is right here and only here: the tier is derived state, not
 * ledger, so a corrected week's trailing average simply becomes the trailing
 * average. The accrual it drove is corrected separately, as a System
 * Adjustment, because THAT is append-only (CO-05).
 */
export async function rewriteWeeklyTier(
  connection: PoolConnection,
  plan: BenefitWeekPlan,
  context: Pick<LedgerWriteContext, 'profileId' | 'weekStartDate'>,
  policyVersionId: number,
): Promise<void> {
  const { tier } = plan;

  await connection.execute(
    `INSERT INTO benefit_weekly_tier
       (profile_id, week_start_date, policy_version_id,
        trailing_avg_unrounded, trailing_avg_rounded, hours_band,
        numerator_hours, denominator_weeks, tenure_months)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       policy_version_id      = VALUES(policy_version_id),
       trailing_avg_unrounded = VALUES(trailing_avg_unrounded),
       trailing_avg_rounded   = VALUES(trailing_avg_rounded),
       hours_band             = VALUES(hours_band),
       numerator_hours        = VALUES(numerator_hours),
       denominator_weeks      = VALUES(denominator_weeks),
       tenure_months          = VALUES(tenure_months)`,
    [
      context.profileId,
      context.weekStartDate,
      policyVersionId,
      tier.unrounded,
      tier.rounded,
      tier.hoursBand,
      tier.numeratorHours,
      tier.denominatorWeeks,
      tier.tenureMonths,
    ],
  );
}
