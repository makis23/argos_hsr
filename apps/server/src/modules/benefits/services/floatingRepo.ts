// apps/server/src/modules/benefits/services/floatingRepo.ts
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  BenefitFloatingSummary,
  BenefitHolidayPolicy,
  BenefitPlannedFloatingUsage,
  BenefitRecordedFloatingUsage,
  LocalDate,
  FloatingUsageEntry,
  FloatingUsageRow,
  FloatingPolicy,
} from '@argos/types';
import { driverDateToLocalDate } from './calendar';
import { summariseFloating } from './floatingHolidays';

/**
 * Reading the holiday calendar and persisting floating usage (HD-02, HD-06).
 *
 * Runs on the caller's connection so floating usage is written at the same
 * snapshot as the week that produced it, the same reason `weekInputs.ts` does.
 */

/**
 * Every company holiday date in a range, NOMINAL AND OBSERVED BOTH.
 *
 * Both, on purpose. Where a holiday shifts, the observed date is the day
 * people actually take — but the nominal date is a weekend by definition when
 * the two differ, and treating it as an ordinary day would spend one of the
 * five floating holidays on a company holiday. Failing to count a floating
 * holiday costs nothing; spending an entitlement nobody used costs a day.
 */
/**
 * NO LONGER PART OF THE ACCRUAL PATH. Every paid holiday is a floating one, so
 * nothing classifies dates any more and neither `runWeeklyAccrual` nor the
 * cascade reads this. It is kept because the calendar still holds the dates
 * the winter break and the named holidays are SUGGESTED on, and that surface
 * is what this reader is for now.
 */
export async function readCompanyHolidayDates(
  connection: PoolConnection,
  from: LocalDate,
  to: LocalDate,
): Promise<Set<string>> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT holiday_date, observed_date
       FROM benefit_holiday_calendar
      WHERE is_active = 1
        AND (holiday_date BETWEEN ? AND ? OR observed_date BETWEEN ? AND ?)`,
    [from, to, from, to],
  );

  const dates = new Set<string>();
  for (const row of rows) {
    const nominal = driverDateToLocalDate(row.holiday_date);
    const observed = driverDateToLocalDate(row.observed_date);
    if (nominal !== null) dates.add(nominal);
    if (observed !== null) dates.add(observed);
  }

  return dates;
}

/** This week's paid-holiday entries, company and floating alike. */
export async function readWeekHolidayEntries(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
): Promise<FloatingUsageEntry[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT te.id, te.local_work_date
       FROM time_entry te
       JOIN time_category tc ON tc.id = te.category_id
      WHERE te.profile_id = ?
        AND tc.code = 'paid_holiday'
        AND te.local_work_date >= ?
        AND te.local_work_date < DATE_ADD(?, INTERVAL 7 DAY)
      ORDER BY te.local_work_date, te.id`,
    [profileId, weekStart, weekStart],
  );

  return rows.map((row) => ({
    localWorkDate: driverDateToLocalDate(row.local_work_date) as LocalDate,
    timeEntryId: Number(row.id),
  }));
}

/** The column tuple both writers share, so adding a column cannot drift. */
function floatingValues(
  profileId: number,
  planned: readonly BenefitPlannedFloatingUsage[],
): unknown[][] {
  return planned.map((row) => [
    profileId,
    row.benefitYear,
    row.usedDate,
    row.hours,
    row.timeEntryId,
  ]);
}

/**
 * Record floating holidays used.
 *
 * INSERT IGNORE against `uq_bfu_profile_date`: a resubmitted week re-plans the
 * same days, and the second write must be a no-op rather than a failure that
 * takes the submission down with it. Holidays have no ledger (HD-01), so there
 * is no double-credit to guard against here — the row simply already exists.
 */
export async function writeFloatingUsage(
  connection: PoolConnection,
  profileId: number,
  planned: readonly BenefitPlannedFloatingUsage[],
): Promise<number> {
  if (planned.length === 0) return 0;

  const values = floatingValues(profileId, planned);

  const [result] = await connection.query<ResultSetHeader>(
    `INSERT IGNORE INTO benefit_floating_usage
       (profile_id, benefit_year, used_date, hours, time_entry_id)
     VALUES ?`,
    [values],
  );

  return result.affectedRows;
}

