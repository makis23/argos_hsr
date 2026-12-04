// apps/server/src/modules/time/services/entryReads.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type {
  DayEntriesView,
  EntryView,
  LocalDate,
  RecentCombo,
  TimesheetWeekStatus,
  ViewOptions,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { entryColumnsFor, mapEntryRow, mapRecentComboRow } from './entryRowMappers';
import { NotFoundError } from './writeErrors';
import { findProfileByUserId } from './profiles';
import { localDateIn } from './timer';

/** How many pinned recent combinations the entry form shows (TE-07, spec §4.1). */
const RECENT_COMBO_LIMIT = 8;

/** How far back the recent-combination query looks (TE-07). */
const RECENT_COMBO_DAYS = 30;

/**
 * The FROM and JOIN clauses every entry read shares.
 *
 * `clients` and `time_category` are INNER joins because `fk_te_client` and
 * `fk_te_category` guarantee the rows exist; `time_profile` likewise via
 * `fk_te_profile`.
 *
 * `timesheet_week` is a LEFT JOIN and its status is coalesced to `'open'`,
 * and this is THE most important line in the module to get right. An
 * unsubmitted week has NO `timesheet_week` row — Open is the absence of one,
 * and the stored ENUM has only the other three values (parent spec §5.1). An
 * inner join here would silently hide every entry in an unsubmitted week,
 * which is very nearly all of them, and the screen would render an empty day
 * with no error to explain it.
 *
 * The join condition derives the Monday from `local_work_date` rather than
 * reading a stored column, because `time_entry` deliberately has none: the
 * date is already local, so `WEEKDAY` arithmetic needs no timezone conversion
 * and cannot go stale if a member's timezone is later corrected (§13
 * decision 14).
 *
 * Exported for `weekReads.ts`, which needs exactly this join block for its
 * one week-spanning entry query (Task 2) — copying it would let the two
 * drift, which is exactly what a shared join block exists to prevent.
 */
export const ENTRY_FROM = `
    FROM time_entry te
    JOIN time_profile tp ON tp.id = te.profile_id
    JOIN time_category tc ON tc.id = te.category_id
    JOIN clients c ON c.record_id = te.client_record_id
    LEFT JOIN timesheet_week tw
           ON tw.profile_id = te.profile_id
          AND tw.week_start_date = DATE_SUB(te.local_work_date,
                                            INTERVAL WEEKDAY(te.local_work_date) DAY)`;


/**
 * Options for `readDay`, which resolves the caller's own profile id IN ITS OWN
 * QUERY rather than being handed one.
 *
 * Every query in this deployment costs a fixed network round trip — measured at
 * ~200ms from a developer machine through the Cloud SQL proxy, where `SELECT 1`
 * costs the same as the heaviest read in the module. Latency is therefore
 * round-trip COUNT, not query cost, so folding the caller's profile lookup into
 * the read it existed to serve removes a whole trip from the most frequent
 * request in the module.
 */
interface DayReadOptions {
  includeCost: boolean;
  canEditOthers: boolean;
  /** The authenticated user, resolved to a profile id by the query itself. */
  ownUserId: number;
}

/**
 * Whether this caller may change this row.
 *
 * Two independent conditions, both required: the row is theirs or they hold
 * `canEditOthersTime` (TE-08), AND the week is not locked for payment (TS-10).
 * A payment-locked week is unwritable by everyone including an admin — the
 * reopen path in Phase 3 is how an admin gets access, not this flag.
 *
 * Exported so `weekReads.ts` computes `canEdit` for a week's entries with the
 * same rule rather than a second copy of it (do not write a second one).
 */
export function canEditRow(
  rowProfileId: number,
  weekStatus: TimesheetWeekStatus,
  options: ViewOptions,
): boolean {
  const isOwn = rowProfileId === options.ownProfileId;
  if (!isOwn && !options.canEditOthers) return false;
  return weekStatus !== 'payment_locked';
}

function mapRow(row: RowDataPacket, options: ViewOptions): EntryView {
  const weekStatus = String(row.week_status) as TimesheetWeekStatus;
  return mapEntryRow(row, {
    includeCost: options.includeCost,
    canEdit: canEditRow(Number(row.profile_id), weekStatus, options),
    weekStatus,
  });
}

