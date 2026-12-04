// apps/server/src/modules/time/services/reportViews.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { LocalDate, ReportFilters, ReportRow } from '@argos/types';
import { argosPool } from '../../../config/database';
import { mapProfileRow, mapRateRow } from './rowMappers';
import { resolveRateFor } from './rates';
import { adjustedExpectedHours, calculateUtilization } from './utilization';
import { expectedWeekStarts, weekEndFor, weekStartFor } from './weeks';
import { listOutstandingWeeks } from './weekReads';

/**
 * The two report views that are NOT entry-grain (design §2).
 *
 * Utilization is profile x week and submission status is week-grain, so
 * neither fits `reporting.ts`'s one-row-per-entry builder. Forcing them
 * through it would mean a fake GROUP BY and columns that do not exist on
 * `time_entry`. Both still return the same `ReportRow` shape, keyed by their
 * published column names, so the CSV serializer needs to know nothing about
 * which view it is writing.
 */

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Utilization per profile per week (parent spec §6.2, requirements §7.1).
 *
 * THREE round trips, and the count is FIXED — it does not grow with the number
 * of profiles or weeks in range:
 *
 * 1. Profiles, with each one's FIRST and LAST ENTRY DATE as correlated
 *    subqueries. §6.4 decision 2 excludes weeks outside a profile's employment
 *    range from the denominator entirely rather than counting them 0%, but
 *    `time_profile` records neither end of that range usably: there is no
 *    deactivation date (design D3), and `tracking_start_date` means something
 *    else (design D3a — it marks weeks historical for submissions). DDL is
 *    forbidden, so BOTH ends are derived from the entries themselves — the
 *    first and last week the profile actually logged time. Two correlated
 *    subqueries on a query already being run, so no extra round trip.
 *
 *    The end bound applies only when `is_active = 0`; an active member's range
 *    runs to the end of whatever was asked for. Dropping inactive profiles
 *    wholesale was rejected: it would make a departed member's real logged
 *    weeks invisible, which is worse than unbounded.
 * 2. Billable and leave minutes per profile per derived Monday, GROUPED IN SQL.
 *    `paid_leave_hours` is `category_type = 'leave'` — the taxonomy's own
 *    marker, the same one `deriveBillable` treats as non-billable (§6a.1).
 * 3. Every rate row for these profiles, resolved per profile-week in
 *    JavaScript by `resolveRateFor`. A rate query per week was explicitly
 *    rejected: a profile's rate history is a handful of rows, read once and
 *    reused for every week that profile has in range.
 *
 * `expected_weekly_hours` and the role come from the rate row effective for
 * THAT week, never today's (§6.2, AC-13, invariant I4). Reading the role from
 * the same resolved rate row is what makes this view's role agree with the
 * entries' `role_snapshot` by construction: both resolve by the same
 * `effective_from <= date` rule from the same table. This is not the join
 * §2.3 forbids — that one is `time_entry` back to `time_profile` for a role or
 * rate, and `time_profile_rate` is where §6.2 REQUIRES expected hours come
 * from.
 *
 * A week with a zero denominator yields `utilization: null`, which the client
 * renders as N/A. Null is not 0%: a week entirely consumed by paid leave is
 * not an unproductive week (invariant I5). The value is uncapped, so a 130%
 * week stays visible.
 */