export async function readFloatingSummary(
  connection: PoolConnection,
  profileId: number,
  benefitYear: number,
  floating: FloatingPolicy,
  roundedTrailingAverage: number | null,
): Promise<BenefitFloatingSummary> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT used_date, hours FROM benefit_floating_usage
      WHERE profile_id = ? AND benefit_year = ?
      ORDER BY used_date`,
    [profileId, benefitYear],
  );

  const used: FloatingUsageRow[] = rows.map((row) => ({
    usedDate: driverDateToLocalDate(row.used_date) as LocalDate,
    // DECIMAL arrives as a string; coerced here rather than downstream, where
    // '8.00' + '4.00' would concatenate instead of adding.
    hours: Number(row.hours),
  }));

  return summariseFloating({
    used,
    entitlement: floating.entitlement,
    roundedTrailingAverage,
    policy: floating.policy,
    benefitYear,
  });
}


/**
 * The floating entitlement and holiday rules in force on a date (HD-03, HD-04).
 *
 * Annual rather than weekly, so it is resolved by date rather than through
 * `loadWeekPolicy`. Returns null when no version covers the date, which the
 * caller reports rather than defaulting — a silent 5 would be a policy value
 * invented by code, which is exactly what PC-02 exists to prevent.
 *
 * THE COUNT AND THE MINIMUM AVERAGE COME BACK TOGETHER, deliberately. This
 * used to return the count alone, and every caller then summarised an
 * entitlement without the HD-03 test that decides whether it can be drawn on
 * — which is how seven members came to be shown twelve days they could not
 * currently spend.
 */
export async function readFloatingPolicy(
  connection: PoolConnection,
  onDate: LocalDate,
): Promise<FloatingPolicy | null> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT floating_entitlement_count, holiday_eligibility_min_avg, hours_band_boundary,
            floating_hours_at_or_above_boundary, floating_hours_below_boundary
       FROM benefit_policy_version
      WHERE effective_from <= ?
        AND (effective_to IS NULL OR effective_to > ?)
      ORDER BY effective_from DESC
      LIMIT 1`,
    [onDate, onDate],
  );

  const row = rows[0];
  if (row === undefined) return null;

  return {
    entitlement: Number(row.floating_entitlement_count),
    policy: {
      eligibilityMinAverage: Number(row.holiday_eligibility_min_avg),
      hoursBandBoundary: Number(row.hours_band_boundary),
      hoursAtOrAboveBoundary: Number(row.floating_hours_at_or_above_boundary),
      hoursBelowBoundary: Number(row.floating_hours_below_boundary),
    },
  };
}

/** Every active member's floating usage for a benefit year (HD-06). */
export async function listFloatingUsage(
  connection: PoolConnection,
  benefitYear: number,
  floating: FloatingPolicy,
): Promise<(BenefitFloatingSummary & { profileId: number; displayName: string })[]> {
  // The member's MOST RECENT stored average, which is what HD-03 is tested
  // against. Joined here rather than looked up per member: this list is the
  // admin view of the whole roster, and a query per person would be one
  // round trip each to answer the same question.
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT tp.id AS profile_id, tp.display_name, bfu.used_date, bfu.hours,
            latest.trailing_avg_rounded
       FROM time_profile tp
       LEFT JOIN benefit_floating_usage bfu
              ON bfu.profile_id = tp.id AND bfu.benefit_year = ?
       LEFT JOIN (
              SELECT t.profile_id, t.trailing_avg_rounded
                FROM benefit_weekly_tier t
                JOIN (SELECT profile_id, MAX(week_start_date) AS mx
                        FROM benefit_weekly_tier GROUP BY profile_id) m
                  ON m.profile_id = t.profile_id AND m.mx = t.week_start_date
            ) latest ON latest.profile_id = tp.id
      WHERE tp.is_active = 1
      ORDER BY tp.display_name, bfu.used_date`,
    [benefitYear],
  );

  // LEFT JOIN, so a member with no floating holidays still appears with a null
  // used_date. Their full entitlement remaining is a fact worth showing — and
  // so is whether they can currently draw on it.
  const byProfile = new Map<
    number,
    { displayName: string; used: FloatingUsageRow[]; average: number | null }
  >();

  for (const row of rows) {
    const profileId = Number(row.profile_id);
    let entry = byProfile.get(profileId);
    if (entry === undefined) {
      entry = {
        displayName: String(row.display_name),
        used: [],
        // Null where no week has been calculated for them yet — which
        // summariseFloating reports as "unknown", not as zero.
        average:
          row.trailing_avg_rounded === null || row.trailing_avg_rounded === undefined
            ? null
            : Number(row.trailing_avg_rounded),
      };
      byProfile.set(profileId, entry);
    }
    if (row.used_date !== null) {
      entry.used.push({
        usedDate: driverDateToLocalDate(row.used_date) as LocalDate,
        hours: Number(row.hours),
      });
    }
  }

  return [...byProfile.entries()].map(([profileId, { displayName, used, average }]) => ({
    profileId,
    displayName,
    ...summariseFloating({
      used,
      entitlement: floating.entitlement,
      roundedTrailingAverage: average,
      policy: floating.policy,
      benefitYear,
    }),
  }));
}

/**
 * Floating holidays already recorded for one week (HD-06).
 *
 * The other half of the `reconcileFloatingUsage` comparison. Bounded to the
 * week because `uq_bfu_profile_date` is keyed on (profile_id, used_date) and
 * is not week-scoped — an unbounded read would hand the caller another week's
 * dates to retract.
 */
export async function readRecordedFloatingUsage(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
  weekEnd: LocalDate,
): Promise<BenefitRecordedFloatingUsage[]> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT used_date, hours, time_entry_id
       FROM benefit_floating_usage
      WHERE profile_id = ? AND used_date BETWEEN ? AND ?
      ORDER BY used_date`,
    [profileId, weekStart, weekEnd],
  );

  return rows.map((row) => ({
    usedDate: driverDateToLocalDate(row.used_date) as string,
    // DECIMAL arrives from mysql2 as a string; Number() here, not downstream,
    // where '8.00' !== 8 would make an unchanged row look changed forever.
    hours: Number(row.hours),
    timeEntryId: row.time_entry_id === null ? null : Number(row.time_entry_id),
  }));
}

