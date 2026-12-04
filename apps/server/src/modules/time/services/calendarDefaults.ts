// apps/server/src/modules/time/services/calendarDefaults.ts
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { LocalDate, TitleDefault } from '@argos/types';
import { argosPool } from '../../../config/database';


/**
 * The suggested client and category for each event title (design D3).
 *
 * ONE round trip for every title at once, never one lookup per event. The
 * suggestion is the caller's own most recent entry carrying that exact note,
 * which is why this needs no storage of its own: it reads what already
 * happened. It works retroactively against imported Harvest history too — a
 * recurring meeting logged in Harvest for two years is pre-filled the first
 * time it is ever clicked in Argos.
 *
 * `alreadyLoggedToday` rides along on the same query (design I4): an event
 * already logged on this date is MARKED, not hidden, because a meeting really
 * can happen twice in a day and hiding it would make the panel lie.
 *
 * Matching is exact on the note. A retitled meeting simply gets no suggestion,
 * which degrades to the feature's day-one behaviour rather than to a wrong one.
 *
 * Joins `time_category` and `clients` the same way `listRecentCombos` in
 * `entryReads.ts` does, and for the same reason: two years of imported
 * Harvest history makes it likely, not merely possible, that a suggestion
 * would otherwise name a category since retired. `tc.is_selectable = 1`
 * excludes it, the same way it excludes `unclassified_legacy` from the recent
 * combos shortcuts. The `clients` join is an INNER JOIN via
 * `fk_te_client`-equivalent existence, so a client record that no longer
 * exists cannot be suggested either.
 *
 * The map is keyed on `note.toLowerCase()`, not the raw note: the column
 * comparison above runs under the table's (case-insensitive) collation, so a
 * stored `standup` matches an incoming `Standup`, but a plain JS map lookup
 * keyed on the raw title would miss that match. Lower-casing both the key
 * here and the lookup at the call site keeps the two in agreement.
 */
export async function suggestDefaults(
  profileId: number,
  titles: string[],
  localDate: LocalDate,
  existing?: PoolConnection,
): Promise<Map<string, TitleDefault>> {
  const result = new Map<string, TitleDefault>();
  if (titles.length === 0) return result;

  const connection = existing ?? await argosPool.getConnection();
  try {
    // `query` (not `execute`) is this codebase's way of expanding an `IN (?)`
    // from an array. The array is the event titles Google returned, and every
    // value is a placeholder — nothing is interpolated.
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT te.note, te.client_record_id, te.category_id,
              MAX(te.local_work_date = ?) AS logged_today
         FROM time_entry te
         JOIN clients c ON c.record_id = te.client_record_id
         JOIN time_category tc ON tc.id = te.category_id
        WHERE te.profile_id = ? AND te.note IN (?) AND tc.is_selectable = 1
        GROUP BY te.note, te.client_record_id, te.category_id
        ORDER BY MAX(te.local_work_date) DESC, MAX(te.id) DESC`,
      [localDate, profileId, titles],
    );

    // The first row per note wins: the ORDER BY put the most recently used
    // client/category combination first.
    for (const row of rows) {
      const note = String(row.note).toLowerCase();
      const seen = result.get(note);
      if (seen) {
        // A later row for the same note only contributes its logged-today flag.
        if (Number(row.logged_today) === 1) seen.alreadyLoggedToday = true;
        continue;
      }
      result.set(note, {
        clientRecordId: Number(row.client_record_id),
        categoryId: Number(row.category_id),
        alreadyLoggedToday: Number(row.logged_today) === 1,
      });
    }

    return result;
  } finally {
    if (!existing) connection.release();
  }
}
