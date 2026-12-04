// apps/server/src/modules/benefits/services/weeklyAccrual.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  BenefitCode,
  BenefitHolidayPolicy,
  BenefitWeekPlan,
  LocalDate,
  WeeklyAccrualResult,
  RunWeeklyAccrualOptions,
} from '@argos/types';
import { loadWeekPolicyIfAny } from './policyRepo';
import { buildWeekInput } from './weekInputs';
import { planWeek } from './weekPlan';
import { writeWeekPlan, writeWeeklyTier } from './ledgerWrites';
import { writeApprovalRecords } from './negativeApprovals';
import { planFloatingUsage } from './floatingHolidays';
import { readWeekHolidayEntries, writeFloatingUsage } from './floatingRepo';

/**
 * The engine's entry point: run and post one week's accrual (AC-01, AC-10).
 *
 * Called from the time module's `submitWeek`, on ITS connection and inside ITS
 * transaction. AC-01 makes weekly submission the authoritative posting event,
 * and running here means that if accrual fails the submission fails too — a
 * week that submitted but did not accrue is the failure mode EQ-03 exists to
 * catch, and it should not be reachable in the first place.
 *
 * LOCK ORDER. The time module's fixed order is `time_entity_config` ->
 * `timesheet_week` -> `time_profile_rate` -> `time_entry`. This runs after
 * `timesheet_week` is written, reads `time_entry` and `time_profile`, then
 * touches the `benefit_*` tables — extending that order rather than inverting
 * it. Nothing earlier in the module reaches a benefit table, which is what
 * keeps the extension safe.
 */


/** Has this week already posted? Resubmission is a correction, not a re-post. */
async function alreadyPosted(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<boolean> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT 1 FROM benefit_ledger_transaction
      WHERE profile_id = ? AND week_start_date = ? LIMIT 1`,
    [profileId, weekStartDate],
  );

  return rows.length > 0;
}

/**
 * Queue the week for recalculation instead of posting it again.
 *
 * CO-05 is explicit that a correction arrives as a System Adjustment rather
 * than a replacement, and `uq_blt_accrual` refuses a second accrual for the
 * week anyway — so a resubmission must NOT re-post. Re-posting would fail the
 * whole submission on a unique key, which is worse than not accruing: the
 * member could not resubmit a corrected timesheet at all.
 *
 * The cascade itself is CO-16's work and is not built yet. Enqueuing here
 * means a corrected week is recorded as needing recalculation rather than
 * silently keeping its original figures, and the queue is visible in the
 * exception surface until it drains.
 */
async function queueForCascade(
  connection: PoolConnection,
  profileId: number,
  weekStartDate: LocalDate,
): Promise<void> {
  await connection.execute(
    `INSERT IGNORE INTO benefit_cascade_queue
       (profile_id, week_start_date, trigger_week_start, trigger_reason)
     VALUES (?, ?, ?, 'resubmission')`,
    [profileId, weekStartDate, weekStartDate],
  );
}


export async function runWeeklyAccrual(
  connection: PoolConnection,
  options: RunWeeklyAccrualOptions,
): Promise<WeeklyAccrualResult> {
  const { profileId, weekStartDate, weekEndDate } = options;

  if (await alreadyPosted(connection, profileId, weekStartDate)) {
    await queueForCascade(connection, profileId, weekStartDate);
    return {
      posted: 0, queuedForCascade: true, noEffectivePolicy: false, plan: null, floatingRecorded: 0,
    };
  }

  const loaded = await loadWeekPolicyIfAny(connection, profileId, weekStartDate);
  if (loaded === null) {
    // Not a failure. The week submits; the exception queue picks this up.
    return {
      posted: 0, queuedForCascade: false, noEffectivePolicy: true, plan: null, floatingRecorded: 0,
    };
  }
  const { policy, holidayPolicy } = loaded;

  const input = await buildWeekInput(connection, {
    profileId,
    weekStartDate,
    weekEndDate,
    policy,
    trailingWindowWeeks: policy.trailingWindowWeeks,
    // US-04's choice is not yet collected at submission — the substitution UI
    // is part of the usage flows. Defaulting to substitution matches the
    // stated default: it avoids an approval request and leaves nobody with a
    // negative balance.
    substitutionPath: 'substitute',
  });

  const plan = planWeek(input);

  const [categories] = await connection.execute<RowDataPacket[]>(
    `SELECT id, code FROM time_category WHERE category_type = 'leave'`,
  );
  const categoryIdByCode = {} as Record<BenefitCode, number>;
  for (const row of categories) {
    const code = String(row.code);
    if (code !== 'paid_holiday') categoryIdByCode[code as BenefitCode] = Number(row.id);
  }

  await writeWeeklyTier(connection, plan, { profileId, weekStartDate }, policy.policyVersionId);

  const posted = await writeWeekPlan(connection, plan, {
    profileId,
    categoryIdByCode,
    weekStartDate,
    weekEndDate,
    sourceTimesheetWeekId: options.timesheetWeekId,
    sourceSubmissionVersion: options.submissionVersion,
    // The person who submitted caused this; the engine computed it. The audit
    // of what was submitted is the time module's own event, linked from here
    // by source_timesheet_week_id.
    actorUserId: options.actorUserId,
    postedAtUtc: nowUtc(),
  });

  // NB-04: the pending transactions exist; this makes them decidable. Same
  // transaction as the ledger write, so a request can never exist without its
  // transaction or a transaction without its request.
  //
  // Immediately after `writeWeekPlan` because it reads those rows back — the
  // ids are not inferable from a bulk insert — so the two belong adjacent.
  await writeApprovalRecords(connection, profileId, weekStartDate);

  /**
   * Floating holidays (HD-05, HD-06), after the tier is written.
   *
   * Deliberately after: the hours delivered come from the rounded trailing
   * average this week's plan just produced, so it has to exist first. Nothing
   * here touches the ledger — HD-01 gives holidays no balance — and a company
   * holiday spends no entitlement, which is why the calendar is read at all.
   */
  const floatingRecorded = await recordFloatingHolidays(connection, {
    profileId,
    weekStartDate,
    weekEndDate,
    roundedTrailingAverage: plan.tier.rounded,
    holidayPolicy,
  });

  return { posted, queuedForCascade: false, noEffectivePolicy: false, plan, floatingRecorded };
}

interface FloatingOptions {
  profileId: number;
  weekStartDate: LocalDate;
  weekEndDate: LocalDate;
  roundedTrailingAverage: number;
  holidayPolicy: BenefitHolidayPolicy;
}

async function recordFloatingHolidays(
  connection: PoolConnection,
  options: FloatingOptions,
): Promise<number> {
  const entries = await readWeekHolidayEntries(
    connection,
    options.profileId,
    options.weekStartDate,
  );
  // No paid holiday this week is the common case, and nothing below has any
  // work to do without one.
  if (entries.length === 0) return 0;

  const planned = planFloatingUsage({
    entries,
    roundedTrailingAverage: options.roundedTrailingAverage,
    policy: options.holidayPolicy,
  });

  return writeFloatingUsage(connection, options.profileId, planned);
}

/** 'YYYY-MM-DD HH:MM:SS' in UTC, which is what a DATETIME column wants. */
function nowUtc(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}