/**
 * Record or correct floating holidays for a week (HD-05).
 *
 * ON DUPLICATE KEY UPDATE rather than `writeFloatingUsage`'s INSERT IGNORE,
 * because a correction may legitimately change a row: a band shift moves the
 * member between entitlement tiers, or the date is now backed by a different
 * entry. The two exist separately on purpose — the submission path must not be
 * able to rewrite a row it did not create.
 *
 * The returned number is NOT a row count: under ON DUPLICATE KEY UPDATE,
 * MySQL reports affectedRows as 1 per inserted row but 2 per updated row
 * (and 0 for a duplicate whose values are unchanged), so this figure
 * overstates corrections by roughly double. Do not surface it as "N rows
 * corrected".
 */
export async function upsertFloatingUsage(
  connection: PoolConnection,
  profileId: number,
  planned: readonly BenefitPlannedFloatingUsage[],
): Promise<number> {
  if (planned.length === 0) return 0;

  const values = floatingValues(profileId, planned);

  const [result] = await connection.query<ResultSetHeader>(
    `INSERT INTO benefit_floating_usage
       (profile_id, benefit_year, used_date, hours, time_entry_id)
     VALUES ?
     ON DUPLICATE KEY UPDATE
       hours = VALUES(hours),
       benefit_year = VALUES(benefit_year),
       time_entry_id = VALUES(time_entry_id)`,
    [values],
  );

  return result.affectedRows;
}

/**
 * Remove floating holidays a corrected week no longer counts (HD-04).
 *
 * THE ONE APPROVED DELETE IN THIS MODULE, granted by the project owner on
 * 2026-09-08 and bounded to one member and one week. `CLAUDE.md` forbids
 * `DELETE FROM` without that approval, so the bounds are parameters rather
 * than the caller's responsibility — an unbounded call is not expressible.
 *
 * Deleting is correct here and would not be in the ledger. A floating usage
 * row is derived state whose whole justification is a paid-holiday entry that
 * still sits on a timesheet; it carries no balance and nothing references it.
 * `chk_bfu_hours CHECK (hours > 0)` also makes zeroing it in place impossible,
 * so there is no non-destructive alternative short of a schema change.
 *
 * `plannedDatesToKeep` is a KEEP list, not a delete list: every recorded date
 * in the week NOT in this list is removed. `reconcileFloatingUsage` returns
 * `retractDates`, a delete list — passing that here instead would invert the
 * operation, deleting exactly the rows that should survive and keeping the
 * ones that should go. Both are `readonly string[]`, so the compiler cannot
 * catch the swap; only the name and this comment can.
 */
export async function retractFloatingUsage(
  connection: PoolConnection,
  profileId: number,
  weekStart: LocalDate,
  weekEnd: LocalDate,
  plannedDatesToKeep: readonly string[],
): Promise<number> {
  // `used_date NOT IN ()` is a SYNTAX ERROR in MySQL, not a predicate matching
  // everything — and building it as `NOT IN (NULL)` instead would match
  // nothing and silently retract nothing. So the clause is omitted entirely
  // when there is nothing to keep, which is a real case: a member below
  // HD-03's minimum average plans no floating holidays at all.
  if (plannedDatesToKeep.length === 0) {
    const [all] = await connection.execute<ResultSetHeader>(
      `DELETE FROM benefit_floating_usage
        WHERE profile_id = ? AND used_date BETWEEN ? AND ?`,
      [profileId, weekStart, weekEnd],
    );
    return all.affectedRows;
  }

  const [result] = await connection.query<ResultSetHeader>(
    `DELETE FROM benefit_floating_usage
      WHERE profile_id = ? AND used_date BETWEEN ? AND ?
        AND used_date NOT IN (?)`,
    [profileId, weekStart, weekEnd, plannedDatesToKeep],
  );

  return result.affectedRows;
}
