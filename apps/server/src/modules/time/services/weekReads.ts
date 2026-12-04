// apps/server/src/modules/time/services/weekReads.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  EntryView, LocalDate, TimesheetWeekStatus, WeekCategoryTotal, WeekClientTotal,
  WeekDayGroup, WeekOutstandingRow, WeekView,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { ENTRY_FROM, canEditRow } from './entryReads';
import { entryColumnsFor, mapEntryRow } from './entryRowMappers';
import { mapProfileRow, mapRateRow } from './rowMappers';
import { resolveRateFor } from './rates';
import { readProfileById } from './profiles';
import { expectedWeekStarts, weekStartFor, weekEndFor } from './weeks';
import { computeWeekExceptions, isHistoricalWeek } from './weekRules';
import { isHighWeek, isLongEntry } from './validation';

/**
 * Options for `readWeek`, deliberately mirroring Phase 2's `DayReadOptions`
 * (see `entryReads.ts`) rather than taking a pre-resolved profile id: the
 * ownership half of `canEdit` is resolved by the query itself, so the caller
 * of this read never pays a separate round trip just to learn who they are.
 */
interface WeekReadOptions {
  includeCost: boolean;
  canEditOthers: boolean;
  /** The authenticated user, resolved to a profile id by the entries query. */
  ownUserId: number;
}

/**
 * One day added to a LocalDate, staying inside its own substrate.
 *
 * `weeks.ts` documents three sibling formatters, none of them exported and
 * none of them meant to be shared across files (`rowMappers.ts` for driver
 * DATE output, `weeks.ts` itself for UTC-anchored calendar arithmetic,
 * `localToday.ts` for `new Date()`). This is a fourth, small and local to this
 * file, doing exactly what `weeks.ts` does internally: parse 'YYYY-MM-DD' as a
 * UTC-midnight instant, add whole days, and format back from UTC components.
 * `Date.UTC` rolls month and year boundaries over correctly, so no case
 * analysis is needed for "last day of the month" or "end of year".
 */