export async function runUtilizationReport(filters: ReportFilters): Promise<ReportRow[]> {
  const weeks = expectedWeekStarts(filters.from, filters.to);
  if (weeks.length === 0) return [];

  // The entry-bearing range extends past `filters` itself: `from` may fall
  // mid-week, and that week's whole Monday-to-Sunday needs totalling. Same at
  // the tail. `listOutstandingWeeks` reasons identically.
  const entryRangeStart = weekStartFor(filters.from);
  const entryRangeEnd = weekEndFor(filters.to);

  const connection = await argosPool.getConnection();
  try {
    // Round trip 1. See D3 above for the correlated last-entry subquery.
    const profileParams: (string | number)[] = [];
    let profileWhere = '1 = 1';
    if (filters.profileId !== undefined) {
      profileWhere = 'tp.id = ?';
      profileParams.push(filters.profileId);
    }
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT tp.id, tp.user_id, tp.display_name, tp.timezone, tp.is_paid_hourly,
              tp.is_active, tp.tracking_start_date,
              (SELECT DATE_FORMAT(MIN(te1.local_work_date), '%Y-%m-%d')
                 FROM time_entry te1 WHERE te1.profile_id = tp.id) AS first_entry_date,
              (SELECT DATE_FORMAT(MAX(te2.local_work_date), '%Y-%m-%d')
                 FROM time_entry te2 WHERE te2.profile_id = tp.id) AS last_entry_date
         FROM time_profile tp
        WHERE ${profileWhere}
        ORDER BY tp.display_name`,
      profileParams,
    );
    if (profileRows.length === 0) return [];

    const profiles = profileRows.map((row) => ({
      ...mapProfileRow(row),
      firstEntryDate: row.first_entry_date === null
        ? null
        : String(row.first_entry_date) as LocalDate,
      lastEntryDate: row.last_entry_date === null ? null : String(row.last_entry_date) as LocalDate,
    }));
    const profileIds = profiles.map((profile) => profile.id);

    // Round trip 2. The Monday is derived, not stored — same expression as
    // `ENTRY_FROM`'s join and `listOutstandingWeeks`'s GROUP BY. MySQL permits
    // GROUP BY on a SELECT alias, so the derivation is written once.
    const [hoursRows] = await connection.query<RowDataPacket[]>(
      `SELECT te.profile_id AS profile_id,
              DATE_FORMAT(
                DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),
                '%Y-%m-%d'
              ) AS week_start,
              SUM(IF(te.effective_billable, te.minutes, 0)) AS billable_minutes,
              SUM(IF(tc.category_type = 'leave', te.minutes, 0)) AS leave_minutes,
              -- A fallback role for profiles with no rate history. The 14
              -- imported history-only profiles have no time_profile_rate row
              -- at all (Phase 5 D5 puts their rates on the entries instead), so
              -- resolveRateFor yields nothing and their role would otherwise
              -- render blank while their entries carry a real one. MAX is an
              -- arbitrary but deterministic pick when a week spans two roles,
              -- which the rate-row path makes rare. No backticks in here: this
              -- is inside a JS template literal.
              MAX(te.role_snapshot) AS role_snapshot
         FROM time_entry te
         JOIN time_category tc ON tc.id = te.category_id
        WHERE te.local_work_date BETWEEN ? AND ?
          AND te.profile_id IN (?)
        GROUP BY te.profile_id, week_start`,
      [entryRangeStart, entryRangeEnd, profileIds],
    );

    // Round trip 3. `query`, not `execute`, is this codebase's way of expanding
    // an `IN (?)` from an array, and the array is built from round trip 1's own
    // result, never from caller input.
    const [rateRows] = await connection.query<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours,
              cost_rate, billable_rate
         FROM time_profile_rate
        WHERE profile_id IN (?)
        ORDER BY profile_id, effective_from`,
      [profileIds],
    );

    const key = (profileId: number, weekStart: LocalDate): string => `${profileId}|${weekStart}`;

    const hoursByKey = new Map<string, {
      billableMinutes: number; leaveMinutes: number; roleSnapshot: string | null;
    }>();
    for (const row of hoursRows) {
      hoursByKey.set(key(Number(row.profile_id), String(row.week_start) as LocalDate), {
        billableMinutes: Number(row.billable_minutes),
        leaveMinutes: Number(row.leave_minutes),
        roleSnapshot: row.role_snapshot === null ? null : String(row.role_snapshot),
      });
    }

    const ratesByProfile = new Map<number, ReturnType<typeof mapRateRow>[]>();
    for (const row of rateRows) {
      const rate = mapRateRow(row);
      const existing = ratesByProfile.get(rate.profileId);
      if (existing) existing.push(rate);
      else ratesByProfile.set(rate.profileId, [rate]);
    }

    const rows: ReportRow[] = [];
    for (const profile of profiles) {
      const profileRates = ratesByProfile.get(profile.id) ?? [];
      // D3's bounds, both derived, neither stored.
      //
      // The START is the profile's FIRST logged week, NOT `tracking_start_date`
      // (design D3a). That column carries a second, unrelated meaning: it is
      // what marks a week historical so imported history generates no
      // outstanding submission task (§5.6, TS-12, HM-08). Bounding utilization
      // by it too meant the two could not both be right — backdating it to
      // cover imported history would have created roughly two years of
      // un-submittable weeks for every active member, and leaving it forward
      // made every imported week invisible to this view.
      //
      // Deriving the start from the data instead separates them completely:
      // `tracking_start_date` now means submissions and nothing else, so TS-12
      // holds by construction rather than by remembering. It is also the more
      // honest bound — when someone actually worked, rather than when someone
      // configured a date.
      //
      // Falls back to `tracking_start_date` when the profile has no entries at
      // all, which keeps the previous behaviour exactly for that case; without
      // the fallback a profile that has never logged time would have every week
      // in range counted against it at 0%.
      const firstLoggedWeek = profile.firstEntryDate === null
        ? null
        : weekStartFor(profile.firstEntryDate);
      const configuredStart = profile.trackingStartDate === null
        ? null
        : weekStartFor(profile.trackingStartDate);
      const startBound = firstLoggedWeek ?? configuredStart;
      const endBound = profile.isActive || profile.lastEntryDate === null
        ? null
        : weekStartFor(profile.lastEntryDate);

      for (const weekStart of weeks) {
        // §6.4 decision 2 / D3: OUT OF RANGE means excluded from the
        // denominator entirely — the row is not emitted at all. Emitting it
        // with 0% would drag every historical average down, which is the exact
        // failure that decision exists to prevent.
        if (startBound !== null && weekStart < startBound) continue;
        if (endBound !== null && weekStart > endBound) continue;

        const hours = hoursByKey.get(key(profile.id, weekStart))
          ?? { billableMinutes: 0, leaveMinutes: 0, roleSnapshot: null };
        const resolvedRate = resolveRateFor(profileRates, weekStart);
        // 0 means "no rate resolves for this week" — the week precedes every
        // rate row. Documented as correct rather than a bug in `readWeek`'s
        // round trip 2, and here it makes the denominator 0 and so the
        // utilization N/A, which is the honest answer.
        const expectedWeeklyHours = resolvedRate === null ? 0 : resolvedRate.expectedWeeklyHours;

        // The rate row's role where one resolves, the week's entry snapshot
        // otherwise. Both answer "what was this person's role THAT week"; the
        // rate row is preferred because it is the module's own source of
        // truth, and the snapshot covers the imported profiles that have no
        // rate history.
        const weekRole = resolvedRate?.roleName ?? hours.roleSnapshot;

        // Requirements §8 lists role among the utilization filters. Applied
        // per ROW rather than per profile, because a person's role changes
        // over time and the view is profile x week — filtering the profile
        // would drop weeks where they held the role being asked about.
        if (filters.role !== undefined && weekRole !== filters.role) continue;
        const billableHours = round2(hours.billableMinutes / 60);
        const paidLeaveHours = round2(hours.leaveMinutes / 60);
        const utilization = calculateUtilization({
          billableHours, expectedWeeklyHours, paidLeaveHours,
        });

        rows.push({
          team_member: profile.displayName,
          // The role from the rate row effective THAT week — see the doc
          // comment above for why this agrees with `role_snapshot`.
          role_snapshot: weekRole,
          week_start_date: weekStart,
          billable_hours: billableHours,
          expected_weekly_hours: expectedWeeklyHours,
          paid_leave_hours: paidLeaveHours,
          adjusted_expected_hours: adjustedExpectedHours(expectedWeeklyHours, paidLeaveHours),
          // Null renders as N/A, never 0% (invariant I5). Uncapped.
          utilization: utilization === null ? null : Math.round(utilization * 10_000) / 10_000,
        });
      }
    }

    return rows;
  } finally {
    connection.release();
  }
}