/**
 * The status of the week containing `localWorkDate`, read WITHOUT a lock.
 *
 * Deliberately not `weekStatus.ts`'s `readWeekStatus`, which takes `FOR UPDATE`:
 * that lock exists to protect a caller who is about to WRITE, and taking it on a
 * plain read would hold a gap lock on `uq_tw_profile_week` for the duration of a
 * request that changes nothing. This is a read.
 *
 * The week boundary is expressed with the same `DATE_SUB(..., INTERVAL WEEKDAY(...)
 * DAY)` as `ENTRY_FROM`'s join above, rather than a second derivation of Monday,
 * so a day's entries and its week status can never disagree about which week the
 * day belongs to.
 *
 * A missing row is `'open'` — the absence of a row IS the status (parent spec
 * §5.1), never a not-found.
 */
async function readWeekStatusForDate(
  connection: PoolConnection,
  profileId: number,
  localWorkDate: LocalDate,
): Promise<TimesheetWeekStatus> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT status FROM timesheet_week
      WHERE profile_id = ?
        AND week_start_date = DATE_SUB(?, INTERVAL WEEKDAY(?) DAY)`,
    [profileId, localWorkDate, localWorkDate],
  );

  const row = rows[0];
  return row ? String(row.status) as TimesheetWeekStatus : 'open';
}

/**
 * One member's entries for one local date, with the day's total.
 *
 * The ORDER BY is `created_at` then `id`: entries appear in the order they were
 * logged, and `id` breaks the tie for two entries created inside the same
 * second so the list order is stable across reloads.
 */
export async function readDay(
  profileId: number,
  localWorkDate: LocalDate,
  options: DayReadOptions,
): Promise<DayEntriesView> {
  const columns = entryColumnsFor(options.includeCost);

  const connection = await argosPool.getConnection();
  try {
    // The scalar subquery resolves the CALLER's profile id alongside the day's
    // rows, so the ownership half of `canEdit` costs no second round trip. It is
    // correlated to nothing and MySQL evaluates it once. A caller with no profile
    // yields NULL, which becomes -1 below — no row can match ownership against a
    // negative id, which is exactly right: a manager who has never tracked time
    // may still view a teammate's day, read-only unless they hold
    // `canEditOthersTime`.
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT ${columns.join(', ')}, COALESCE(tw.status, 'open') AS week_status,
              (SELECT tpo.id FROM time_profile tpo WHERE tpo.user_id = ?) AS own_profile_id
         ${ENTRY_FROM}
        WHERE te.profile_id = ? AND te.local_work_date = ?
        ORDER BY te.created_at, te.id`,
      [options.ownUserId, profileId, localWorkDate],
    );

    const entries = rows.map((row) => mapRow(row, {
      includeCost: options.includeCost,
      canEditOthers: options.canEditOthers,
      ownProfileId: row.own_profile_id === null ? -1 : Number(row.own_profile_id),
    }));
    const totalMinutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);

    // Taken from the first row when the day has one: `ENTRY_FROM` already joins
    // `timesheet_week`, so on the common path this costs nothing at all. The
    // separate read happens ONLY for an empty day, which has no row to carry it.
    // Written this way round because latency here is round-trip COUNT, not query
    // cost — an unconditional second query would spend ~200ms re-fetching a value
    // already in hand on every day that has any time logged on it.
    const weekStatus = rows[0] !== undefined
      ? String(rows[0].week_status) as TimesheetWeekStatus
      : await readWeekStatusForDate(connection, profileId, localWorkDate);

    return {
      profileId,
      localWorkDate,
      entries,
      weekStatus,
      totalMinutes,
      // Derived here rather than stored (§13 decision 26). Only a timer stop can
      // produce a day over the cap — a manual entry is rejected — so this is
      // the flag TE-10 asks for, with nothing to go stale when an entry is
      // later edited.
      exceedsDailyCap: totalMinutes > 24 * 60,
    };
  } finally {
    connection.release();
  }
}

/**
 * One entry as a view, on the caller's connection.
 *
 * Used by every write to build both its response and its audit `newValue`, so
 * the shape a caller sees and the shape the trail records cannot drift apart.
 *
 * `forUpdate`, when true, appends `FOR UPDATE OF te` — scoped to `te` alone,
 * not a bare `FOR UPDATE`, for the same reason `timerWrites.ts` writes `FOR
 * UPDATE OF tt` when it joins `clients` and `time_category`: the bare form
 * would also lock the joined `clients`, `time_category`, `time_profile` and
 * `timesheet_week` rows, which are shared far outside this one entry and are
 * not part of the lock order this call site cares about. This flag exists
 * because a PLAIN read after a `FOR UPDATE` on the same row is not the same
 * read: InnoDB's consistent-read view is unaffected by locks the transaction
 * already holds, so a plain `SELECT` can still return the snapshot fixed
 * before the lock, describing an earlier version of the row than the one the
 * lock just confirmed. Callers that need the row's ACTUAL current state after
 * locking it — an authoritative "what is this row right now" read, not an
 * incidental one — must pass `true`.
 */
