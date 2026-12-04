// apps/server/src/modules/benefits/services/cascadeRunner.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  BenefitCode,
  BenefitHolidayPolicy,
  BenefitLedgerMovementRow,
  BenefitPlannedTransaction,
  BenefitTransactionType,
  LocalDate,
  CascadeRunResult,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import {
  cascadeAdjustmentFor,
  netMovementFor,
  planUsageFor,
  recomputedMovementFor,
  reconcileFloatingUsage,
  suppressedBenefitsFor,
  usageOnlyFor,
  weeksAffectedBy,
} from './cascadePlan';
import { addDays, driverDateToLocalDate } from './calendar';
import { planFloatingUsage } from './floatingHolidays';
import {
  readRecordedFloatingUsage,
  readWeekHolidayEntries,
  retractFloatingUsage,
  upsertFloatingUsage,
} from './floatingRepo';
import { loadWeekPolicyIfAny } from './policyRepo';
import { buildWeekInput } from './weekInputs';
import { planWeek } from './weekPlan';
import { rewriteWeeklyTier, writeTransactions } from './ledgerWrites';
import { log } from '../../../utils/log';

/**
 * Draining the correction cascade (CO-16).
 *
 * A resubmission does not re-post: `runWeeklyAccrual` sees the week already
 * has transactions and enqueues it here instead, because CO-05 wants a
 * correction to arrive as a System Adjustment and `uq_blt_accrual` would
 * refuse a second accrual anyway. This is what finally acts on that queue.
 *
 * OWN CONNECTION AND OWN TRANSACTION PER QUEUE ROW, deliberately. This runs
 * after the submission has committed, not inside it. Two reasons:
 *
 *   1. The submission must not be held open across a recalculation that can
 *      span thirteen weeks. A member correcting a timesheet would be waiting
 *      on it, and a failure would roll back a submission that was itself fine.
 *   2. One member's cascade failing must not abandon another's. Each row
 *      commits or fails alone, and a failure is recorded on the row rather
 *      than thrown away — `state = 'failed'` with the message keeps it in the
 *      exception queue instead of losing it.
 */

const SYSTEM_ACTOR = 'benefits.cascade';

interface QueueRow {
  id: number;
  profileId: number;
  weekStartDate: LocalDate;
}


/** 'YYYY-MM-DD HH:MM:SS' in UTC, which is what a DATETIME column wants. */
function nowUtc(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function weekEndFor(weekStart: LocalDate): LocalDate {
  return addDays(weekStart, 6);
}

/**
 * Claim one queued row.
 *
 * SELECT ... FOR UPDATE SKIP LOCKED so two runners never take the same row:
 * the local scheduler and a manual drain from the admin surface can overlap,
 * and without this both would post the same adjustment.
 */
async function claimNext(connection: PoolConnection): Promise<QueueRow | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, profile_id, week_start_date
       FROM benefit_cascade_queue
      WHERE state = 'queued'
      ORDER BY enqueued_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED`,
  );

  const row = rows[0];
  if (row === undefined) return null;

  await connection.execute(
    `UPDATE benefit_cascade_queue SET state = 'running' WHERE id = ?`,
    [row.id],
  );

  return {
    id: Number(row.id),
    profileId: Number(row.profile_id),
    weekStartDate: driverDateToLocalDate(row.week_start_date) as LocalDate,
  };
}

/** Weeks this member has actually posted, oldest first. */
async function postedWeeksFor(
  connection: PoolConnection,
  profileId: number,
): Promise<LocalDate[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT DISTINCT week_start_date
       FROM benefit_ledger_transaction
      WHERE profile_id = ? AND txn_type = 'accrual'
      ORDER BY week_start_date`,
    [profileId],
  );

  return rows.map((row) => driverDateToLocalDate(row.week_start_date) as LocalDate);
}

/**
 * The comparable ledger rows for one week.
 *
 * Read once and reduced twice — into net movement for the delta, and into
 * usage alone for the NB-12 suppression test. Two reads of the same rows would
 * be two chances for the two figures to disagree.
 *
 * Widened from accrual-and-adjustments to every comparable type, because a
 * corrected leave entry changes usage and the old comparison could not see it.
 * The type filter is repeated in `netMovementFor`; the query narrows for the
 * database's benefit, the pure function for correctness.
 */
