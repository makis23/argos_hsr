// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-fingerprint.ts

import crypto from 'crypto';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import type { FingerprintImportInput } from '@argos/types';

/**
 * Content fingerprints, used to skip a materialize whose inputs are all
 * identical to those of the previous successful one.
 *
 * The dominant cost of a materialize is reading and JSON-parsing every staging
 * payload in the collection, and it is paid whether or not anything changed:
 * HockeyMonkey re-reads ~702 MB every hour to produce zero changed rows, and
 * MyBinding re-reads ~1.2 GB to change as few as 3 rows out of 46,265.
 *
 * Staging content is only ever written by Phase A of the import pipeline
 * (filled in a shadow table, then swapped live by RENAME in
 * import-pipeline.service.ts — verified to be the only writer), which already
 * computes a per-row hash on its way past. Folding those
 * into a single value there is free. Recomputing them here would mean the
 * full-table read this is meant to avoid.
 */


/**
 * One import's staged content, reduced to a single value straight from its
 * staging table.
 *
 * Commutative (count + xor + sum) because source adapters make no guarantee
 * about row order: two fetches of unchanged data can stage identical rows in a
 * different sequence, and a sequence-sensitive digest would call that a change
 * and skip nothing.
 *
 * Reading only `raw_hash` keeps this cheap — measured at 0.34-0.43s even on a
 * 241 MB staging table, against materializes that run for 50-380s. COALESCE
 * onto the row key so a row with a NULL hash (possible: the column is
 * nullable) still contributes, rather than being silently ignored by the
 * aggregates.
 *
 * An earlier version accumulated this in Phase A and stored it in the run's
 * metrics. That looked free but was wrong: a collection also contains imports
 * that rarely or never re-run — one-time CSV uploads such as coll 73's "HM
 * Feed Upload (Raw)" — and those had no recorded value, so the whole
 * collection fingerprint came back null and never skipped. Deriving it here
 * covers every import regardless of when it last ran, and needs no warm-up run
 * after a deploy.
 */
async function getStagingFingerprint(importId: number): Promise<string | null> {
  try {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n,
              BIT_XOR(CRC32(COALESCE(raw_hash, external_row_key))) AS x,
              SUM(CRC32(COALESCE(raw_hash, external_row_key)))     AS s
         FROM \`feed_import_staging_${importId}\``
    );
    const r = rows[0];
    if (!r) return null;
    return `${Number(r.n ?? 0)}:${String(r.x ?? 0)}:${String(r.s ?? 0)}`;
  } catch (error: any) {
    // No staging table yet — the import has never run. Cannot prove unchanged.
    if (error?.code === 'ER_NO_SUCH_TABLE') return null;
    throw error;
  }
}

async function getStagingFingerprints(
  importIds: number[]
): Promise<Map<number, string | null>> {
  const result = new Map<number, string | null>();
  for (const id of importIds) {
    if (!Number.isInteger(id)) { result.set(id, null); continue; }
    result.set(id, await getStagingFingerprint(id));
  }
  return result;
}

/**
 * One value covering every input to the merge: staged content, field mappings,
 * column selection, join configuration and the per-import merge flags.
 *
 * Returns null when any import lacks a staged fingerprint — the caller must
 * treat that as "cannot prove unchanged" and materialize.
 */
export async function computeCollectionFingerprint(
  imports: FingerprintImportInput[],
  viewConfig: unknown
): Promise<string | null> {
  const stagingFps = await getStagingFingerprints(imports.map(i => i.importId));

  const parts: string[] = [];
  for (const imp of [...imports].sort((a, b) => a.importId - b.importId)) {
    const staged = stagingFps.get(imp.importId);
    if (!staged) return null;

    const mappings = Array.from(imp.internalToSource.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([internal, source]) => `${internal}>${source}`)
      .join(',');

    parts.push([
      imp.importId,
      staged,
      imp.type ?? '',
      imp.rowHandling ?? '',
      imp.concatDelimiter ?? '',
      imp.isEnabled,
      [...imp.selectedColumns].sort().join(','),
      mappings,
    ].join('|'));
  }

  // The view config decides joins, primary import and primary key field, none
  // of which are visible in the per-import parts above.
  parts.push(`view:${JSON.stringify(viewConfig ?? null)}`);

  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
}

/**
 * The fingerprint recorded by the last materialize that actually completed for
 * this collection. Skipped runs record it too, so a long unchanged streak keeps
 * comparing against the same value rather than decaying back to a full run.
 */
export async function getLastCollectionFingerprint(
  dataCollectionId: number
): Promise<string | null> {
  // JSON_TYPE, not IS NOT NULL: a run that could not compute a fingerprint
  // stores JSON null, and `JSON null IS NOT NULL` is true in MySQL. That row
  // would come back as the literal string "null" and compare equal to the next
  // run's "null", skipping a materialize that should have run.
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(metrics, '$.collectionFingerprint')) AS fp
       FROM feed_import_run
      WHERE data_collection_id = ?
        AND materialize_status = 'success'
        AND JSON_TYPE(JSON_EXTRACT(metrics, '$.collectionFingerprint')) = 'STRING'
      ORDER BY created_at DESC, run_id DESC
      LIMIT 1`,
    [dataCollectionId]
  );
  const fp = rows[0]?.fp;
  return typeof fp === 'string' && fp.length > 0 ? fp : null;
}
