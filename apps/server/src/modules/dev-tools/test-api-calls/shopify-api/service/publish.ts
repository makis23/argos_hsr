// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/publish.ts
//
// Publishing an activity-log entry's drafts to Shopify — the legacy
// synchronous path (tiny batches only) and the SSE streaming path.

import type { Response } from 'express';
import { createLimit, withShopifyRetry } from './support';
import { getStoreById } from './core';
import { applyMetaUpdatesToCache } from './cache';
import { getActivityLogEntry, updateActivityLogEntry } from './activity-log';
import {
  markDraftPublished,
  markDraftReverted,
  recountEntryPublished,
  selectEntryDrafts,
  selectPublishedElsewhere,
} from './draft-store';
import { pushSeoForOne } from './seo-update';
import { clearAppPublished, markAppPublished } from './resource-store';
import type { ActivityLogDraftItem, TestApiCallsActivityLogEntry as ActivityLogEntry, ActivityLogStatus, SeoResourceType, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

// -------------------------------------------------------------------------
// Publish drafts — iterate an activity-log entry's drafts, push each to
// Shopify via updateShopifySEO, then update the entry row (drafts JSON,
// publishedCount, status).
// -------------------------------------------------------------------------
export async function publishActivityLogEntry(
  entryId: number,
  opts: { draftIds?: string[] } = {},
): Promise<ShopifyApiResponse> {
  try {
    // Metadata only — the WHERE below loads just the unpublished rows,
    // instead of every draft in the entry filtered in JS.
    const entryResult = await getActivityLogEntry(entryId, { withDrafts: false });
    if (!entryResult.success || !entryResult.data) return entryResult;

    const entry: ActivityLogEntry = entryResult.data;
    const drafts =
      (await selectEntryDrafts([entryId], { unpublishedOnly: true })).get(entryId) ?? [];
    const selectedIds = opts.draftIds ? new Set(opts.draftIds) : null;

    const store = await getStoreById(entry.storeId);
    if (!store) throw new Error('Store not found for activity log entry');

    let publishedNow = 0;
    let failed = 0;
    /** Successfully pushed drafts — feeds the cache patch + stamp below. */
    const publishedItems: ActivityLogDraftItem[] = [];

    for (const d of drafts) {
      if (selectedIds && !selectedIds.has(d.resourceId)) continue;
      try {
        // Route through the same GraphQL writer the public seo-update
        // endpoint uses — keeps publish semantics identical across surfaces.
        await pushSeoForOne(store.shop, store.access_token, {
          id: d.resourceId,
          type: d.resourceType,
          title: d.suggestedTitle,
          description: d.suggestedDescription,
        });
        // Row flip per item, the moment Shopify confirmed — a crash after
        // this point has already recorded everything actually shipped.
        await markDraftPublished(entryId, d, new Date());
        publishedItems.push(d);
        publishedNow++;
      } catch (err: any) {
        failed++;
        log.error('test-api-calls', `Publish failed for draft ${d.resourceId}:`, err?.message ?? err);
      }
    }

    // Derived from the rows, never incremented — a replay converges.
    const totalPublished = await recountEntryPublished(entryId);
    let newStatus: ActivityLogStatus = entry.status;
    if (totalPublished >= entry.draftsCount) newStatus = 'published';
    else if (totalPublished > 0) newStatus = 'partially_published';

    await updateActivityLogEntry(entryId, { status: newStatus });

    // Same post-publish side effects as the streaming path: patch the scan
    // rows with the new meta and stamp them published-through-this-app, so
    // the dashboard's Unresolved tab drops them now rather than after the
    // next scan's rebuild. (This sync endpoint previously did neither.)
    if (publishedItems.length > 0) {
      const cacheUpdates = new Map<
        string,
        { metaTitle: string; metaDescription: string; type: SeoResourceType }
      >();
      for (const d of publishedItems) {
        cacheUpdates.set(d.resourceId, {
          metaTitle: d.suggestedTitle ?? '',
          metaDescription: d.suggestedDescription ?? '',
          type: d.resourceType,
        });
      }
      await Promise.all([
        applyMetaUpdatesToCache(entry.storeId, cacheUpdates).catch((e: any) =>
          log.warn('publish', `cache patch failed entry=${entryId}:`, e?.message ?? e),
        ),
        markAppPublished(
          entry.storeId,
          publishedItems.map((d) => ({ id: d.resourceId, type: d.resourceType })),
        ).catch((e: any) =>
          log.warn('publish', `markAppPublished failed entry=${entryId}:`, e?.message ?? e),
        ),
      ]);
    }

    return {
      success: true,
      data: {
        entryId,
        publishedNow,
        failed,
        totalPublished,
        status: newStatus,
      },
    };
  } catch (error: any) {
    log.error('test-api-calls', 'Error in publishActivityLogEntry:', error);
    return {
      success: false,
      error: { message: error.message, status: 500 },
    };
  }
}

/**
 * Streaming publish — mirrors `publishActivityLogEntry` but pushes an
 * `start / progress / done` SSE feed instead of returning a single JSON
 * response. Used by the `/activity-log/:id/publish/stream` endpoint, which
 * the review-drafts page hits so the flow survives Cloudflare's 100 s
 * origin-silence timeout on large batches.
 */
export async function publishActivityLogEntryStreaming(
  res: Response,
  isCancelled: () => boolean,
  entryId: number,
  opts: { draftIds?: string[] } = {},
): Promise<void> {
  const safeWrite = (payload: string) => {
    if (isCancelled() || res.writableEnded || res.destroyed) return;
    try {
      res.write(payload);
    } catch {
      /* socket torn down — swallow */
    }
  };

  try {
    const entryResult = await getActivityLogEntry(entryId, { withDrafts: false });
    if (!entryResult.success || !entryResult.data) {
      safeWrite(
        `data: ${JSON.stringify({
          type: 'error',
          message: entryResult.error?.message || 'Entry not found',
        })}\n\n`,
      );
      if (!res.writableEnded) res.end();
      return;
    }
    const entry: ActivityLogEntry = entryResult.data;
    const selectedIds = opts.draftIds ? new Set(opts.draftIds) : null;

    const store = await getStoreById(entry.storeId);
    if (!store) throw new Error('Store not found for activity log entry');

    // Working list — unpublished drafts (filtered in the WHERE, so a replay
    // of a mostly-published entry only loads what's still pending), narrowed
    // to the caller's selection if one was sent.
    const unpublished =
      (await selectEntryDrafts([entryId], { unpublishedOnly: true })).get(entryId) ?? [];
    const todo = selectedIds
      ? unpublished.filter((d) => selectedIds.has(d.resourceId))
      : unpublished;

    safeWrite(`data: ${JSON.stringify({ type: 'start', total: todo.length })}\n\n`);
    log.info('publish-stream', `start entry=${entryId} shop=${store.shop} todo=${todo.length} ofTotalDrafts=${entry.draftsCount} selected=${selectedIds ? selectedIds.size : 'all'}`);

    let publishedNow = 0;
    let failed = 0;
    let completed = 0;
    /** Successfully pushed drafts — feeds the post-response cache patch. */
    const publishedItems: ActivityLogDraftItem[] = [];

    // Bounded worker pool — 5 concurrent Shopify Admin mutations.
    // Shopify mutations cost 10 points each (see
    // shopify.dev/docs/api/usage/rate-limits). On the slowest plan tier
    // (Standard, 100 pts/sec restore) sustaining 10 mutations/sec is
    // possible; a pool of 5 is well within that on every tier. The leaky
    // bucket smooths bursts, and withShopifyRetry handles THROTTLED
    // responses with the docs-recommended 1s backoff + jitter.
    const CONCURRENCY = 5;
    const limit = createLimit(CONCURRENCY);
    const tPoolStart = Date.now();

    const tasks = todo.map((d) =>
      limit(async () => {
        if (isCancelled()) return;

        let current: number;
        try {
          await withShopifyRetry(
            () =>
              pushSeoForOne(store.shop, store.access_token, {
                id: d.resourceId,
                type: d.resourceType,
                title: d.suggestedTitle,
                description: d.suggestedDescription,
              }),
            `pushSeoForOne ${d.resourceId}`,
          );

          // Flip THIS draft's row now, not at end-of-run: the publish is
          // durable the moment Shopify confirmed it. If this row write
          // itself fails, the flag is missed until a replay — log loudly
          // but don't fail the item (Shopify already has the content).
          await markDraftPublished(entryId, d, new Date()).catch((e: any) =>
            log.error('publish-stream', `row flip failed for ${d.resourceId} (published on Shopify, flag missed):`, e?.message ?? e),
          );
          publishedItems.push(d);
          publishedNow++;
          completed++;
          current = completed;

          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total: todo.length,
              success: publishedNow,
              failed,
              itemId: d.resourceId,
            })}\n\n`,
          );
        } catch (err: any) {
          failed++;
          completed++;
          current = completed;
          log.error('publish-stream', `push failed for ${d.resourceId}:`, err?.message ?? err);
          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total: todo.length,
              success: publishedNow,
              failed,
              itemId: d.resourceId,
              error: err?.message || String(err),
            })}\n\n`,
          );
        }
      }),
    );

    await Promise.all(tasks);

    const poolElapsed = Date.now() - tPoolStart;
    const avgMs = todo.length > 0 ? Math.round(poolElapsed / todo.length) : 0;
    log.info('publish-stream', `pool done entry=${entryId} publishedNow=${publishedNow} failed=${failed} total=${todo.length} elapsed=${poolElapsed}ms avg=${avgMs}ms/item`);

    // Flags are already on the rows (flipped per item above) — the end of
    // the run only derives the counter and status from them. Recount, not
    // increment: a replay or partial rerun converges instead of inflating.
    const totalPublished = await recountEntryPublished(entryId);
    let newStatus: ActivityLogStatus = entry.status;
    if (totalPublished >= entry.draftsCount) newStatus = 'published';
    else if (totalPublished > 0) newStatus = 'partially_published';

    await updateActivityLogEntry(entryId, { status: newStatus });
    log.info('publish-stream', `entry updated entry=${entryId} status=${newStatus} totalPublished=${totalPublished}/${entry.draftsCount}`);

    // Resource metadata in Shopify just changed for the published rows.
    // Surgically patch the cached 'all' + 'full' scans in place (new
    // metaTitle/metaDescription) instead of wiping + re-scanning, so the
    // dashboard reflects the fix on next load with no full scan.
    const cacheUpdates = new Map<
      string,
      { metaTitle: string; metaDescription: string; type: SeoResourceType }
    >();
    for (const d of publishedItems) {
      cacheUpdates.set(d.resourceId, {
        metaTitle: d.suggestedTitle ?? '',
        metaDescription: d.suggestedDescription ?? '',
        type: d.resourceType,
      });
    }

    // Stamp the rows published-through-this-app BEFORE `done` goes out: the
    // dashboard reloads its Unresolved table the instant it sees `done`, and
    // this single UPDATE is what removes the items from it. (The heavier
    // cache patch below — duplicate re-scope + rollup — stays post-response.)
    if (cacheUpdates.size > 0) {
      await markAppPublished(
        entry.storeId,
        [...cacheUpdates].map(([resourceId, update]) => ({ id: resourceId, type: update.type })),
      ).catch((e: any) =>
        log.warn('seo-rows', `markAppPublished failed entry=${entryId}:`, e?.message ?? e),
      );
    }

    safeWrite(
      `data: ${JSON.stringify({
        type: 'done',
        entryId,
        publishedNow,
        failed,
        totalPublished,
        status: newStatus,
      })}\n\n`,
    );
    if (!res.writableEnded) res.end();

    // Update the published rows AFTER the response ends. Row-level writes are
    // fast now (the blob rewrite this replaced took ~14s on a 75k store), but
    // the duplicate re-scope and rollup refresh still cost tens of ms and the
    // merchant shouldn't sit on the "Publishing" modal for them. Worst case a
    // dashboard load in the next moment shows pre-publish values once.
    if (cacheUpdates.size > 0) {
      applyMetaUpdatesToCache(entry.storeId, cacheUpdates).catch((e: any) =>
        log.warn('publish-stream', `post-response cache patch failed entry=${entryId}:`, e?.message ?? e),
      );
    }
  } catch (error: any) {
    log.error('test-api-calls', 'publishActivityLogEntryStreaming fatal error:', error);
    safeWrite(
      `data: ${JSON.stringify({
        type: 'error',
        message: error?.message || String(error),
      })}\n\n`,
    );
    if (!res.writableEnded) res.end();
  }
}