async function postedRowsFor(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<BenefitLedgerMovementRow[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code AS code, blt.txn_type AS txn_type, blt.hours AS hours,
            blt.net_credited_hours AS net_credited_hours
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND blt.week_start_date = ?
        AND blt.txn_type IN ('accrual', 'usage', 'substituted_usage',
                             'system_adjustment', 'reversal')`,
    [profileId, weekStartDate],
  );

  return rows.map((row) => ({
    code: String(row.code),
    txnType: String(row.txn_type) as BenefitTransactionType,
    // DECIMAL arrives from mysql2 as a string.
    hours: Number(row.hours),
    netCreditedHours: row.net_credited_hours === null ? null : Number(row.net_credited_hours),
  }));
}

/**
 * Which benefits carry a declined usage row for this week (NB-12).
 *
 * Only the set of codes: whether the decline still stands is decided by
 * comparing the usage figures, not by anything on the row itself. An earlier
 * design also read `timesheet_week.submission_version` here — that read is
 * gone, along with the hole it left open.
 */
async function declinedBenefitsFor(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<Set<string>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT DISTINCT tc.code AS code
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND blt.week_start_date = ?
        AND blt.approval_state = 'declined'
        AND blt.txn_type IN ('usage', 'substituted_usage')`,
    [profileId, weekStartDate],
  );

  return new Set(rows.map((row) => String(row.code)));
}

/**
 * The next free correction slot per benefit for a week.
 *
 * `uq_blt_sequence` is on (profile, category, week, sequence), so a week
 * corrected a second time must not reuse the first correction's slot. Read
 * per benefit rather than per week: two benefits corrected in the same week
 * are different rows under the unique key and each has its own run of slots.
 */
