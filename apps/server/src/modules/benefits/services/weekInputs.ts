// apps/server/src/modules/benefits/services/weekInputs.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  BenefitCode,
  BenefitWeekBenefitState,
  BenefitWeekInput,
  BenefitWeekPolicy,
  LocalDate,
  WeekMinutesAggregate,
  BuildWeekInputOptions,
} from '@argos/types';
import { driverDateToLocalDate } from './calendar';
import { buildWindowWeeks, weekStartsEndingAt } from './windowBuilder';

/**
 * Gathering everything the weekly calculation needs (AC-10).
 *
 * Runs on the CALLER'S connection, inside the submission transaction, so every
 * figure is read at the same snapshot as the week status being written. A read
 * on a second connection could see entries committed after the submission
 * started and accrue for time the submitted week does not contain.
 *
 * LOCK ORDER. The time module's fixed order is `time_entity_config` ->
 * `timesheet_week` -> `time_profile_rate` -> `time_entry`. Everything here is
 * called after `timesheet_week` has been written, reads `time_entry` and
 * `time_profile`, and then touches the `benefit_*` tables — so it extends that
 * order rather than inverting it. No benefit table is read or written anywhere
 * earlier in the module, which is what keeps the extension safe.
 */

const CODES: readonly BenefitCode[] = ['pto', 'vpto', 'mhd', 'safe_sick'];

/**
 * Worked and paid-leave minutes per week across the window.
 *
 * "Worked" is every non-leave category; paid leave is `category_type =
 * 'leave'`, which includes paid holidays. §3.2 is explicit that PTO, VPTO,
 * MHD, S&S and paid holidays are NOT actual worked hours, and EL-07 counts
 * paid leave in the tier numerator only — accrual multiplies worked hours
 * alone, so the two totals have to stay separate all the way through.
 */
async function readWindowAggregates(
  connection: PoolConnection,
  profileId: number,
  from: LocalDate,
  to: LocalDate,
): Promise<WeekMinutesAggregate[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY) AS week_start,
            SUM(CASE WHEN tc.category_type = 'leave' THEN 0 ELSE te.minutes END) AS worked_minutes,
            SUM(CASE WHEN tc.category_type = 'leave' THEN te.minutes ELSE 0 END) AS leave_minutes
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
      WHERE te.profile_id = ?
        AND te.local_work_date >= ?
        AND te.local_work_date < DATE_ADD(?, INTERVAL 7 DAY)
      GROUP BY week_start`,
    [profileId, from, to],
  );

  return rows.map((row) => ({
    weekStartDate: driverDateToLocalDate(row.week_start) as LocalDate,
    workedMinutes: Number(row.worked_minutes),
    paidLeaveMinutes: Number(row.leave_minutes),
  }));
}

/** Cumulative LIFETIME actual worked hours (EL-01, EL-02). Paid leave never counts. */
async function readCumulativeWorkedHours(
  connection: PoolConnection,
  profileId: number,
  throughWeekStart: LocalDate,
): Promise<number> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT COALESCE(SUM(te.minutes), 0) AS minutes
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
      WHERE te.profile_id = ?
        AND tc.category_type <> 'leave'
        AND te.local_work_date < DATE_ADD(?, INTERVAL 7 DAY)`,
    [profileId, throughWeekStart],
  );

  return Number(rows[0]?.minutes ?? 0) / 60;
}

/** This week's submitted leave, by benefit type (US-01, US-03). */
async function readWeekUsage(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
): Promise<Record<string, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code, SUM(te.minutes) AS minutes
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
      WHERE te.profile_id = ?
        AND tc.category_type = 'leave'
        AND te.local_work_date >= ?
        AND te.local_work_date < DATE_ADD(?, INTERVAL 7 DAY)
      GROUP BY tc.code`,
    [profileId, weekStart, weekStart],
  );

  const usage: Record<string, number> = {};
  for (const row of rows) usage[String(row.code)] = Number(row.minutes) / 60;
  return usage;
}

/**
 * Confirmed balances per benefit type, as the ledger stands before this week.
 *
 * Feeds cap and headroom calculation (AC-04, CP-02). DECLINED ROWS ARE INCLUDED,
 * DELIBERATELY. A declined request is reversed rather than deleted (NB-12): the
 * original keeps its signed value and a `reversal` row cancels it. Excluding the
 * original as well would remove the usage twice and inflate the opening balance
 * by the reversed amount for every later week.
 *
 * Excluding pending is kept and is deliberate (MV-02, NB-08): headroom must not
 * move on an undecided request, and cap computation uses confirmed balances.
 */
async function readOpeningBalances(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
): Promise<Record<string, number>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tc.code, SUM(blt.hours) AS hours
       FROM benefit_ledger_transaction blt
       JOIN time_category tc ON tc.id = blt.category_id
      WHERE blt.profile_id = ?
        AND blt.week_start_date < ?
        AND blt.approval_state <> 'pending'
      GROUP BY tc.code`,
    [profileId, weekStart],
  );

  const balances: Record<string, number> = {};
  for (const row of rows) balances[String(row.code)] = Number(row.hours);
  return balances;
}

