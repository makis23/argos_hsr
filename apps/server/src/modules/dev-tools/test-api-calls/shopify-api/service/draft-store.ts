// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/draft-store.ts
//
// Row-level access to shopify_activity_log_draft — one row per generated
// draft, replacing the shopify_activity_log.drafts JSON blob (the second and
// last blob of the old architecture; the scan cache was the first).
//
// These rows ARE the drafts store. The shopify_activity_log.drafts JSON
// blob is retired: nothing writes it and nothing reads it (the column can be
// dropped once the cutover soaks — the 2026-08 backfill verified every blob
// draft row-for-row before the flip). Unlike the scan cache, drafts are NOT
// rebuildable — they are paid-for LLM output — so writes here are
// authoritative and FATAL on failure, never best-effort.
//
// LAYERING: same level as resource-store.ts — imports only argosPool,
// ./types, ./resource-store (pure id helpers) and ../seo-rules. Never
// ./core, never ./activity-log (activity-log imports US).

import { argosPool } from '../../../../../config/database';
import { maskFromIssueLabels, issueLabelsFromMask } from '../seo-rules';
import { gidFromNumericId, numericIdFromGid, resourceTypeFromGid } from './resource-store';
import type { ActivityLogDraftItem, SeoResourceType, PublishRunSummary } from '@argos/types';
import { log } from '../../../../../utils/log';

const TAG = '[draft-rows]';
const DRAFT_TABLE = 'shopify_activity_log_draft';

/** Batch size for multi-row INSERTs — 12 params/row keeps well under the
 *  32MB max_allowed_packet and mysql2's placeholder limits. */
const INSERT_BATCH = 200;

const DRAFT_COLUMNS = [
  'entry_id',
  'resource_type',
  'shopify_id',
  'store_id',
  'seq',
  'name',
  'handle_url',
  'current_title',
  'current_description',
  'suggested_title',
  'suggested_description',
  'issue_mask',
  'published',
  'published_at',
] as const;

/** VARCHAR widths from the DDL — silently truncating would hard-error under
 *  STRICT_TRANS_TABLES instead. */
const WIDTHS = { name: 255, handleUrl: 512, title: 512 } as const;

function fit(value: string | null | undefined, width: number): string {
  const s = value ?? '';
  return s.length > width ? s.slice(0, width) : s;
}

function toDateOrNull(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The item's own resourceType wins; legacy items missing it fall back to
 *  parsing the GID. Returns null for a GID of an unknown resource type —
 *  the caller skips the row (it could not round-trip anyway). */
function draftResourceType(item: ActivityLogDraftItem): SeoResourceType | null {
  return item.resourceType ?? resourceTypeFromGid(item.resourceId);
}

function draftParams(
  entryId: number,
  storeId: number,
  seq: number,
  type: SeoResourceType,
  item: ActivityLogDraftItem,
): any[] {
  return [
    entryId,
    type,
    numericIdFromGid(item.resourceId),
    storeId,
    seq,
    fit(item.name, WIDTHS.name),
    fit(item.url, WIDTHS.handleUrl),
    item.currentTitle != null ? fit(item.currentTitle, WIDTHS.title) : null,
    item.currentDescription ?? null,
    fit(item.suggestedTitle, WIDTHS.title),
    item.suggestedDescription ?? null,
    maskFromIssueLabels(item.issueTypes ?? []),
    item.published ? 1 : 0,
    toDateOrNull(item.publishedAt),
  ];
}

/** Inverse of draftParams — rebuilds the wire shape the frontend consumes. */
export function draftItemFromRow(row: any): ActivityLogDraftItem {
  const type = row.resource_type as SeoResourceType;
  return {
    resourceId: gidFromNumericId(type, row.shopify_id),
    resourceType: type,
    name: row.name,
    ...(row.handle_url ? { url: row.handle_url } : {}),
    ...(row.current_title != null ? { currentTitle: row.current_title } : {}),
    ...(row.current_description != null ? { currentDescription: row.current_description } : {}),
    suggestedTitle: row.suggested_title,
    suggestedDescription: row.suggested_description ?? '',
    issueTypes: issueLabelsFromMask(row.issue_mask),
    published: Boolean(row.published),
    ...(row.published_at
      ? { publishedAt: new Date(row.published_at).toISOString() }
      : {}),
  };
}

/**
 * Mirror of the blob's full-replacement PATCH semantics: DELETE + batch
 * INSERT in one transaction. The blob contract is "send the FULL replacement
 * array — drop a draft to discard it", so replace (never merge) is the only
 * write shape that stays in lockstep with it. Also the backfill primitive —
 * re-running it on an already-migrated entry converges instead of duplicating.
 */
export async function replaceEntryDrafts(
  entryId: number,
  storeId: number,
  items: readonly ActivityLogDraftItem[],
): Promise<number> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(`DELETE FROM ${DRAFT_TABLE} WHERE entry_id = ?`, [entryId]);

    let written = 0;
    let skipped = 0;
    const rows: any[][] = [];
    items.forEach((item, seq) => {
      const type = draftResourceType(item);
      if (!type) {
        skipped++;
        return;
      }
      rows.push(draftParams(entryId, storeId, seq, type, item));
    });

    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      const batch = rows.slice(i, i + INSERT_BATCH);
      // Plain INSERT after the DELETE — a duplicate key inside one entry
      // would mean the blob itself holds two drafts for one resource, which
      // the review UI treats as one; last-write-wins mirrors that.
      await connection.query(
        `INSERT INTO ${DRAFT_TABLE} (${DRAFT_COLUMNS.join(', ')})
           VALUES ${batch.map(() => `(${DRAFT_COLUMNS.map(() => '?').join(', ')})`).join(', ')}
           ON DUPLICATE KEY UPDATE
             seq = VALUES(seq), name = VALUES(name), handle_url = VALUES(handle_url),
             current_title = VALUES(current_title),
             current_description = VALUES(current_description),
             suggested_title = VALUES(suggested_title),
             suggested_description = VALUES(suggested_description),
             issue_mask = VALUES(issue_mask), published = VALUES(published),
             published_at = VALUES(published_at)`,
        batch.flat(),
      );
      written += batch.length;
    }

    await connection.commit();
    if (skipped > 0) {
      log.warn('test-api-calls', `${TAG} entry=${entryId} skipped ${skipped} drafts with unrecognised GIDs`);
    }
    return written;
  } catch (e) {
    await connection.rollback().catch(() => {});
    throw e;
  } finally {
    connection.release();
  }
}