async function nextCorrectionSequences(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<Record<string, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code AS code, MAX(blt.intra_week_sequence) AS max_sequence
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND blt.week_start_date = ?
        AND blt.txn_type = 'system_adjustment'
      GROUP BY tc.code`,
    [profileId, weekStartDate],
  );

  const next: Record<string, number> = {};
  for (const row of rows) next[String(row.code)] = Number(row.max_sequence) + 1;
  return next;
}

/** Recompute one week and post only what changed. */
async function recomputeWeek(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
  categoryIdByCode: Record<BenefitCode, number>,
): Promise<number> {
  const loaded = await loadWeekPolicyIfAny(connection, profileId, weekStartDate);
  // No policy version covers the week. EQ-02 already surfaces that as an
  // exception; there is nothing to recompute against.
  if (loaded === null) return 0;
  const { policy, holidayPolicy } = loaded;

  const input = await buildWeekInput(connection, {
    profileId,
    weekStartDate,
    weekEndDate: weekEndFor(weekStartDate),
    policy,
    trailingWindowWeeks: policy.trailingWindowWeeks,
    substitutionPath: 'substitute',
  });

  const plan = planWeek(input);

  // The tier is derived state, so the recomputed average replaces the stored
  // one outright. The accrual it drove is corrected as a delta below.
  await rewriteWeeklyTier(connection, plan, { profileId, weekStartDate }, policy.policyVersionId);

  const postedRows = await postedRowsFor(connection, profileId, weekStartDate);
  const posted = netMovementFor(postedRows);

  // NB-12: a declined benefit's usage is held still while it is unchanged, so
  // a resubmission that fixed nothing cannot put the declined hours back.
  const declinedBenefits = await declinedBenefitsFor(connection, profileId, weekStartDate);
  const suppressed = suppressedBenefitsFor(
    declinedBenefits,
    usageOnlyFor(postedRows),
    planUsageFor(plan),
  );

  const recomputed = recomputedMovementFor(plan, suppressed);

  const benefits = new Set([...Object.keys(posted), ...Object.keys(recomputed)]);
  const sequences = await nextCorrectionSequences(connection, profileId, weekStartDate);
  const adjustments: BenefitPlannedTransaction[] = [];

  for (const code of benefits) {
    // Only benefits with a ledger. paid_holiday has no balance (§13).
    if (categoryIdByCode[code as BenefitCode] === undefined) continue;

    const adjustment = cascadeAdjustmentFor({
      benefitCode: code as BenefitCode,
      postedMovementHours: posted[code] ?? 0,
      recomputedMovementHours: recomputed[code] ?? 0,
      weekStartDate,
      // Undefined on a week never corrected before, which is the default slot.
      ...(sequences[code] === undefined ? {} : { intraWeekSequence: sequences[code] }),
    });

    if (adjustment !== null) adjustments.push(adjustment);
  }

  const written = await writeTransactions(connection, adjustments, {
    profileId,
    categoryIdByCode,
    weekStartDate,
    weekEndDate: weekEndFor(weekStartDate),
    // The correction has no single submission behind it — it is the engine
    // reacting to one. The corrected week is named in the adjustment reason.
    sourceTimesheetWeekId: null,
    sourceSubmissionVersion: null,
    // chk_blt_actor: nobody pressed a button, so the system identifies itself.
    systemActor: SYSTEM_ACTOR,
    postedAtUtc: nowUtc(),
  });

  await reconcileFloatingForWeek(
    connection,
    profileId,
    weekStartDate,
    plan.tier.rounded,
    holidayPolicy,
  );

  return written;
}

/**
 * Bring a corrected week's floating holidays back in line (HD-04 to HD-06).
 *
 * Runs after the ledger deltas and needs the recomputed plan, for the same
 * reason `weeklyAccrual` records floating holidays after the tier: the hours
 * delivered come from the rounded trailing average the plan just produced.
 *
 * Nothing here touches the ledger — holidays have no balance (HD-01) — so it
 * cannot affect the figures the caller just posted.
 */
async function reconcileFloatingForWeek(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
  roundedTrailingAverage: number,
  holidayPolicy: BenefitHolidayPolicy,
): Promise<void> {
  const weekEndDate = weekEndFor(weekStartDate);

  const entries = await readWeekHolidayEntries(connection, profileId, weekStartDate);

  const planned = planFloatingUsage({
    entries,
    roundedTrailingAverage,
    policy: holidayPolicy,
  });

  const recorded = await readRecordedFloatingUsage(
    connection,
    profileId,
    weekStartDate,
    weekEndDate,
  );

  const { upsert, retractDates } = reconcileFloatingUsage(planned, recorded);

  if (upsert.length > 0) await upsertFloatingUsage(connection, profileId, upsert);

  // Retract only when something is actually going: an unconditional call with
  // a full keep-list is a no-op, but a DELETE that runs on every cascaded week
  // is not something to leave in the log.
  if (retractDates.length > 0) {
    // No ledger row records a retraction (HD-01), so this log line is the only
    // evidence of what was removed and why.
    log.warn('benefits', `cascade retracting floating holidays for profile ${profileId}, `
        + `week ${weekStartDate}: ${retractDates.join(', ')}`);

    await retractFloatingUsage(
      connection,
      profileId,
      weekStartDate,
      weekEndDate,
      planned.map((p) => p.usedDate),
    );
  }
}

async function leafCategoryIds(connection: PoolConnection): Promise<Record<BenefitCode, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT id, code FROM time_category WHERE category_type = 'leave'`,
  );

  const map = {} as Record<BenefitCode, number>;
  for (const row of rows) {
    const code = String(row.code);
    if (code !== 'paid_holiday') map[code as BenefitCode] = Number(row.id);
  }
  return map;
}

