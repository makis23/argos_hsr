// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/activity-log.ts
//
// Activity log CRUD — one row per "Generate drafts" run. The per-item
// drafts live in shopify_activity_log_draft (one row per draft, see
// draft-store.ts); the legacy `drafts` JSON column on shopify_activity_log
// is DEAD — never written, never read — and can be dropped once the
// cutover soaks.

import { argosPool } from '../../../../../config/database';
import {
  appendEntryDraft,
  countDraftsByEntryAndType,
  listPublishRunsByEntry,
  countEntryDrafts,
  deleteUnpublishedDrafts,
  replaceEntryDrafts,
  selectEntryDrafts,
  updateDraftSuggestions,
} from './draft-store';
import { getStoreByShop } from './core';
import { markAppPublished } from './resource-store';
import type { ActivityLogDraftItem, TestApiCallsActivityLogEntry as ActivityLogEntry, ActivityLogStatus, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

// -------------------------------------------------------------------------
// Activity log — persisted record of every "Generate drafts" run. Powers the
// dashboard Drafts/Published batch groups and the review/published pages.
// Entry rows hold the run metadata + counters; the drafts themselves are
// rows in shopify_activity_log_draft (FK ON DELETE CASCADE).
// -------------------------------------------------------------------------

/**
 * Drafts that arrive ALREADY published (the dashboard's inline publish
 * creates its entry with `published: true` after writing to Shopify; a
 * full-array PATCH can carry them too) must stamp the resource rows the
 * same way the streaming publish does — otherwise `app_published_at` stays
 * NULL and the item sits in the Unresolved tab until the next scan's
 * `rebuildAppPublished` (up to 30 min) heals it.
 */
async function stampPrePublishedDrafts(
  storeId: number,
  drafts: ActivityLogDraftItem[] | undefined,
): Promise<void> {
  // Same predicate the row write uses (`published = item.published ? 1 : 0`)
  // — a draft with a `publishedAt` but `published: false` is stored
  // unpublished and must not be stamped.
  const published = (drafts ?? []).filter((d) => d.published === true);
  if (published.length === 0) return;
  const stampAt = published
    .map((d) => (d.publishedAt ? new Date(d.publishedAt) : null))
    .filter((d): d is Date => d != null && !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  try {
    await markAppPublished(
      storeId,
      published.map((d) => ({ id: d.resourceId, type: d.resourceType })),
      stampAt ?? new Date(),
    );
  } catch (e: any) {
    // Non-fatal: the entry is written; the end-of-scan rebuild self-heals.
    log.warn('activity-log', `markAppPublished failed store=${storeId}:`, e?.message ?? e);
  }
}

export async function createActivityLogEntry(entry: ActivityLogEntry): Promise<ShopifyApiResponse> {
  try {
    const [result]: any = await argosPool.query(
      `INSERT INTO shopify_activity_log
           (store_id, issue_types, page_types, tone, writing_sample,
            target_audience, keywords, extra_info, drafts_count,
            published_count, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.storeId,
        JSON.stringify(entry.issueTypes || []),
        entry.pageTypes,
        entry.tone || null,
        entry.writingSample || null,
        entry.targetAudience || null,
        JSON.stringify(entry.keywords || []),
        entry.extraInfo || null,
        entry.draftsCount,
        entry.publishedCount,
        entry.status,
      ],
    );
    if (entry.drafts?.length) {
      // Draft rows are the store — a failure here must fail the create, not
      // leave a phantom entry claiming drafts it doesn't have.
      try {
        await replaceEntryDrafts(result.insertId, entry.storeId, entry.drafts);
        await stampPrePublishedDrafts(entry.storeId, entry.drafts);
      } catch (draftError) {
        await argosPool
          .query('DELETE FROM shopify_activity_log WHERE id = ?', [result.insertId])
          .catch(() => {});
        throw draftError;
      }
    }
    return { success: true, data: { id: result.insertId } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error creating activity log entry:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/** Entry statuses that belong to a dashboard bucket. `in_progress` is a
 *  transient bulk-generate state and never surfaces in either list — the
 *  draft-type counts use the same predicate so the batch view's pill totals
 *  and its group list can't disagree. */
export function bucketStatuses(bucket?: 'drafts' | 'published'): string[] {
  if (bucket === 'published') return ['published', 'partially_published'];
  if (bucket === 'drafts') return ['saved', 'in_review', 'partially_published'];
  return ['saved', 'in_review', 'partially_published', 'published'];
}

/** Hard ceiling on one list page — also caps the `includeId` extension. */
const LIST_PAGE_MAX = 500;

export async function listActivityLogEntries(params: {
  storeId?: number;
  shop?: string;
  /** 'drafts' | 'published' | undefined — matches the dashboard tabs. */
  bucket?: 'drafts' | 'published';
  /** Page size. Omit for the whole list (legacy callers). */
  limit?: number;
  /** Keyset cursor: only entries older than this id (ids are monotonic
   *  with created_at). Survives deletes between pages, unlike an offset. */
  beforeId?: number;
  /** Extend the page down to and including this entry when it is further
   *  than `limit` rows away — the dashboard's "open THIS batch" focus. */
  includeId?: number;
}): Promise<ShopifyApiResponse> {
  try {
    const store = params.storeId
      ? { id: params.storeId }
      : params.shop
        ? await getStoreByShop(params.shop)
        : null;
    if (!store?.id) {
      return { success: false, error: { message: 'Store not found', status: 404 } };
    }

    // ── Self-heal orphaned 'in_progress' entries. The SSE bulk-generate
    // flow flips status from 'in_progress' to 'saved' at the END of the
    // run via finalize(). If the backend process dies mid-flight (ts-node-
    // dev restart, SIGTERM, OOM, etc.) before finalize() can land its
    // UPDATE, the entry is stuck — even though every per-item
    // appendActivityLogDraft did atomically write its draft to the JSON
    // column. The list query below excludes 'in_progress', so the
    // merchant loses access to drafts that DID persist.
    //
    // Recovery rule: any entry with status='in_progress' whose updated_at
    // hasn't moved in 2 minutes is orphaned. Concurrency 8 × ~1.5s per
    // LLM call means draft appends should happen multiple times per
    // second; even a worst-case 16s OpenAI backoff or stalled mutation
    // would refresh updated_at well inside 2 minutes. So a 2-minute gap
    // is conclusively dead.
    //
    // Flip those entries to 'saved' (if they have drafts) or delete them
    // (if they don't — abandoned scan, no draft worth keeping). Both
    // queries are no-ops when there's nothing stale, so the cost on the
    // happy path is two tiny indexed UPDATEs.
    try {
      // Disjoint predicates (drafts_count > 0 vs = 0) — safe to run together.
      await Promise.all([
        argosPool.query(
          `UPDATE shopify_activity_log
              SET status = 'saved'
            WHERE store_id = ?
              AND status = 'in_progress'
              AND drafts_count > 0
              AND updated_at < NOW() - INTERVAL 2 MINUTE`,
          [store.id],
        ),
        argosPool.query(
          `DELETE FROM shopify_activity_log
            WHERE store_id = ?
              AND status = 'in_progress'
              AND drafts_count = 0
              AND updated_at < NOW() - INTERVAL 2 MINUTE`,
          [store.id],
        ),
      ]);
    } catch (e: any) {
      // Recovery must never break the list response.
      log.warn('activity-log', `orphan recovery failed for store ${store.id}: ${e?.message ?? e}`);
    }

    // `in_progress` is a transient state used by bulk-generate-drafts while
    // a run is still streaming. Per spec it must NEVER surface in list
    // responses — every branch below excludes it. The orphan-recovery
    // step above ensures genuinely-stuck entries are flipped to 'saved'
    // before we hit this filter, so we don't accidentally hide drafts
    // the merchant could have used.
    const statuses = bucketStatuses(params.bucket);
    const whereStatus = ` AND status IN (${statuses.map(() => '?').join(',')})`;
    const baseParams: any[] = [store.id, ...statuses];

    const summaryCols = `id, store_id, issue_types, page_types, tone, writing_sample,
                target_audience, keywords, extra_info, drafts_count,
                published_count, status, created_at, updated_at`;

    // Whole list — legacy callers.
    if (!params.limit || params.limit <= 0) {
      const [rows]: any = await argosPool.query(
        `SELECT ${summaryCols}
           FROM shopify_activity_log
          WHERE store_id = ?${whereStatus}
          ORDER BY created_at DESC, id DESC`,
        baseParams,
      );
      const entries = (rows as any[]).map((r) => mapActivityLogRow(r));
      return { success: true, data: entries };
    }

    // One page (keyset). The batch view infinite-scrolls these, so it never
    // ships a long history in one navigation.
    let limit = Math.min(params.limit, LIST_PAGE_MAX);
    const beforeId =
      params.beforeId != null && Number.isFinite(params.beforeId) && params.beforeId > 0
        ? params.beforeId
        : null;
    const whereCursor = beforeId != null ? ' AND id < ?' : '';
    const cursorParams = beforeId != null ? [beforeId] : [];

    const includeId =
      params.includeId != null && Number.isFinite(params.includeId) && params.includeId > 0
        ? params.includeId
        : null;
    const [[totalRow], includeRows]: any = await Promise.all([
      argosPool
        .query(
          `SELECT COUNT(*) AS n FROM shopify_activity_log WHERE store_id = ?${whereStatus}`,
          baseParams,
        )
        .then(([r]: any) => r),
      includeId != null
        ? argosPool
            .query(
              `SELECT COUNT(*) AS n FROM shopify_activity_log
                WHERE store_id = ?${whereStatus}${whereCursor} AND id >= ?`,
              [...baseParams, ...cursorParams, includeId],
            )
            .then(([r]: any) => r)
        : Promise.resolve(null),
    ]);
    const total = Number(totalRow?.n ?? 0);
    if (includeRows) {
      limit = Math.min(Math.max(limit, Number(includeRows[0]?.n ?? 0)), LIST_PAGE_MAX);
    }

    // Fetch one extra row to learn whether a further page exists without a
    // second COUNT against the cursor.
    const [rows]: any = await argosPool.query(
      `SELECT ${summaryCols}
         FROM shopify_activity_log
        WHERE store_id = ?${whereStatus}${whereCursor}
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
      [...baseParams, ...cursorParams, limit + 1],
    );
    const hasMore = (rows as any[]).length > limit;
    const entries = (rows as any[]).slice(0, limit).map((r) => mapActivityLogRow(r));
    return { success: true, data: entries, page: { total, hasMore } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error listing activity log entries:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function getActivityLogEntry(
  id: number,
  /** `withDrafts: false` skips the draft rows entirely — for callers that
   *  only need the entry metadata (publish reads its own filtered subset).
   *  `unpublishedOnly` filters the draft rows in the WHERE — the review
   *  page shows only what's still pending, so a partially-published entry
   *  doesn't ship its published majority just to be filtered client-side. */
  opts: { withDrafts?: boolean; unpublishedOnly?: boolean } = {},
): Promise<ShopifyApiResponse> {
  const withDrafts = opts.withDrafts !== false;
  try {
    // Entry row and its drafts are independent reads — fire together.
    const [[rows], draftsByEntry]: [any, Map<number, ActivityLogDraftItem[]>] =
      await Promise.all([
        argosPool.query(
          `SELECT id, store_id, issue_types, page_types, tone, writing_sample,
                target_audience, keywords, extra_info, drafts_count,
                published_count, status, created_at, updated_at
           FROM shopify_activity_log
          WHERE id = ?`,
          [id],
        ),
        withDrafts
          ? selectEntryDrafts([id], { unpublishedOnly: opts.unpublishedOnly })
          : Promise.resolve(new Map<number, ActivityLogDraftItem[]>()),
      ]);
    if (!rows[0]) {
      return { success: false, error: { message: 'Entry not found', status: 404 } };
    }
    const entry = mapActivityLogRow(rows[0]);
    if (withDrafts) entry.drafts = draftsByEntry.get(id) ?? [];
    return { success: true, data: entry };
  } catch (error: any) {
    log.error('test-api-calls', 'Error fetching activity log entry:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Bulk fetch — several entries, WITH their drafts, in one indexed query.
 * Powers the Manager dashboard's Drafts/Published batch view, which needs
 * every listed entry's drafts up front (group rows + per-type pill counts);
 * fetching them one `GET /activity-log/:id` at a time cost N round trips
 * per tab visit. Ids that don't exist are simply absent from the result —
 * the caller diffs requested vs returned.
 */
export async function getActivityLogEntries(ids: number[]): Promise<ShopifyApiResponse> {
  const clean = Array.from(new Set(ids.filter((n) => Number.isFinite(n) && n > 0)));
  if (clean.length === 0) {
    return { success: false, error: { message: 'ids is required', status: 400 } };
  }
  try {
    // Entry rows and all their drafts are independent reads — fire together
    // (the drafts side is one indexed query on the k_entry_seq prefix).
    const [[rows], draftsByEntry]: [any, Map<number, ActivityLogDraftItem[]>] =
      await Promise.all([
        argosPool.query(
          `SELECT id, store_id, issue_types, page_types, tone, writing_sample,
                target_audience, keywords, extra_info, drafts_count,
                published_count, status, created_at, updated_at
           FROM shopify_activity_log
          WHERE id IN (?)`,
          [clean],
        ),
        selectEntryDrafts(clean),
      ]);
    const entries = (rows as any[]).map((r) => {
      const entry = mapActivityLogRow(r);
      entry.drafts = draftsByEntry.get(r.id) ?? [];
      return entry;
    });
    return { success: true, data: entries };
  } catch (error: any) {
    log.error('test-api-calls', 'Error bulk-fetching activity log entries:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function updateActivityLogEntry(
  id: number,
  patch: Partial<Pick<ActivityLogEntry, 'status' | 'publishedCount' | 'draftsCount' | 'drafts'>>,
): Promise<ShopifyApiResponse> {
  try {
    const sets: string[] = [];
    const values: any[] = [];
    if (patch.status) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (typeof patch.publishedCount === 'number') {
      sets.push('published_count = ?');
      values.push(patch.publishedCount);
    }
    if (patch.drafts) {
      // The drafts array itself goes to the row table below; here only the
      // counter — derived from the array, never trusted from the client, so
      // it can't drift from what the rows actually hold.
      sets.push('drafts_count = ?');
      values.push(patch.drafts.length);
    } else if (typeof patch.draftsCount === 'number') {
      // Drafts array isn't being rewritten on this PATCH — accept the
      // explicit count as-is. Used by callers that want to adjust the
      // counter without re-sending the (potentially large) drafts blob.
      sets.push('drafts_count = ?');
      values.push(patch.draftsCount);
    }
    if (sets.length === 0) {
      return { success: true, data: { message: 'Nothing to update' } };
    }
    if (patch.drafts) {
      // Full-replacement contract (send the whole array; drop a draft to
      // discard it) — now an indexed DELETE + batch INSERT instead of
      // rewriting a JSON cell. The patch doesn't carry the store, so
      // resolve it from the entry row first. Fatal on failure: these rows
      // ARE the drafts.
      const [entryRows]: any = await argosPool.execute(
        'SELECT store_id FROM shopify_activity_log WHERE id = ?',
        [id],
      );
      if (!entryRows[0]) {
        return { success: false, error: { message: 'Entry not found', status: 404 } };
      }
      await replaceEntryDrafts(id, entryRows[0].store_id, patch.drafts);
      await stampPrePublishedDrafts(entryRows[0].store_id, patch.drafts);
    }
    values.push(id);
    await argosPool.query(
      `UPDATE shopify_activity_log SET ${sets.join(', ')} WHERE id = ?`,
      values,
    );
    return { success: true, data: { message: 'Entry updated' } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error updating activity log entry:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Append a single draft as a row and refresh the entry's `drafts_count`.
 * Used by bulkGenerateDrafts so each successful LLM result is persisted the
 * moment it's produced — a client disconnect mid-run leaves the completed
 * drafts on disk. One indexed INSERT per draft (the old JSON_ARRAY_APPEND
 * rewrote the entire growing blob on every append — O(n²) over a run).
 *
 * The counter is recomputed from the rows rather than incremented, so a
 * retried append (same resource upserting onto its PK) can't inflate it,
 * and the UPDATE doubles as the updated_at heartbeat the orphan-recovery
 * sweep in listActivityLogEntries relies on.
 */
export async function appendActivityLogDraft(
  id: number,
  draft: ActivityLogDraftItem,
  /** Store owning the entry. Passed by bulk-generate; when absent it is
   *  resolved from the entry row. */
  storeId?: number,
): Promise<ShopifyApiResponse> {
  try {
    let sid = storeId;
    if (sid == null) {
      const [rows]: any = await argosPool.execute(
        'SELECT store_id FROM shopify_activity_log WHERE id = ?',
        [id],
      );
      sid = rows[0]?.store_id;
      if (sid == null) {
        return { success: false, error: { message: 'Entry not found', status: 404 } };
      }
    }
    await appendEntryDraft(id, sid, draft);
    await argosPool.query(
      `UPDATE shopify_activity_log
            SET drafts_count = (SELECT COUNT(*) FROM shopify_activity_log_draft WHERE entry_id = ?)
          WHERE id = ?`,
      [id, id],
    );
    return { success: true };
  } catch (error: any) {
    log.error('test-api-calls', 'Error appending activity log draft:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Per-entry per-type draft counts for a store's bucket — the batch view's
 * pills and group visibility, served from one GROUP BY instead of shipping
 * every entry's drafts to the browser up front.
 */
export async function listDraftTypeCounts(params: {
  storeId?: number;
  shop?: string;
  bucket: 'drafts' | 'published';
}): Promise<ShopifyApiResponse> {
  try {
    const store = params.storeId
      ? { id: params.storeId }
      : params.shop
        ? await getStoreByShop(params.shop)
        : null;
    if (!store?.id) {
      return { success: false, error: { message: 'Store not found', status: 404 } };
    }
    const published = params.bucket === 'published';
    const [byEntry, runsByEntry] = await Promise.all([
      // Same status predicate as the list, so the pill totals (summed over
      // these) match what the paged group list can ever show.
      countDraftsByEntryAndType(store.id, published, bucketStatuses(params.bucket)),
      // Published groups are per publish RUN, and the batch view needs
      // them before any entry's drafts are loaded — ship them alongside.
      published ? listPublishRunsByEntry(store.id) : Promise.resolve(null),
    ]);
    const shape = (c: Partial<Record<'product' | 'collection' | 'page' | 'article', number>>) => ({
      products: c.product ?? 0,
      collections: c.collection ?? 0,
      pages: c.page ?? 0,
      articles: c.article ?? 0,
    });
    const data = [...byEntry].map(([entryId, counts]) => ({
      entryId,
      ...shape(counts),
      ...(runsByEntry
        ? {
            runs: (runsByEntry.get(entryId) ?? []).map((run) => ({
              at: run.at,
              from: run.from,
              ...shape(run.counts),
            })),
          }
        : {}),
    }));
    return { success: true, data };
  } catch (error: any) {
    log.error('test-api-calls', 'Error counting drafts by type:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Per-draft edit — patch suggested fields on named drafts without touching
 * the rest of the entry. Row-native replacement for the full-array PATCH.
 */
export async function editActivityLogDrafts(
  id: number,
  edits: Record<string, { suggestedTitle?: string; suggestedDescription?: string }>,
): Promise<ShopifyApiResponse> {
  try {
    const updated = await updateDraftSuggestions(id, edits);
    return { success: true, data: { updated } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error editing activity log drafts:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Per-draft discard — delete named unpublished drafts (or every unpublished
 * draft when `resourceIds` is empty/null). Published rows are never touched.
 * When nothing remains at all, the entry row itself is deleted (an empty
 * entry has no reason to exist). Returns { discarded, remaining, entryDeleted }.
 */
export async function discardActivityLogDrafts(
  id: number,
  resourceIds: readonly string[] | null,
): Promise<ShopifyApiResponse> {
  try {
    const discarded = await deleteUnpublishedDrafts(id, resourceIds);
    const remaining = await countEntryDrafts(id);
    if (remaining === 0) {
      await argosPool.query('DELETE FROM shopify_activity_log WHERE id = ?', [id]);
      return { success: true, data: { discarded, remaining: 0, entryDeleted: true } };
    }
    await argosPool.query(
      'UPDATE shopify_activity_log SET drafts_count = ? WHERE id = ?',
      [remaining, id],
    );
    return { success: true, data: { discarded, remaining, entryDeleted: false } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error discarding activity log drafts:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Delete an activity-log entry outright. Used by the bulk-generate-drafts
 * finalize path when a run terminated with zero drafts to preserve — nothing
 * useful to keep, so we garbage-collect rather than leave an orphan row.
 */
export async function deleteActivityLogEntry(id: number): Promise<ShopifyApiResponse> {
  try {
    // Draft rows go with it via the FK's ON DELETE CASCADE.
    await argosPool.query('DELETE FROM shopify_activity_log WHERE id = ?', [id]);
    return { success: true };
  } catch (error: any) {
    log.error('test-api-calls', 'Error deleting activity log entry:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export function mapActivityLogRow(row: any): ActivityLogEntry {
  const parse = (v: any, fallback: any) => {
    if (!v) return fallback;
    if (typeof v === 'string') {
      try {
        return JSON.parse(v);
      } catch {
        return fallback;
      }
    }
    return v;
  };
  const mapped: ActivityLogEntry = {
    id: row.id,
    storeId: row.store_id,
    issueTypes: parse(row.issue_types, []),
    pageTypes: row.page_types,
    tone: row.tone || undefined,
    writingSample: row.writing_sample || undefined,
    targetAudience: row.target_audience || undefined,
    keywords: parse(row.keywords, []),
    extraInfo: row.extra_info || undefined,
    draftsCount: row.drafts_count,
    publishedCount: row.published_count,
    status: row.status as ActivityLogStatus,
    createdAt: row.created_at?.toISOString?.() ?? row.created_at,
    updatedAt: row.updated_at?.toISOString?.() ?? row.updated_at,
  };
  return mapped;
}