/**
 * Mirror of appendActivityLogDraft — one draft as it lands mid-bulk-run.
 * seq continues from the entry's current maximum (the derived table dodges
 * MySQL's you-cannot-select-from-the-insert-target rule). Concurrent
 * appends within one run may tie on seq; ordering among simultaneous LLM
 * results is arbitrary anyway and the PK is (entry, type, shopify_id).
 */
export async function appendEntryDraft(
  entryId: number,
  storeId: number,
  item: ActivityLogDraftItem,
): Promise<void> {
  const type = draftResourceType(item);
  if (!type) {
    log.warn('test-api-calls', `${TAG} entry=${entryId} append skipped — unrecognised GID ${item.resourceId}`);
    return;
  }
  const params = draftParams(entryId, storeId, 0, type, item);
  // Replace the seq placeholder with the computed next-seq subquery.
  const cols = [...DRAFT_COLUMNS];
  const seqIndex = cols.indexOf('seq');
  const placeholders = cols.map((c, i) =>
    i === seqIndex
      ? `(SELECT COALESCE(MAX(x.seq) + 1, 0) FROM (SELECT seq FROM ${DRAFT_TABLE} WHERE entry_id = ?) x)`
      : '?',
  );
  params.splice(seqIndex, 1, entryId);
  await argosPool.query(
    `INSERT INTO ${DRAFT_TABLE} (${cols.join(', ')})
       VALUES (${placeholders.join(', ')})
       ON DUPLICATE KEY UPDATE
         name = VALUES(name), handle_url = VALUES(handle_url),
         current_title = VALUES(current_title),
         current_description = VALUES(current_description),
         suggested_title = VALUES(suggested_title),
         suggested_description = VALUES(suggested_description),
         issue_mask = VALUES(issue_mask), published = VALUES(published),
         published_at = VALUES(published_at)`,
    params,
  );
}

/**
 * Drafts for a set of entries, in original array order (seq), grouped by
 * entry — one indexed query on k_entry_seq's prefix. Entries with no rows
 * are simply absent from the map.
 */