export async function readEntryViewById(
  connection: PoolConnection,
  entryId: number,
  options: ViewOptions,
  forUpdate = false,
): Promise<EntryView> {
  const columns = entryColumnsFor(options.includeCost);

  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT ${columns.join(', ')}, COALESCE(tw.status, 'open') AS week_status
       ${ENTRY_FROM}
      WHERE te.id = ?${forUpdate ? ' FOR UPDATE OF te' : ''}`,
    [entryId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time entry with id ${entryId}`);
  return mapRow(row, options);
}

/**
 * Who owns an entry and which date it is on, with the row locked.
 *
 * The first thing every update, delete and override does: authorisation needs
 * the owner, and `touchWeek` needs the date. `FOR UPDATE` here is what makes the
 * audited prior value actually the state the write replaces — a plain SELECT
 * under REPEATABLE READ leaves a window for a concurrent edit to land between
 * this read and the write.
 */
export async function readEntryOwner(
  connection: PoolConnection,
  entryId: number,
): Promise<{ profileId: number; localWorkDate: LocalDate }> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT profile_id, local_work_date FROM time_entry WHERE id = ? FOR UPDATE`,
    [entryId],
  );

  const row = rows[0];
  if (!row) throw new NotFoundError(`no time entry with id ${entryId}`);

  const rawDate = row.local_work_date;
  const localWorkDate = rawDate instanceof Date
    ? `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, '0')}-${String(rawDate.getDate()).padStart(2, '0')}`
    : String(rawDate);

  return { profileId: Number(row.profile_id), localWorkDate };
}

/**
 * The member's most-used client-and-category pairs (TE-07).
 *
 * Derived on every request from the last 30 days, with nothing stored — §13
 * decision 9 rejected a stored preference. `asOf` is the member's local today,
 * passed in rather than taken from the server clock, so the window means the
 * same thing as the dates on the entries it counts.
 *
 * `is_selectable = 1` filters out categories that cannot be chosen for new time
 * (AC-15). Without it, a member whose imported history is full of
 * `unclassified_legacy` would be offered it as a shortcut.
 *
 * The LIMIT is a module constant, not a request value, so writing it into the
 * string is not interpolation of caller input.
 */
export async function listRecentCombos(
  profileId: number,
  asOf: LocalDate,
): Promise<RecentCombo[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT te.client_record_id,
              c.name AS client_name,
              te.category_id,
              tc.display_name AS category_display_name,
              COUNT(*) AS use_count
         FROM time_entry te
         JOIN clients c ON c.record_id = te.client_record_id
         JOIN time_category tc ON tc.id = te.category_id
        WHERE te.profile_id = ?
          AND te.local_work_date >= DATE_SUB(?, INTERVAL ${RECENT_COMBO_DAYS} DAY)
          AND tc.is_selectable = 1
        GROUP BY te.client_record_id, c.name, te.category_id, tc.display_name
        ORDER BY use_count DESC, tc.display_name
        LIMIT ${RECENT_COMBO_LIMIT}`,
      [profileId, asOf],
    );

    return rows.map(mapRecentComboRow);
  } finally {
    connection.release();
  }
}

/**
 * The caller's profile id, timezone and local today — everything a daily-log
 * read needs to answer "which member, and which day" — or null when the caller
 * has no profile.
 *
 * This exists so the controller does not import `argosPool`. No other handler in
 * this module touches the pool directly; controllers call services, and the
 * default-date question ("today in the MEMBER's timezone", ME-02) is a read
 * concern, not a routing concern.
 *
 * `today` is `localDateIn(new Date(), profile.timezone)` — deliberately NOT
 * `localToday()` from `../localToday`, whose own doc comment says it is
 * server-local and must not be reused for member-facing time entry. A member in
 * New York must see their own today, not the server's.
 */
export async function resolveOwnDailyContext(
  userId: number,
): Promise<{ profileId: number; timezone: string; today: LocalDate } | null> {
  const connection = await argosPool.getConnection();
  try {
    const profile = await findProfileByUserId(connection, userId);
    if (!profile) return null;

    return {
      profileId: profile.id,
      timezone: profile.timezone,
      today: localDateIn(new Date(), profile.timezone),
    };
  } finally {
    connection.release();
  }
}