function addDays(localDate: LocalDate, days: number): LocalDate {
  const parts = localDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * One member's one week, for the review-and-submit screen.
 *
 * FOUR round trips on this connection, each paying for something the others
 * cannot supply:
 *
 * 1. The profile (`readProfileById`) — needed for `trackingStartDate`, which
 *    decides `isHistorical`. Nothing else read here carries it.
 * 2. The profile's rate rows with `effective_from <= weekStart` — resolved
 *    with `resolveRateFor` (AC-13: the rate effective THAT WEEK, never
 *    today's, so promoting someone does not retroactively rewrite last
 *    quarter's utilization). If no rate resolves — the week precedes every
 *    rate row — `expectedWeeklyHours` is 0, which `isHighWeek` treats as "no
 *    expectation" rather than an error, so the high-week flag is simply
 *    false. That 0 is correct, not a bug; it is documented here because it
 *    looks like one.
 * 3. The week's own status/version/submitted-at, plus whether a timer is
 *    running, from ONE always-one-row query. This cannot be folded into the
 *    entries query below because a week with zero entries — the empty-week
 *    case this task exists to render correctly — would then carry no week
 *    status at all. The derived one-row table on the left of the LEFT JOIN
 *    guarantees exactly one result row regardless of whether a
 *    `timesheet_week` row exists, so `'open'` and "no timer" both come back
 *    as themselves rather than as an absent result set the caller has to
 *    special-case. The timer check rides along on the same trip (TS-04
 *    refuses submission while a timer runs; the screen must say so before
 *    the member tries) rather than costing a fifth round trip.
 * 4. The week's entries, ONE query filtered by `local_work_date BETWEEN`
 *    `weekStartFor`/`weekEndFor`, grouped into days in JavaScript. Latency in
 *    this deployment is round-trip COUNT, not query cost (see
 *    `DayReadOptions` in `entryReads.ts`): seven day-queries would be seven
 *    times the cost for the same rows. Every one of the seven days appears in
 *    `days`, in order, even with zero entries — a member looking at a week
 *    needs to see the empty days, not just the ones with time on them.
 *
 * Cost columns are chosen by `entryColumnsFor(options.includeCost)` before any
 * row is read, never selected then blanked (Requirements §4.2 restricts cost
 * from all team members, including on their own rows).
 *
 * Totals by client and by category are computed here in JavaScript from the
 * entries this function already read — no extra query for either.
 *
 * `existing`, when supplied, is used in place of acquiring a fresh connection,
 * and is NOT released here — the caller owns it and releases it. This function
 * takes no lock (every query below is a plain read), so running it on a
 * caller's own open transaction is safe. It exists because `submitWeek`
 * (`weekWrites.ts`) used to call this with no connection while holding one of
 * its own, open, mid-transaction: that nests a SECOND pool acquisition inside
 * an open transaction, and the production pool is `connectionLimit: 5` with
 * `waitForConnections: true` and no `queueLimit`, so the wait for that second
 * connection is unbounded. Five concurrent submissions can each hold one
 * connection and each wait on a sixth that never comes — a permanent hang.
 * Because that is a POOL wait, not a lock wait, `innodb_lock_wait_timeout`
 * never fires to break it, so the five stuck transactions hold their
 * `timesheet_week` locks forever and every entry write, timer stop and
 * payment batch queues up behind them. Passing `existing` avoids the second
 * acquisition entirely.
 */
export async function readWeek(
  profileId: number,
  weekStart: LocalDate,
  options: WeekReadOptions,
  existing?: PoolConnection,
): Promise<WeekView> {
  const start = weekStartFor(weekStart);
  const end = weekEndFor(weekStart);
  const columns = entryColumnsFor(options.includeCost);

  const connection = existing ?? await argosPool.getConnection();
  try {
    const profile = await readProfileById(connection, profileId);

    // "greatest effective_from at or before the WEEK's Monday" — see AC-13 in
    // the doc comment above. `resolveRateFor` is the entry-write path's own
    // rule (services/rates.ts); reused here rather than re-expressed.
    const [rateRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, profile_id, effective_from, role_name, expected_weekly_hours,
              cost_rate, billable_rate
         FROM time_profile_rate
        WHERE profile_id = ? AND effective_from <= ?
        ORDER BY effective_from`,
      [profileId, start],
    );
    const rates = rateRows.map(mapRateRow);
    const resolvedRate = resolveRateFor(rates, start);
    // See round trip 2 above: 0 here means "no rate resolves for this week",
    // not an error, and `computeWeekExceptions` treats it as no expectation.
    const expectedWeeklyHours = resolvedRate === null ? 0 : resolvedRate.expectedWeeklyHours;

    // Always exactly one row: the derived one-row table on the left of the
    // LEFT JOIN exists regardless of whether `timesheet_week` has a matching
    // row, so an unsubmitted week's absence comes back as itself (`'open'`,
    // null version, null submitted-at) rather than as zero result rows.
    const [weekRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COALESCE(tw.status, 'open') AS status,
              tw.submission_version AS submission_version,
              DATE_FORMAT(tw.submitted_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS submitted_at_iso,
              EXISTS(SELECT 1 FROM time_timer tt WHERE tt.profile_id = x.profile_id)
                AS timer_running
         FROM (SELECT ? AS profile_id, ? AS week_start_date) x
         LEFT JOIN timesheet_week tw
                ON tw.profile_id = x.profile_id AND tw.week_start_date = x.week_start_date`,
      [profileId, start],
    );
    const weekRow = weekRows[0];
    // The derived one-row table on the left of the LEFT JOIN guarantees this
    // query always returns exactly one row; a missing row would mean the
    // query itself is broken, not that the week is unsubmitted.
    if (!weekRow) throw new Error('readWeek: the week-status query returned no row');
    const status = String(weekRow.status) as TimesheetWeekStatus;
    const submissionVersion = weekRow.submission_version === null
      ? null
      : Number(weekRow.submission_version);
    const submittedAtUtc = weekRow.submitted_at_iso === null
      ? null
      : String(weekRow.submitted_at_iso);
    const timerRunning = Boolean(weekRow.timer_running);

    // ONE query for the whole week's entries, not seven for the days (see the
    // doc comment above). The scalar subquery resolves the CALLER's own
    // profile id alongside the week's rows, exactly as `readDay` does, so the
    // ownership half of `canEdit` costs no extra round trip.
    const [entryRows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${columns.join(', ')}, COALESCE(tw.status, 'open') AS week_status,
              (SELECT tpo.id FROM time_profile tpo WHERE tpo.user_id = ?) AS own_profile_id
         ${ENTRY_FROM}
        WHERE te.profile_id = ? AND te.local_work_date BETWEEN ? AND ?
        ORDER BY te.local_work_date, te.created_at, te.id`,
      [options.ownUserId, profileId, start, end],
    );

    const entries: EntryView[] = entryRows.map((row) => {
      const rowWeekStatus = String(row.week_status) as TimesheetWeekStatus;
      const ownProfileId = row.own_profile_id === null ? -1 : Number(row.own_profile_id);
      return mapEntryRow(row, {
        includeCost: options.includeCost,
        canEdit: canEditRow(Number(row.profile_id), rowWeekStatus, {
          includeCost: options.includeCost,
          canEditOthers: options.canEditOthers,
          ownProfileId,
        }),
        weekStatus: rowWeekStatus,
      });
    });

    const byLocalDate = new Map<LocalDate, EntryView[]>();
    for (const entry of entries) {
      const list = byLocalDate.get(entry.localWorkDate);
      if (list) {
        list.push(entry);
      } else {
        byLocalDate.set(entry.localWorkDate, [entry]);
      }
    }

    // All seven days, in order, even the ones with nothing on them — a member
    // looking at a week needs to see the empty days.
    const days: WeekDayGroup[] = [];
    const minutesByDate: Record<LocalDate, number> = {};
    for (let offset = 0; offset < 7; offset += 1) {
      const localDate = addDays(start, offset);
      const dayEntries = byLocalDate.get(localDate) ?? [];
      const totalMinutes = dayEntries.reduce((sum, entry) => sum + entry.minutes, 0);
      days.push({ localDate, entries: dayEntries, totalMinutes });
      minutesByDate[localDate] = totalMinutes;
    }

    const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);

    const exceptions = computeWeekExceptions({
      entryMinutes: entries.map((entry) => entry.minutes),
      minutesByDate,
      expectedWeeklyHours,
    });

    // Grouped in JavaScript from the rows already read — no extra query for
    // either total. Sorted by descending minutes (most time first) with the
    // name as a tie-break, for the "where did the hours go" summary.
    const clientTotals = new Map<number, WeekClientTotal>();
    const categoryTotals = new Map<number, WeekCategoryTotal>();
    for (const entry of entries) {
      const client = clientTotals.get(entry.clientRecordId);
      if (client) {
        client.totalMinutes += entry.minutes;
      } else {
        clientTotals.set(entry.clientRecordId, {
          clientRecordId: entry.clientRecordId,
          clientName: entry.clientName,
          totalMinutes: entry.minutes,
        });
      }

      const category = categoryTotals.get(entry.categoryId);
      if (category) {
        category.totalMinutes += entry.minutes;
      } else {
        categoryTotals.set(entry.categoryId, {
          categoryId: entry.categoryId,
          categoryDisplayName: entry.categoryDisplayName,
          totalMinutes: entry.minutes,
        });
      }
    }

    const byClient = [...clientTotals.values()].sort((a, b) => (
      b.totalMinutes - a.totalMinutes
      || (a.clientName ?? '').localeCompare(b.clientName ?? '')
    ));
    const byCategory = [...categoryTotals.values()].sort((a, b) => (
      b.totalMinutes - a.totalMinutes
      || a.categoryDisplayName.localeCompare(b.categoryDisplayName)
    ));

    return {
      profileId,
      weekStart: start,
      weekEnd: end,
      status,
      submissionVersion,
      submittedAtUtc,
      days,
      totalMinutes,
      exceptions,
      isHistorical: isHistoricalWeek(start, profile.trackingStartDate),
      timerRunning,
      byClient,
      byCategory,
    };
  } finally {
    if (!existing) connection.release();
  }
}

/**
 * The submission dashboard: every active profile's every expected week in
 * `range`, whether or not `timesheet_week` has a row for it.
 *
 * WHY THIS IS NOT AN ORDINARY QUERY: an unsubmitted week has no
 * `timesheet_week` row at all — `'open'` is the absence of a row, and the
 * stored ENUM holds only `submitted`, `resubmission_required` and
 * `payment_locked` (TS-02). The set of weeks that SHOULD exist cannot be
 * selected, only generated, so this function drives the composition off
 * `expectedWeekStarts(range.from, range.to)` (`weeks.ts`) — every Monday in
 * the range — and coalesces a missing row to `'open'` in JavaScript.
 *
 * FIVE round trips on this connection, and the count is FIXED: it does not
 * grow with the number of active profiles or the number of weeks in `range`.
 * A query per profile or per week was rejected outright — at ~200ms per
 * round trip through the Cloud SQL proxy, 29 profiles times a year of weeks
 * would be tens of thousands of round trips for a dashboard load. Instead:
 *
 * 1. Active profiles (`display_name`, `tracking_start_date`, `is_paid_hourly`)
 *    — the cross product's other axis, and what `isHistoricalWeek` needs.
 * 2. Hours per profile per week, GROUPED IN SQL. `time_entry` deliberately
 *    has no stored `week_start_date` (see `weeks.ts`), so the Monday is
 *    derived with `DATE_SUB(local_work_date, INTERVAL WEEKDAY(local_work_date)
 *    DAY)` — plain arithmetic on an already-local date, which cannot go stale
 *    if a profile's timezone is corrected later. `MAX(minutes)` rides along
 *    so `isLongEntry` has what it needs without a second pass over every row
 *    (see decision below).
 * 3. The `timesheet_week` rows that DO exist, for status, version, and
 *    submitted-at — never all of them, only ones whose Monday falls in
 *    range.
 * 4. Per-CALENDAR-DATE totals that breach the 24-hour cap, for
 *    `hasOverCapDay` (see the decision below) — filtered with `HAVING` to the
 *    handful of rows that actually breach it, not every date logged.
 * 5. Every rate row for these profiles, resolved per profile-week in
 *    JavaScript with `resolveRateFor` (`services/rates.ts`) — the same
 *    "greatest effective_from at or before the week" rule `readWeek` uses.
 *    A rate query per week was explicitly rejected; a profile's rate history
 *    is a handful of rows, read once and reused for every week that profile
 *    has in range.
 *
 * THE hasOverCapDay DECISION (recorded here per the task brief): query 2
 * groups by week, so it cannot carry per-date totals, and there were two
 * defensible ways to get `hasOverCapDay` anyway. This function adds query 4
 * — a fourth grouped round trip, filtered with `HAVING SUM(minutes) > 1440`
 * so it returns only breaching dates — rather than the alternative (report
 * only `hasLongEntry`/`isHighWeek` here and let `readWeek`'s per-date map
 * report all three). The fourth query stays O(1) in the same sense as the
 * other four: one extra round trip regardless of how many profiles or weeks
 * are in range, and TE-09 makes an over-cap day rare in practice (a manual
 * entry that would create one is rejected outright at write time; only a
 * timer stop can leave one), so the query is cheap to run and cheap in rows
 * returned. That trade was judged worth an accurate flag on the dashboard
 * itself rather than a flag the caller must re-derive from a second read.
 *
 * `options.includeCost` gates `laborCost` (TS-08): "submitted, outstanding,
 * resubmission-required, and payment-locked weeks with total hours, exception
 * flags, AND PAYMENT-READY AMOUNTS" names this surface, not only the Phase 4
 * payment-prep export — parent spec §5.5 makes that export the OUTPUT of
 * locking, so an amount visible only there would mean approving a lock before
 * seeing what it is worth. `laborCost` is null, never 0, when the flag is
 * false: 0 is a real amount (an unpaid or zero-hour week), and the dashboard
 * cannot otherwise tell "free week" from "not allowed to know". Computed from
 * query 2's `cost_rate_snapshot` sum — the rate that WAS in effect that week
 * (AC-13) — never the profile's current rate, and rounded once at the end in
 * JS rather than per entry, for the reason `entryRowMappers.ts`'s `money`
 * helper documents.
 *
 * HISTORICAL WEEKS (design D2): a week before a profile's
 * `tracking_start_date` is returned WITH its hours and flags, flagged
 * `isHistorical: true` — never filtered out here. TS-12 and HM-08 forbid
 * imported Harvest history from generating outstanding submission tasks;
 * they do not forbid it being visible. Excluding historical weeks from the
 * OUTSTANDING COUNT is the caller's job, at the call site that actually knows
 * what "outstanding" means for its screen; filtering here would make ~950
 * imported weeks (33 weeks x 29 profiles) simply invisible, not merely
 * uncounted, which is a different and worse failure than the one TS-12 and
 * HM-08 guard against.
 */
export async function listOutstandingWeeks(
  range: { from: LocalDate; to: LocalDate },
  options: { includeCost: boolean },
): Promise<WeekOutstandingRow[]> {
  const weeks = expectedWeekStarts(range.from, range.to);
  if (weeks.length === 0) return [];

  // The entry-bearing range can extend beyond `range` itself: `range.from`
  // may fall mid-week, and that week's Monday-through-Sunday entries are
  // still needed to total its hours correctly. Same reasoning at the tail.
  const entryRangeStart = weekStartFor(range.from);
  const entryRangeEnd = weekEndFor(range.to);
  // Same bounds as `weeks[0]`/`weeks[weeks.length - 1]` by construction
  // (`expectedWeekStarts` starts at `weekStartFor(range.from)` and ends at
  // `weekStartFor(range.to)`), computed directly rather than indexed so
  // `noUncheckedIndexedAccess` does not force these into `LocalDate | undefined`.
  const mondayRangeStart = weekStartFor(range.from);
  const mondayRangeEnd = weekStartFor(range.to);

  const connection = await argosPool.getConnection();
  try {
    // Round trip 1.
    const [profileRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, user_id, display_name, timezone, is_paid_hourly,
              is_active, tracking_start_date
         FROM time_profile
        WHERE is_active = 1
        ORDER BY display_name`,
    );
    const profiles = profileRows.map(mapProfileRow);
    if (profiles.length === 0) return [];
    const profileIds = profiles.map((profile) => profile.id);

    // Round trip 2: hours, the longest single entry, and labor cost, grouped
    // by the derived Monday. GROUP BY may reference the SELECT alias in
    // MySQL, so the derivation is written once. Cost is summed from
    // `cost_rate_snapshot` — the rate that WAS in effect, never the current
    // one (AC-13) — and rounded once at the end in JS rather than per entry,
    // for the reason `entryRowMappers.ts`'s `money` helper documents.
    const [hoursRows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.profile_id AS profile_id,
              DATE_FORMAT(
                DATE_SUB(te.local_work_date, INTERVAL WEEKDAY(te.local_work_date) DAY),
                '%Y-%m-%d'
              ) AS week_start,
              SUM(te.minutes) AS total_minutes,
              MAX(te.minutes) AS longest_entry_minutes,
              SUM(te.minutes * te.cost_rate_snapshot) / 60 AS raw_labor_cost
         FROM time_entry te
        WHERE te.local_work_date BETWEEN ? AND ?
        GROUP BY te.profile_id, week_start`,
      [entryRangeStart, entryRangeEnd],
    );

    // Round trip 3: the timesheet_week rows that DO exist. A missing row for
    // a profile-week combination means 'open' — coalesced below, not here,
    // because there is no row for SQL to coalesce. `submitted_at_utc` is
    // formatted as an explicit UTC string in SQL, not left as a DATETIME for
    // the driver to hand back — mysql2 parses DATETIME in the Node process's
    // local zone, and this module has been bitten by mixing date substrates
    // before (see `weeks.ts`/`rowMappers.ts`'s own warnings).
    // `previously_locked_in_batch`: a correlated `EXISTS` against
    // `payment_batch_week`, populating `WeekOutstandingRow.previouslyLockedInBatch`
    // (see that field's doc comment in packages/types for why a reopened week
    // being silently re-payable needs a signal here at all).
    // `payment_batch_week`'s primary key is `(batch_id, timesheet_week_id)`, so
    // this subquery's `WHERE pbw.timesheet_week_id = tw.id` cannot use that
    // index — `timesheet_week_id` is not the LEADING column of any index on
    // that table, and a composite index only serves a lookup on a prefix of
    // its columns, not an arbitrary one. Given as fact, not fixed here: no DDL
    // is permitted, so this is a full scan of `payment_batch_week` per
    // candidate week. That table only grows one row per (batch, week) pair
    // Payroll ever locks, which is a small, slow-growing table compared to
    // `time_entry`, so the cost was judged acceptable rather than a reason to
    // withhold the signal.
    const [weekRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, profile_id,
              DATE_FORMAT(week_start_date, '%Y-%m-%d') AS week_start,
              status, submission_version,
              DATE_FORMAT(submitted_at_utc, '%Y-%m-%dT%H:%i:%sZ') AS submitted_at_iso,
              EXISTS(
                SELECT 1 FROM payment_batch_week pbw WHERE pbw.timesheet_week_id = tw.id
              ) AS previously_locked_in_batch
         FROM timesheet_week tw
        WHERE tw.week_start_date BETWEEN ? AND ?`,
      [mondayRangeStart, mondayRangeEnd],
    );

    // Round trip 4: see the hasOverCapDay decision in the doc comment above.
    // HAVING keeps this to only the dates that actually breach the cap.
    const [overCapRows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.profile_id AS profile_id,
              DATE_FORMAT(te.local_work_date, '%Y-%m-%d') AS local_work_date
         FROM time_entry te
        WHERE te.local_work_date BETWEEN ? AND ?
        GROUP BY te.profile_id, te.local_work_date
       HAVING SUM(te.minutes) > 1440`,
      [entryRangeStart, entryRangeEnd],
    );

    // Round trip 5: every rate row for these profiles, resolved per
    // profile-week in JavaScript below. `query` (not `execute`) is this
    // codebase's established way to expand an `IN (?)` placeholder from an
    // array — see e.g. `materialize.service.ts` — and the array is built
    // from round trip 1's own result, never from caller input.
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
      totalMinutes: number; longestEntryMinutes: number; laborCost: number;
    }>();
    for (const row of hoursRows) {
      hoursByKey.set(key(Number(row.profile_id), String(row.week_start) as LocalDate), {
        totalMinutes: Number(row.total_minutes),
        longestEntryMinutes: Number(row.longest_entry_minutes),
        // DECIMAL arithmetic in SQL still comes back as a string over the
        // driver — converted deliberately here, not relied on to coerce.
        laborCost: Math.round(Number(row.raw_labor_cost) * 100) / 100,
      });
    }

    const weekRowByKey = new Map<string, {
      id: number; status: TimesheetWeekStatus; version: number | null; submittedAtUtc: string | null;
      previouslyLockedInBatch: boolean;
    }>();
    for (const row of weekRows) {
      weekRowByKey.set(key(Number(row.profile_id), String(row.week_start) as LocalDate), {
        id: Number(row.id),
        status: String(row.status) as TimesheetWeekStatus,
        version: row.submission_version === null ? null : Number(row.submission_version),
        submittedAtUtc: row.submitted_at_iso === null ? null : String(row.submitted_at_iso),
        previouslyLockedInBatch: Boolean(row.previously_locked_in_batch),
      });
    }

    const overCapKeys = new Set<string>();
    for (const row of overCapRows) {
      const localWorkDate = String(row.local_work_date) as LocalDate;
      overCapKeys.add(key(Number(row.profile_id), weekStartFor(localWorkDate)));
    }

    const ratesByProfile = new Map<number, ReturnType<typeof mapRateRow>[]>();
    for (const row of rateRows) {
      const rate = mapRateRow(row);
      const existing = ratesByProfile.get(rate.profileId);
      if (existing) {
        existing.push(rate);
      } else {
        ratesByProfile.set(rate.profileId, [rate]);
      }
    }

    const result: WeekOutstandingRow[] = [];
    for (const profile of profiles) {
      const profileRates = ratesByProfile.get(profile.id) ?? [];
      for (const weekStart of weeks) {
        const rowKey = key(profile.id, weekStart);
        const hours = hoursByKey.get(rowKey)
          ?? { totalMinutes: 0, longestEntryMinutes: 0, laborCost: 0 };
        const existingWeek = weekRowByKey.get(rowKey);
        const status = existingWeek?.status ?? 'open';
        const submissionVersion = existingWeek?.version ?? null;
        const submittedAtUtc = existingWeek?.submittedAtUtc ?? null;

        const resolvedRate = resolveRateFor(profileRates, weekStart);
        // See `readWeek`'s round trip 2 above: 0 means "no rate resolves for
        // this week", which `isHighWeek` treats as no expectation, not an error.
        const expectedWeeklyHours = resolvedRate === null ? 0 : resolvedRate.expectedWeeklyHours;

        result.push({
          profileId: profile.id,
          displayName: profile.displayName,
          weekStart,
          status,
          submissionVersion,
          totalMinutes: hours.totalMinutes,
          exceptions: {
            hasLongEntry: isLongEntry(hours.longestEntryMinutes),
            isHighWeek: isHighWeek(hours.totalMinutes, expectedWeeklyHours),
            hasOverCapDay: overCapKeys.has(rowKey),
          },
          isHistorical: isHistoricalWeek(weekStart, profile.trackingStartDate),
          isPaidHourly: profile.isPaidHourly,
          // Null rather than 0 when withheld: 0 is a real amount, and the
          // dashboard cannot otherwise distinguish "free week" from "not
          // allowed to know" (see the field's doc comment in packages/types).
          laborCost: options.includeCost ? hours.laborCost : null,
          submittedAtUtc,
          // Null exactly when `existingWeek` is undefined — an 'open' week has
          // no `timesheet_week` row to have an id (see the field's doc comment
          // in packages/types). This is the one place this function surfaces
          // the row's own surrogate key, because `POST /weeks/:id/reopen` is
          // keyed on it.
          timesheetWeekId: existingWeek?.id ?? null,
          // False exactly when `existingWeek` is undefined too — an 'open' week
          // has no `timesheet_week` row and so cannot appear in
          // `payment_batch_week` either. See the field's doc comment in
          // packages/types for what this signals and why.
          previouslyLockedInBatch: existingWeek?.previouslyLockedInBatch ?? false,
        });
      }
    }

    return result;
  } finally {
    connection.release();
  }
}