export async function selectEntryDrafts(
  entryIds: readonly number[],
  /** `unpublishedOnly` pushes the publish paths' filter into the WHERE — a
   *  replay of a mostly-published 5k-draft entry loads the 10 rows still
   *  pending, not all 5,000 and a JS filter. `publishedOnly` is the revert
   *  path's mirror image. */
  opts: { unpublishedOnly?: boolean; publishedOnly?: boolean } = {},
): Promise<Map<number, ActivityLogDraftItem[]>> {
  const byEntry = new Map<number, ActivityLogDraftItem[]>();
  const clean = Array.from(new Set(entryIds.filter((n) => Number.isFinite(n) && n > 0)));
  if (clean.length === 0) return byEntry;
  const publishedFilter = opts.unpublishedOnly
    ? ' AND published = 0'
    : opts.publishedOnly
      ? ' AND published = 1'
      : '';
  const [rows]: any = await argosPool.query(
    `SELECT entry_id, resource_type, shopify_id, name, handle_url,
            current_title, current_description, suggested_title,
            suggested_description, issue_mask, published, published_at
       FROM ${DRAFT_TABLE}
      WHERE entry_id IN (?)${publishedFilter}
      ORDER BY entry_id, seq, resource_type, shopify_id`,
    [clean],
  );
  for (const row of rows as any[]) {
    const list = byEntry.get(row.entry_id) ?? [];
    list.push(draftItemFromRow(row));
    byEntry.set(row.entry_id, list);
  }
  return byEntry;
}

/**
 * Flip ONE draft to published — called per item as each Shopify push lands,
 * so a publish run that dies mid-way has already recorded everything it
 * actually shipped (the old approach wrote all flags in one end-of-run
 * array PATCH; a crash left Shopify updated but our records saying
 * unpublished). Idempotent: re-flipping a published row is a no-op update.
 */
export async function markDraftPublished(
  entryId: number,
  item: Pick<ActivityLogDraftItem, 'resourceId' | 'resourceType'>,
  publishedAt: Date,
): Promise<void> {
  const type = draftResourceType(item as ActivityLogDraftItem);
  if (!type) return;
  await argosPool.execute(
    `UPDATE ${DRAFT_TABLE}
        SET published = 1, published_at = ?
      WHERE entry_id = ? AND resource_type = ? AND shopify_id = ? AND published = 0`,
    [publishedAt, entryId, type, numericIdFromGid(item.resourceId)],
  );
}

/**
 * Recount the entry's published_count from its rows and persist it.
 * Derived, never incremented — replays and partial runs converge instead of
 * double-counting. Returns the count so callers can compute status.
 */
/** Inverse of `markDraftPublished` — the revert path flips the row back the
 *  moment Shopify confirmed the original metadata is restored. Guarded on
 *  `published = 1` so a replay is a no-op rather than a double flip. */
export async function markDraftReverted(
  entryId: number,
  item: Pick<ActivityLogDraftItem, 'resourceId' | 'resourceType'>,
): Promise<void> {
  const type = draftResourceType(item as ActivityLogDraftItem);
  if (!type) return;
  await argosPool.execute(
    `UPDATE ${DRAFT_TABLE}
        SET published = 0, published_at = NULL
      WHERE entry_id = ? AND resource_type = ? AND shopify_id = ? AND published = 1`,
    [entryId, type, numericIdFromGid(item.resourceId)],
  );
}

/**
 * Of `items`, the resources that some OTHER entry of this store currently
 * has published. A revert must skip those: the live content on Shopify
 * belongs to that later batch, and writing this entry's captured originals
 * over it would silently corrupt it.
 */
export async function selectPublishedElsewhere(
  storeId: number,
  entryId: number,
  items: readonly Pick<ActivityLogDraftItem, 'resourceId' | 'resourceType'>[],
): Promise<Set<string>> {
  const out = new Set<string>();
  const byType = new Map<SeoResourceType, string[]>();
  for (const item of items) {
    const type = draftResourceType(item as ActivityLogDraftItem);
    if (!type) continue;
    const list = byType.get(type) ?? [];
    list.push(item.resourceId);
    byType.set(type, list);
  }
  for (const [type, ids] of byType) {
    const [rows]: any = await argosPool.query(
      `SELECT shopify_id FROM ${DRAFT_TABLE}
        WHERE store_id = ? AND published = 1 AND entry_id <> ?
          AND resource_type = ? AND shopify_id IN (?)`,
      [storeId, entryId, type, ids.map((id) => numericIdFromGid(id))],
    );
    const hit = new Set((rows as any[]).map((r) => String(r.shopify_id)));
    for (const id of ids) {
      if (hit.has(String(numericIdFromGid(id)))) out.add(id);
    }
  }
  return out;
}