async function readUnpaidLeaveWeeks(
  connection: PoolConnection,
  profileId: number,
  from: LocalDate,
  to: LocalDate,
): Promise<Set<LocalDate>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT week_start_date FROM benefit_unpaid_loa_week
      WHERE profile_id = ? AND state = 'confirmed'
        AND week_start_date >= ? AND week_start_date <= ?`,
    [profileId, from, to],
  );

  return new Set(rows.map((row) => driverDateToLocalDate(row.week_start_date) as LocalDate));
}

/** The member's first submitted week, which bounds EL-10's ramp-up. */
async function readFirstEntryWeek(
  connection: PoolConnection,
  profileId: number,
): Promise<LocalDate | undefined> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT DATE_SUB(MIN(local_work_date), INTERVAL WEEKDAY(MIN(local_work_date)) DAY) AS week_start
       FROM time_entry WHERE profile_id = ?`,
    [profileId],
  );

  const week = rows[0]?.week_start;
  return week === null || week === undefined
    ? undefined
    : (driverDateToLocalDate(week) as LocalDate);
}


export async function buildWeekInput(
  connection: PoolConnection,
  options: BuildWeekInputOptions,
): Promise<BenefitWeekInput> {
  const { profileId, weekStartDate, weekEndDate, policy } = options;

  const [profiles] = await connection.execute<RowDataPacket[]>(
    'SELECT original_start_date FROM time_profile WHERE id = ?',
    [profileId],
  );

  const firstEntryWeek = await readFirstEntryWeek(connection, profileId);
  const weekStarts = weekStartsEndingAt(
    weekStartDate,
    options.trailingWindowWeeks,
    firstEntryWeek,
  );
  const windowFrom = weekStarts[0] ?? weekStartDate;

  const [aggregates, unpaidLeaveWeeks, cumulativeWorkedHours, usage, balances] = await Promise.all([
    readWindowAggregates(connection, profileId, windowFrom, weekStartDate),
    readUnpaidLeaveWeeks(connection, profileId, windowFrom, weekStartDate),
    readCumulativeWorkedHours(connection, profileId, weekStartDate),
    readWeekUsage(connection, profileId, weekStartDate),
    readOpeningBalances(connection, profileId, weekStartDate),
  ]);

  const windowWeeks = buildWindowWeeks(weekStarts, aggregates, unpaidLeaveWeeks);
  const thisWeek = windowWeeks[windowWeeks.length - 1];

  const state = {} as Record<BenefitCode, BenefitWeekBenefitState>;
  for (const code of CODES) {
    state[code] = {
      openingBalanceHours: balances[code] ?? 0,
      requestedUsageHours: usage[code] ?? 0,
      // Corrections cascading in (CO-05) and admin journal entries (CO-07) are
      // posted by their own paths, not gathered here — a submission plans only
      // what the submission itself produces.
      systemAdjustmentHours: 0,
      manualAdjustmentHours: 0,
    };
  }

  return {
    weekStartDate,
    weekEndDate,
    originalStartDate: driverDateToLocalDate(profiles[0]?.original_start_date),
    cumulativeWorkedHours,
    // Minutes are the unit of storage, and the engine multiplies minutes by
    // the rate (AC-09) — so this is the one figure not converted to hours.
    workedMinutes: Math.round((thisWeek?.workedHours ?? 0) * 60),
    windowWeeks,
    state,
    substitutionPath: options.substitutionPath,
    policy,
  };
}