/** Process one queue row on its own connection and its own transaction. */
async function runOne(): Promise<{ ran: boolean; failed: boolean; adjustments: number }> {
  const connection = await argosPool.getConnection();
  let claimed: QueueRow | null = null;

  try {
    await connection.beginTransaction();
    claimed = await claimNext(connection);

    if (claimed === null) {
      await connection.commit();
      return { ran: false, failed: false, adjustments: 0 };
    }

    const categoryIdByCode = await leafCategoryIds(connection);
    const posted = await postedWeeksFor(connection, claimed.profileId);

    const loaded = await loadWeekPolicyIfAny(connection, claimed.profileId, claimed.weekStartDate);
    const windowWeeks = loaded?.policy.trailingWindowWeeks ?? 13;

    // Oldest first: each week's headroom is computed against the previous
    // week's corrected closing balance, so order is not cosmetic here.
    const affected = weeksAffectedBy(claimed.weekStartDate, windowWeeks, posted);

    let adjustments = 0;
    for (const week of affected) {
      adjustments += await recomputeWeek(
        connection,
        claimed.profileId,
        week,
        categoryIdByCode,
      );
    }

    await connection.execute(
      `UPDATE benefit_cascade_queue
          SET state = 'done', completed_at = ?, last_error = NULL
        WHERE id = ?`,
      [nowUtc(), claimed.id],
    );

    await connection.commit();
    return { ran: true, failed: false, adjustments };
  } catch (error) {
    await connection.rollback();

    // The rollback undid the 'running' mark too, so the failure is recorded on
    // its own after it. Losing this would leave the row looking untouched and
    // the same failure would repeat every run with nothing to show why.
    if (claimed !== null) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await connection.execute(
          `UPDATE benefit_cascade_queue SET state = 'failed', last_error = ? WHERE id = ?`,
          [message.slice(0, 500), claimed.id],
        );
      } catch (markError) {
        log.error('benefits', 'could not mark cascade row failed:', markError);
      }
    }

    log.error('benefits', 'cascade row failed:', error);
    return { ran: true, failed: true, adjustments: 0 };
  } finally {
    connection.release();
  }
}

/**
 * Drain the queue.
 *
 * Bounded by `maxRows` rather than looping until empty: an unbounded drain on
 * a scheduler is how a runaway enqueue turns into a run that never returns.
 * Whatever is left stays queued and visible in the exception surface.
 */
export async function runCascadeQueue(maxRows = 25): Promise<CascadeRunResult> {
  const result: CascadeRunResult = {
    claimed: 0,
    completed: 0,
    failed: 0,
    adjustmentsPosted: 0,
  };

  for (let i = 0; i < maxRows; i += 1) {
    const outcome = await runOne();
    if (!outcome.ran) break;

    result.claimed += 1;
    result.adjustmentsPosted += outcome.adjustments;
    if (outcome.failed) result.failed += 1;
    else result.completed += 1;
  }

  return result;
}

/**
 * Drain the queue if anything is waiting, for the submission path (CO-16).
 *
 * WHY THIS EXISTS. A resubmission does not re-post the ledger — `uq_blt_accrual`
 * would refuse it and CO-05 wants a correction as a System Adjustment — so
 * `runWeeklyAccrual` enqueues the week and returns. That deferral is correct,
 * but it is only half a correction: until something drains the queue, the
 * member's balance still reflects the submission they replaced. With
 * `runCascadeQueue` reachable only from the admin route, a corrected week
 * stayed uncorrected for as long as nobody pressed the button, and a deleted
 * leave entry went on subtracting hours from a balance indefinitely.
 *
 * NEVER THROWS. The caller runs after its own COMMIT, so a submission that
 * already succeeded must not be reported as failed because a correction for
 * some other member could not be computed. `runOne` already contains a
 * per-row failure and marks the row `failed`; this guards the rest — the
 * existence check, and a pool that will not hand out a connection.
 *
 * The check comes first so the common case costs one indexed lookup: an empty
 * queue is what every ordinary submission sees, and it should not pay for the
 * exception.
 *
 * Safe to overlap with any other runner. `claimNext` takes its row with
 * FOR UPDATE SKIP LOCKED, so two submissions landing together take different
 * rows rather than posting the same adjustment twice.
 */
export async function drainIfPending(): Promise<CascadeRunResult | null> {
  try {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT 1 FROM benefit_cascade_queue WHERE state = 'queued' LIMIT 1`,
      );
      if (rows.length === 0) return null;
    } finally {
      // Released BEFORE the drain, not after. `runOne` acquires its own
      // connection per row, and holding this one across the loop would take
      // two of the pool's five for the whole drain.
      connection.release();
    }

    return await runCascadeQueue();
  } catch (error) {
    log.error('benefits', 'cascade drain on submit failed:', error);
    return null;
  }
}
