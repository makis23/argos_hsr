// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/cache.ts
//
// Surgical writes to the catalog tables for the paths that change ONE resource
// (or a handful) rather than re-scanning: publish, inline meta edits, and the
// resource-changed webhook.
//
// This file used to own `shopify_seo_scan_cache` — a gzipped JSON blob holding
// an entire store's catalog per row. Reading one product meant gunzipping and
// parsing the whole store; changing one meant rewriting it (~14s on the large
// stores). All of that is gone: storage is now one row per resource in
// shopify_product / _collection / _page / _article (+ shopify_resource_detail),
// and this module is the thin write layer over resource-store for those paths.

import { getStoreByShop } from './core';
import { fetchRowsByIds } from './scanners-full';
import * as rowStore from './resource-store';
import { resourceTypeFromGid } from './resource-store';
import type { SeoResourceType, SeoRowFull } from '@argos/types';
import { log } from '../../../../../utils/log';

/**
 * Apply metaTitle/metaDescription changes to the catalog tables after a
 * publish or an inline edit, then re-derive what those changes affect:
 * duplicate flags (scoped to the touched hashes) and the store rollup.
 *
 * Update-only by contract — a resource missing from the tables is left for the
 * next scan, never inserted here.
 *
 * Kept the historical name because publish.ts and seo-update.ts call it; the
 * "cache" it patches is now the tables themselves.
 */
export async function applyMetaUpdatesToCache(
  storeId: number,
  updates: Map<string, { metaTitle?: string; metaDescription?: string; type?: SeoResourceType }>,
): Promise<void> {
  if (!storeId || updates.size === 0) return;

  // Only entries carrying a type and BOTH fields can be routed — a partial
  // patch would blank the other field on the row. Every current caller
  // (publish, seoUpdate, seoUpdateBulk) sends both.
  const routable = new Map<
    string,
    { type: SeoResourceType; metaTitle: string; metaDescription: string }
  >();
  const touchedTypes = new Set<SeoResourceType>();
  for (const [resourceId, update] of updates) {
    if (!update.type || update.metaTitle === undefined || update.metaDescription === undefined) {
      continue;
    }
    routable.set(resourceId, {
      type: update.type,
      metaTitle: update.metaTitle,
      metaDescription: update.metaDescription,
    });
    touchedTypes.add(update.type);
  }
  if (routable.size === 0) return;

  const { touchedHashes } = await rowStore.applyMetaUpdates(storeId, routable);
  await rowStore.recomputeDuplicates(storeId, { hashes: touchedHashes });
  await rowStore.refreshStoreRollup(storeId, [...touchedTypes]);
}

/**
 * Drop every catalog row for a shop. The old blob's DELETE; now a per-store
 * clear across the resource, detail, membership, rollup and state tables.
 * The next read finds no scan state and runs a foreground scan.
 */
export async function invalidateScanCacheForShop(shop: string): Promise<{ deleted: number }> {
  try {
    const store = await getStoreByShop(shop);
    if (!store?.id) return { deleted: 0 };
    return await rowStore.clearStore(store.id);
  } catch (e: any) {
    log.warn('seo-rows', `invalidate failed for shop=${shop}:`, e?.message ?? e);
    return { deleted: 0 };
  }
}

/**
 * Refresh ONE resource after an external change (the resource-changed
 * webhook). On delete → remove the row and its detail/membership. On
 * create/update → re-fetch just that item via nodes(ids:) and upsert it,
 * then re-scope the duplicate pass to the hashes it touched.
 *
 * Stamped with the store's CURRENT scan epoch, never a new one: a fresh epoch
 * would make every other row look stale to the next sweep.
 */
export async function refreshCachedItem(
  shop: string,
  resourceId: string,
  deleted = false,
): Promise<{ ok: boolean }> {
  try {
    const store = await getStoreByShop(shop);
    if (!store?.id) return { ok: false };
    const storeId = store.id;
    const type = resourceTypeFromGid(resourceId);
    if (!type) {
      log.warn('seo-rows', `refresh-item: unrecognised GID ${resourceId}`);
      return { ok: false };
    }

    if (deleted) {
      await rowStore.deleteRows(storeId, [{ id: resourceId, type }]);
      await rowStore.refreshStoreRollup(storeId, [type]);
      return { ok: true };
    }

    // No scan state means this store has never been scanned — the next read
    // runs a foreground scan and will pick this item up, so skip the fetch.
    const scanState = await rowStore.readScanState(storeId);
    if (!scanState) return { ok: true };

    const rows = await fetchRowsByIds(store.shop, store.access_token, scanState.shopDomain, [
      resourceId,
    ]);
    const row: SeoRowFull | undefined = rows[0];
    if (!row) {
      // Couldn't fetch it (likely deleted or unavailable) — drop it.
      await rowStore.deleteRows(storeId, [{ id: resourceId, type }]);
      await rowStore.refreshStoreRollup(storeId, [type]);
      return { ok: true };
    }

    await rowStore.upsertLightRows(storeId, type, [row], scanState.scanEpoch);
    await rowStore.upsertDetailRows(storeId, type, [row]);
    const { touchedHashes } = await rowStore.applyMetaUpdates(
      storeId,
      new Map([
        [
          resourceId,
          {
            type,
            metaTitle: row.metaTitle ?? '',
            metaDescription: row.metaDescription ?? '',
          },
        ],
      ]),
    );
    await rowStore.recomputeDuplicates(storeId, { hashes: touchedHashes });
    await rowStore.refreshStoreRollup(storeId, [type]);
    return { ok: true };
  } catch (e: any) {
    log.warn('seo-rows', `refresh-item failed shop=${shop} id=${resourceId}:`, e?.message ?? e);
    return { ok: false };
  }
}