/**
 * The submission-status view (TS-08).
 *
 * This is `listOutstandingWeeks` — Phase 3's own dashboard query — mapped to
 * report rows. It deliberately does NOT issue a second query that computes the
 * same thing: two queries answering one question is how a dashboard and a
 * report come to disagree, and there would be no way to tell which was right.
 * The cost of that reuse is its five round trips, which is the honest price of
 * a week-grain view whose 'open' rows have no row in any table.
 *
 * `exception_flags` is flattened to a readable, comma-joined list because this
 * column lands in a spreadsheet; an empty string means no exceptions, which is
 * distinguishable from a missing cell.
 *
 * Deliberately excludes inactive profiles' out-of-range weeks the same way
 * `listOutstandingWeeks` does — this is not an oversight, and is the opposite
 * choice from `runUtilizationReport` below on purpose. Submission status
 * drives outstanding submission OBLIGATIONS: a departed member has none, so
 * there is nothing to chase. Utilization is historical ANALYSIS of hours
 * already logged, where a departed member's real logged weeks must stay in
 * the average or they vanish from their own history.
 */
export async function runSubmissionStatusReport(
  filters: ReportFilters,
): Promise<ReportRow[]> {
  const weeks = await listOutstandingWeeks(
    { from: filters.from, to: filters.to },
    // This view publishes no cost column (`SUBMISSION_COLUMNS` never
    // contains `labor_cost`), so its labor cost is always withheld — there is
    // no caller-supplied toggle to derive this from, unlike the entry-grain
    // views.
    { includeCost: false },
  );

  return weeks
    .filter((week) => (
      filters.profileId === undefined || week.profileId === filters.profileId
    ))
    .map((week) => {
      const flags: string[] = [];
      if (week.exceptions.hasLongEntry) flags.push('long-entry');
      if (week.exceptions.isHighWeek) flags.push('high-week');
      if (week.exceptions.hasOverCapDay) flags.push('over-cap-day');
      if (week.isHistorical) flags.push('historical');
      if (week.previouslyLockedInBatch) flags.push('previously-paid');

      return {
        team_member: week.displayName,
        week_start_date: week.weekStart,
        status: week.status,
        submission_version: week.submissionVersion,
        submitted_at_utc: week.submittedAtUtc,
        total_hours: round2(week.totalMinutes / 60),
        exception_flags: flags.join(','),
      };
    });
}
