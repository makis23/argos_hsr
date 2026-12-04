// apps/server/src/modules/dev-tools/feed-data-tool/export-cascade.ts
//
// Seven tables carry an ON DELETE CASCADE foreign key to feed_data_collection,
// so the engine cleans them up on its own. Five more reference a collection —
// or an export — with no constraint at all, and those are the ones that leak:
// deleting a collection left its exports behind entirely, and deleting an
// export stranded its pushed state and run history.
//
// Both delete paths route through here so the set of dependants is written
// down once.

import { RowDataPacket } from 'mysql2/promise';
import type { CascadeConnection } from '@argos/types';


/**
 * Delete exports and everything that hangs off them.
 *
 * Nothing has a foreign key to feed_export, so the children must be removed
 * explicitly and in this order — deleting the export first would leave them
 * unreachable, which is where the existing stranded pushed-state rows came
 * from. Run history goes with the export: it describes an export that will no
 * longer exist, and feed_activity_log already behaves this way via its own
 * cascade.
 */
export async function deleteExportsCascade(
  connection: CascadeConnection,
  exportIds: number[]
): Promise<void> {
  // `IN ()` is not valid SQL, so an empty set must issue nothing at all.
  if (exportIds.length === 0) return;

  await connection.query(`DELETE FROM feed_export_pushed_state WHERE export_id IN (?)`, [exportIds]);
  await connection.query(`DELETE FROM feed_export_run WHERE export_id IN (?)`, [exportIds]);
  await connection.query(`DELETE FROM feed_export WHERE id IN (?)`, [exportIds]);
}

/**
 * Delete the rows that reference a collection without a foreign key.
 *
 * feed_import_run, feed_materialized_row and feed_collection_lock all carry a
 * data_collection_id the engine will not cascade for us.
 */
export async function deleteCollectionStrays(
  connection: CascadeConnection,
  collectionId: number
): Promise<void> {
  await connection.query(`DELETE FROM feed_import_run WHERE data_collection_id = ?`, [collectionId]);
  await connection.query(`DELETE FROM feed_materialized_row WHERE data_collection_id = ?`, [collectionId]);
  await connection.query(`DELETE FROM feed_collection_lock WHERE data_collection_id = ?`, [collectionId]);
}

/** Ids of every export belonging to a collection. */
export async function exportIdsForCollection(
  connection: CascadeConnection,
  collectionId: number
): Promise<number[]> {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT id FROM feed_export WHERE data_collection_id = ?`,
    [collectionId]
  );
  return rows.map(row => row.id as number);
}
