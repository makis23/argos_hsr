// apps/server/src/modules/time/services/reportFilterOptions.ts
import type { RowDataPacket } from 'mysql2/promise';
import type { ReportFilterOptions, TimeCapabilities, TimeCategoryType } from '@argos/types';
import { argosPool } from '../../../config/database';

/**
 * Everything the Reports filter bar needs, on one connection.
 *
 * FOUR round trips, and this endpoint exists precisely to make it four rather
 * than the three separate REQUESTS the screen used to make (`/setup` for
 * capabilities and categories, `/admin/profiles` for members, and nothing at
 * all for roles). Each request pays roughly 556ms of fixed middleware here, so
 * collapsing requests matters far more than collapsing queries — see
 * `entryReads.ts`'s `DayReadOptions` for the same reasoning.
 *
 * Read once when the screen mounts, never per filter change.
 */
export async function readReportFilterOptions(
  capabilities: TimeCapabilities,
): Promise<ReportFilterOptions> {
  const connection = await argosPool.getConnection();
  try {
    // Round trip 1 — the roles that actually exist on entries.
    //
    // DISTINCT `role_snapshot`, never a list of current profile roles: §6.3 and
    // AC-13 make role mean the snapshot, so offering a value that no entry
    // carries would produce a filter that silently matches nothing. Sorted so
    // the dropdown is stable between loads.
    const [roleRows] = await connection.execute<RowDataPacket[]>(
      `SELECT DISTINCT role_snapshot
         FROM time_entry
        WHERE role_snapshot IS NOT NULL AND role_snapshot <> ''
        ORDER BY role_snapshot`,
    );

    // Round trip 2 — clients that have time against them.
    //
    // Scoped to entities with entries rather than all 104 clients: a filter
    // offering a client with no time is noise. INACTIVE CLIENTS ARE INCLUDED
    // DELIBERATELY — 17 of the 47 carrying imported history are inactive and
    // hold 54% of its hours, so an active-only list (which is what the shared
    // `ClientSelector` returns) would hide most of the data on a historical
    // reporting screen.
    const [clientRows] = await connection.execute<RowDataPacket[]>(
      `SELECT c.record_id, c.name, c.status
         FROM clients c
        WHERE EXISTS (SELECT 1 FROM time_entry te WHERE te.client_record_id = c.record_id)
        ORDER BY c.name`,
    );

    // Round trip 3 — the taxonomy. Retired categories are included: they are
    // unselectable for NEW time (AC-15) but 2,800 imported entries carry
    // Unclassified Legacy, and a report that cannot filter to them would make
    // that history unreachable.
    const [categoryRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id, display_name, category_type FROM time_category ORDER BY display_order',
    );

    // Round trip 4 — the roster, for ANY caller who may view time.
    //
    // This was admin-only, on the reasoning that no endpoint a member may call
    // returns the roster. That reasoning does not hold: `team-time` is
    // ungated (`exportColumnsFor`), so a plain member already receives
    // `tp.display_name` on every row of a report covering the whole company.
    // Withholding the list here hid the Team member filter
    // (`ReportFilterBar`'s `showMember`) without making a single name private,
    // which left a member unable to narrow a report they could already read in
    // full.
    const members: ReportFilterOptions['members'] = [];
    const [memberRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id, display_name, is_active FROM time_profile ORDER BY is_active DESC, display_name',
    );
    for (const row of memberRows) {
      members.push({
        profileId: Number(row.id),
        displayName: String(row.display_name),
        isActive: Number(row.is_active) === 1,
      });
    }

    return {
      capabilities,
      roles: roleRows.map((row) => String(row.role_snapshot)),
      clients: clientRows.map((row) => ({
        clientRecordId: Number(row.record_id),
        clientName: row.name === null ? null : String(row.name),
        isActive: String(row.status ?? '') === 'Active',
      })),
      categories: categoryRows.map((row) => ({
        id: Number(row.id),
        displayName: String(row.display_name),
        categoryType: String(row.category_type) as TimeCategoryType,
      })),
      members,
    };
  } finally {
    connection.release();
  }
}