/**
 * Streaming revert — the inverse of `publishActivityLogEntryStreaming`.
 * Writes each draft's pre-publish `currentTitle` / `currentDescription` back
 * to Shopify, flips the row to unpublished, and re-derives the entry's
 * status, so the reverted items land back in the Drafts bucket where the
 * merchant can edit + re-publish or discard them. Same SSE frame shapes as
 * publish (`start / progress / done / error`) so the frontend hook is a
 * near-clone; `done` carries `revertedNow` in place of `publishedNow`.
 *
 * "Original" means the values captured when the draft was generated. If the
 * merchant edited the page in Shopify admin after publishing, revert still
 * restores the captured values — that's the contract the button promises.
 */
export async function revertActivityLogEntryStreaming(
  res: Response,
  isCancelled: () => boolean,
  entryId: number,
  opts: { draftIds?: string[] } = {},
): Promise<void> {
  const safeWrite = (payload: string) => {
    if (isCancelled() || res.writableEnded || res.destroyed) return;
    try {
      res.write(payload);
    } catch {
      /* socket torn down — swallow */
    }
  };

  try {
    const entryResult = await getActivityLogEntry(entryId, { withDrafts: false });
    if (!entryResult.success || !entryResult.data) {
      safeWrite(
        `data: ${JSON.stringify({
          type: 'error',
          message: entryResult.error?.message || 'Entry not found',
        })}\n\n`,
      );
      if (!res.writableEnded) res.end();
      return;
    }
    const entry: ActivityLogEntry = entryResult.data;
    const selectedIds = opts.draftIds ? new Set(opts.draftIds) : null;

    const store = await getStoreById(entry.storeId);
    if (!store) throw new Error('Store not found for activity log entry');

    // Only rows that are actually published can be reverted; narrow to the
    // caller's selection if one was sent.
    const published =
      (await selectEntryDrafts([entryId], { publishedOnly: true })).get(entryId) ?? [];
    const requested = selectedIds
      ? published.filter((d) => selectedIds.has(d.resourceId))
      : published;
    // A resource that a LATER batch also published carries that batch's
    // content on Shopify now — reverting this entry's copy would overwrite
    // it. Report those as failed instead of touching them.
    const elsewhere = await selectPublishedElsewhere(entry.storeId, entryId, requested);
    const todo = requested.filter((d) => !elsewhere.has(d.resourceId));

    safeWrite(`data: ${JSON.stringify({ type: 'start', total: requested.length })}\n\n`);
    log.info('revert-stream', `start entry=${entryId} shop=${store.shop} todo=${todo.length} ofTotalDrafts=${entry.draftsCount} selected=${selectedIds ? selectedIds.size : 'all'}`);

    let revertedNow = 0;
    let failed = 0;
    let completed = 0;
    /** Successfully restored drafts — feeds the post-response cache patch. */
    const revertedItems: ActivityLogDraftItem[] = [];

    for (const d of requested) {
      if (!elsewhere.has(d.resourceId)) continue;
      failed++;
      completed++;
      safeWrite(
        `data: ${JSON.stringify({
          type: 'progress',
          current: completed,
          total: requested.length,
          success: revertedNow,
          failed,
          itemId: d.resourceId,
          error: 'Published again by a later batch — revert that batch instead',
        })}\n\n`,
      );
    }

    // Same bounded pool + retry policy as publish (see the rate-limit note
    // there) — a revert is the same mutation with different values.
    const CONCURRENCY = 5;
    const limit = createLimit(CONCURRENCY);
    const tPoolStart = Date.now();

    const tasks = todo.map((d) =>
      limit(async () => {
        if (isCancelled()) return;

        let current: number;
        try {
          await withShopifyRetry(
            () =>
              pushSeoForOne(store.shop, store.access_token, {
                id: d.resourceId,
                type: d.resourceType,
                // An absent original means the field was empty before we
                // published — null clears it on Shopify again.
                title: d.currentTitle ?? null,
                description: d.currentDescription ?? null,
              }),
            `pushSeoForOne(revert) ${d.resourceId}`,
          );

          await markDraftReverted(entryId, d).catch((e: any) =>
            log.error('revert-stream', `row flip failed for ${d.resourceId} (restored on Shopify, flag missed):`, e?.message ?? e),
          );
          revertedItems.push(d);
          revertedNow++;
          completed++;
          current = completed;

          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total: requested.length,
              success: revertedNow,
              failed,
              itemId: d.resourceId,
            })}\n\n`,
          );
        } catch (err: any) {
          failed++;
          completed++;
          current = completed;
          log.error('revert-stream', `push failed for ${d.resourceId}:`, err?.message ?? err);
          safeWrite(
            `data: ${JSON.stringify({
              type: 'progress',
              current,
              total: requested.length,
              success: revertedNow,
              failed,
              itemId: d.resourceId,
              error: err?.message || String(err),
            })}\n\n`,
          );
        }
      }),
    );

    await Promise.all(tasks);

    const poolElapsed = Date.now() - tPoolStart;
    log.info('revert-stream', `pool done entry=${entryId} revertedNow=${revertedNow} failed=${failed} total=${todo.length} elapsed=${poolElapsed}ms`);

    // Derive the counter + status from the rows, never decrement. Zero
    // published rows means the entry is a plain draft batch again.
    const totalPublished = await recountEntryPublished(entryId);
    // "Nothing published" wins first: with drafts_count 0 (a PATCH can set
    // it) `0 >= 0` would otherwise read as fully published.
    let newStatus: ActivityLogStatus;
    if (totalPublished === 0) newStatus = 'saved';
    else if (totalPublished >= entry.draftsCount) newStatus = 'published';
    else newStatus = 'partially_published';

    // Only rewrite the status when something actually changed hands — a
    // no-op revert must not flip e.g. `in_review` to `saved`.
    if (revertedNow > 0) {
      await updateActivityLogEntry(entryId, { status: newStatus });
    } else {
      newStatus = entry.status;
    }
    log.info('revert-stream', `entry updated entry=${entryId} status=${newStatus} totalPublished=${totalPublished}/${entry.draftsCount}`);

    const cacheUpdates = new Map<
      string,
      { metaTitle: string; metaDescription: string; type: SeoResourceType }
    >();
    for (const d of revertedItems) {
      cacheUpdates.set(d.resourceId, {
        metaTitle: d.currentTitle ?? '',
        metaDescription: d.currentDescription ?? '',
        type: d.resourceType,
      });
    }

    // Clear the stamp BEFORE `done` — same reasoning as the publish path.
    if (cacheUpdates.size > 0) {
      await clearAppPublished(
        entry.storeId,
        [...cacheUpdates].map(([resourceId, update]) => ({ id: resourceId, type: update.type })),
      ).catch((e: any) =>
        log.warn('seo-rows', `clearAppPublished failed entry=${entryId}:`, e?.message ?? e),
      );
    }

    safeWrite(
      `data: ${JSON.stringify({
        type: 'done',
        entryId,
        revertedNow,
        failed,
        totalPublished,
        status: newStatus,
      })}\n\n`,
    );
    if (!res.writableEnded) res.end();

    // Post-response, fire-and-forget — same reasoning as the publish path.
    if (cacheUpdates.size > 0) {
      applyMetaUpdatesToCache(entry.storeId, cacheUpdates).catch((e: any) =>
        log.warn('revert-stream', `post-response cache patch failed entry=${entryId}:`, e?.message ?? e),
      );
    }
  } catch (error: any) {
    log.error('test-api-calls', 'revertActivityLogEntryStreaming fatal error:', error);
    safeWrite(
      `data: ${JSON.stringify({
        type: 'error',
        message: error?.message || String(error),
      })}\n\n`,
    );
    if (!res.writableEnded) res.end();
  }
}