export async function recountEntryPublished(entryId: number): Promise<number> {
  const [rows]: any = await argosPool.execute(
    `SELECT COUNT(*) AS n FROM ${DRAFT_TABLE} WHERE entry_id = ? AND published = 1`,
    [entryId],
  );
  const publishedCount = Number(rows[0]?.n ?? 0);
  await argosPool.execute(
    'UPDATE shopify_activity_log SET published_count = ? WHERE id = ?',
    [publishedCount, entryId],
  );
  return publishedCount;
}

/**
 * Patch the suggested fields of individual drafts — the row-native
 * replacement for the blob era's "send the FULL array to edit two rows".
 * Only fields present in an edit are touched. Returns rows updated.
 */
export async function updateDraftSuggestions(
  entryId: number,
  edits: Record<string, { suggestedTitle?: string; suggestedDescription?: string }>,
): Promise<number> {
  // One UPDATE per edited draft, all in flight together — they hit distinct
  // PK rows so they can't conflict, and the pool bounds the concurrency.
  // Sequential execution paid one full round trip per edit.
  const results = await Promise.all(
    Object.entries(edits).map(async ([resourceId, edit]) => {
      const type = resourceTypeFromGid(resourceId);
      if (!type) return 0;
      const sets: string[] = [];
      const params: any[] = [];
      if (typeof edit.suggestedTitle === 'string') {
        sets.push('suggested_title = ?');
        params.push(fit(edit.suggestedTitle, WIDTHS.title));
      }
      if (typeof edit.suggestedDescription === 'string') {
        sets.push('suggested_description = ?');
        params.push(edit.suggestedDescription);
      }
      if (sets.length === 0) return 0;
      params.push(entryId, type, numericIdFromGid(resourceId));
      const [result]: any = await argosPool.execute(
        `UPDATE ${DRAFT_TABLE} SET ${sets.join(', ')}
          WHERE entry_id = ? AND resource_type = ? AND shopify_id = ?`,
        params,
      );
      return result.affectedRows ?? 0;
    }),
  );
  return results.reduce((sum: number, n: number) => sum + n, 0);
}

/**
 * Delete UNPUBLISHED drafts from an entry — specific resources, or every
 * unpublished draft when `resourceIds` is null/empty. Published rows are
 * never deleted here: their content is live on Shopify and this table is
 * the only record of that. Returns how many rows went.
 */
export async function deleteUnpublishedDrafts(
  entryId: number,
  resourceIds: readonly string[] | null,
): Promise<number> {
  let total = 0;
  if (!resourceIds || resourceIds.length === 0) {
    const [result]: any = await argosPool.execute(
      `DELETE FROM ${DRAFT_TABLE} WHERE entry_id = ? AND published = 0`,
      [entryId],
    );
    return result.affectedRows ?? 0;
  }
  // Group by type so each DELETE hits the PK exactly.
  const idsByType = new Map<SeoResourceType, number[]>();
  for (const gid of new Set(resourceIds)) {
    const type = resourceTypeFromGid(gid);
    if (!type) continue;
    const list = idsByType.get(type) ?? [];
    list.push(numericIdFromGid(gid));
    idsByType.set(type, list);
  }
  // The four type-scoped DELETEs touch disjoint PK ranges — run together.
  const deleted = await Promise.all(
    [...idsByType].map(async ([type, ids]) => {
      const [result]: any = await argosPool.query(
        `DELETE FROM ${DRAFT_TABLE}
          WHERE entry_id = ? AND resource_type = ? AND published = 0 AND shopify_id IN (?)`,
        [entryId, type, ids],
      );
      return result.affectedRows ?? 0;
    }),
  );
  total = deleted.reduce((sum: number, n: number) => sum + n, 0);
  return total;
}

/**
 * Per-entry, per-type draft counts for one store — one GROUP BY on
 * k_store_pub. `published` picks the bucket (drafts view counts pending
 * rows, published view counts published rows). Powers the dashboard batch
 * view's pills and group visibility WITHOUT shipping any draft content.
 */
/** Two publishes of the same entry further apart than this are separate
 *  runs. Must match the frontend's `PUBLISH_RUN_GAP_MS` (activity-batches). */
export const PUBLISH_RUN_GAP_MS = 5 * 60 * 1000;


/**
 * Per-entry publish runs for a store, newest first — the Published tab's
 * group headers before any entry's drafts are loaded. Rows are bucketed to
 * the minute in SQL (a run stamps ~100 rows in seconds, so a run is one or
 * two buckets), then buckets are clustered by the same gap rule the
 * frontend applies to loaded rows, so the two views agree.
 */
export async function listPublishRunsByEntry(
  storeId: number,
): Promise<Map<number, PublishRunSummary[]>> {
  const [rows]: any = await argosPool.execute(
    `SELECT entry_id, resource_type,
            FLOOR(UNIX_TIMESTAMP(published_at) / 60) AS minute_bucket,
            MAX(published_at) AS newest,
            MIN(published_at) AS oldest,
            COUNT(*) AS n
       FROM ${DRAFT_TABLE}
      WHERE store_id = ? AND published = 1
      GROUP BY entry_id, resource_type, minute_bucket
      ORDER BY entry_id, newest DESC`,
    [storeId],
  );

  type Bucket = { type: SeoResourceType; newest: number | null; oldest: number | null; n: number };
  const bucketsByEntry = new Map<number, Bucket[]>();
  const toMs = (v: any): number | null => {
    if (v == null) return null;
    const t = v instanceof Date ? v.getTime() : Date.parse(String(v));
    return Number.isFinite(t) ? t : null;
  };
  for (const row of rows as any[]) {
    const list = bucketsByEntry.get(row.entry_id) ?? [];
    list.push({
      type: row.resource_type as SeoResourceType,
      newest: toMs(row.newest),
      oldest: toMs(row.oldest),
      n: Number(row.n),
    });
    bucketsByEntry.set(row.entry_id, list);
  }

  const out = new Map<number, PublishRunSummary[]>();
  for (const [entryId, buckets] of bucketsByEntry) {
    const dated = buckets
      .filter((b): b is Bucket & { newest: number; oldest: number } => b.newest != null && b.oldest != null)
      .sort((a, b) => b.newest - a.newest);
    const undated = buckets.filter((b) => b.newest == null);

    const runs: PublishRunSummary[] = [];
    let cur: { at: number; from: number; counts: Partial<Record<SeoResourceType, number>> } | null = null;
    for (const b of dated) {
      if (cur && cur.from - b.newest <= PUBLISH_RUN_GAP_MS) {
        cur.from = Math.min(cur.from, b.oldest);
        cur.counts[b.type] = (cur.counts[b.type] ?? 0) + b.n;
      } else {
        if (cur) {
          runs.push({ at: new Date(cur.at).toISOString(), from: new Date(cur.from).toISOString(), counts: cur.counts });
        }
        cur = { at: b.newest, from: b.oldest, counts: { [b.type]: b.n } };
      }
    }
    if (cur) {
      runs.push({ at: new Date(cur.at).toISOString(), from: new Date(cur.from).toISOString(), counts: cur.counts });
    }
    if (undated.length > 0) {
      const counts: Partial<Record<SeoResourceType, number>> = {};
      for (const b of undated) counts[b.type] = (counts[b.type] ?? 0) + b.n;
      runs.push({ at: null, from: null, counts });
    }
    out.set(entryId, runs);
  }
  return out;
}

export async function countDraftsByEntryAndType(
  storeId: number,
  published: boolean,
  /** Restrict to entries in these statuses (e.g. drop `in_progress`). */
  entryStatuses?: string[],
): Promise<Map<number, Partial<Record<SeoResourceType, number>>>> {
  const statusJoin =
    entryStatuses && entryStatuses.length > 0
      ? `JOIN shopify_activity_log a
           ON a.id = d.entry_id
          AND a.status IN (${entryStatuses.map(() => '?').join(',')})`
      : '';
  const [rows]: any = await argosPool.execute(
    `SELECT d.entry_id, d.resource_type, COUNT(*) AS n
       FROM ${DRAFT_TABLE} d
       ${statusJoin}
      WHERE d.store_id = ? AND d.published = ?
      GROUP BY d.entry_id, d.resource_type`,
    [...(entryStatuses ?? []), storeId, published ? 1 : 0],
  );
  const byEntry = new Map<number, Partial<Record<SeoResourceType, number>>>();
  for (const row of rows as any[]) {
    const counts = byEntry.get(row.entry_id) ?? {};
    counts[row.resource_type as SeoResourceType] = Number(row.n);
    byEntry.set(row.entry_id, counts);
  }
  return byEntry;
}

/** Row count for one entry — the backfill verifier compares this against the
 *  blob's JSON_LENGTH. */
export async function countEntryDrafts(entryId: number): Promise<number> {
  const [rows]: any = await argosPool.execute(
    `SELECT COUNT(*) AS n FROM ${DRAFT_TABLE} WHERE entry_id = ?`,
    [entryId],
  );
  return Number(rows[0]?.n ?? 0);
}
