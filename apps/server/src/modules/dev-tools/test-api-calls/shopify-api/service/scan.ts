// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/scan.ts
//
// Scan orchestration: cache-backed reads, the background SWR warmers, and
// the streaming forced rescan.

import type { Response } from 'express';
import { classifyRows, rowSeverity } from '../seo-rules';
import { getStoreById, getStoreByShop, graphqlRequest } from './core';
import {
  getShopDomain,
  scanArticlesGraphql,
  scanCollectionsGraphql,
  scanPagesGraphql,
} from './scanners';
import { scanArticlesFull, scanCollectionsFull, scanPagesFull } from './scanners-full';
import { scanCollectionMembersWithStrategy, scanProductsWithStrategy } from './bulk-scan';
import * as rowStore from './resource-store';
import type { SeoResourceType, SeoRow, SeoRowFull, SeoScanResult, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

// ---------------------------------------------------------------------------
// Every scan writes the per-resource tables (shopify_product / _collection /
// _page / _article + detail, state and rollup). These tables ARE the catalog
// store — the gzipped `shopify_seo_scan_cache` blob they replaced is gone.
// ---------------------------------------------------------------------------

/** ACCESS_DENIED means the token permanently cannot see this resource type, so
 *  "empty" is the correct steady state and the table is swept to zero. Any
 *  other error is transient: skip BOTH the upsert and the sweep so the
 *  previous generation keeps serving. Same predicate as the blob's
 *  blockingWarnings gate, but applied per type. */
const isPermanentDenial = (message: string | null) => !!message && /access denied/i.test(message);

/**
 * Allocate the mirror epoch AT SNAPSHOT START (before the Shopify fetch), not
 * at write time. Epochs are DB-allocated and monotonic per store, so
 * allocation order = snapshot order even across App Engine instances. An
 * overlapping older-snapshot scan (a slow bulk 'full' vs a quick SWR 'all')
 * then carries the LOWER epoch: its upserts can't regress newer stamps
 * (GREATEST) and its sweep (`scan_epoch < epoch`) can't delete rows only the
 * newer snapshot saw. Never throws — epoch 0 skips the mirror.
 */
async function allocateMirrorEpoch(storeId: number | undefined): Promise<number> {
  if (!storeId) return 0;
  try {
    return await rowStore.nextScanEpoch(storeId);
  } catch (e: any) {
    log.warn('seo-rows', `epoch allocation failed store=${storeId}:`, e?.message ?? e);
    return 0;
  }
}

interface TypeScanResult {
  type: SeoResourceType;
  rows: SeoRowFull[];
  /** Raw scanner error message; null on success. Classified here via
   *  isPermanentDenial — callers never pre-classify. */
  error: string | null;
}

/** Serializes writes per store so a light and a detail scan never interleave
 *  their batches. Fire-and-forget from the scan's perspective: the scan's
 *  Shopify work is what the merchant is waiting on, and the tables are read
 *  by the NEXT request, not this one. */
const mirrorQueueByStore = new Map<number, Promise<void>>();

function queueMirrorScanToRows(
  storeId: number | undefined,
  shopDomain: string,
  scannedAt: Date,
  epoch: number,
  typeResults: TypeScanResult[],
  opts: { detail: boolean; storeUrl?: string; accessToken?: string },
): void {
  if (!storeId || !epoch) return;
  const previous = mirrorQueueByStore.get(storeId) ?? Promise.resolve();
  const next = previous.then(() =>
    mirrorScanToRows(storeId, shopDomain, scannedAt, epoch, typeResults, opts),
  );
  mirrorQueueByStore.set(storeId, next);
  void next.finally(() => {
    if (mirrorQueueByStore.get(storeId) === next) mirrorQueueByStore.delete(storeId);
  });
}

/**
 * Resolves once the store's currently-queued mirrors (row writes + scan-state
 * commit) have landed. For callers whose completion signal makes a client
 * IMMEDIATELY re-read the tables — the rescan stream's `done` frame triggers
 * a loader revalidate, and emitting it before the state commit made the
 * cache-status probe read "stale" and kick a redundant whole-store SWR warm.
 * Never rejects (the mirror itself never throws).
 */
function mirrorSettled(storeId: number | undefined): Promise<void> {
  if (!storeId) return Promise.resolve();
  return mirrorQueueByStore.get(storeId) ?? Promise.resolve();
}

/**
 * Refresh collection -> product membership for a store.
 *
 * Runs ONLY off the detail scan (a light scan must never touch the junction)
 * and DETACHED from it: on a large catalog this is a bulk operation plus a
 * multi-million-row ingest, and no merchant-facing path may wait on that.
 * Generation falls back to a live Shopify sample while it is still in flight.
 *
 * Never throws — membership is an enrichment, not a correctness requirement.
 */
function refreshCollectionMembership(
  storeId: number,
  storeUrl: string,
  accessToken: string,
  epoch: number,
): void {
  void (async () => {
    const startedAt = Date.now();
    try {
      const membership = await scanCollectionMembersWithStrategy(storeUrl, accessToken);
      // Whole-store snapshot → batched epoch ingest + one sweep, NOT
      // per-collection replace transactions (that shape cost ~5 round trips
      // per collection and died mid-run on a 4,499-collection store).
      const { rows } = await rowStore.ingestCollectionMembers(storeId, membership, epoch);
      log.info('seo-rows', `membership store=${storeId} collections=${membership.size} members=${rows} ${Date.now() - startedAt}ms`);
    } catch (e: any) {
      log.warn('seo-rows', `membership refresh failed store=${storeId}:`, e?.message ?? e);
    }
  })();
}

/**
 * Mirror one scan into the per-resource tables. Never throws: a dual-write
 * failure must not fail the scan whose blob write already succeeded.
 */
async function mirrorScanToRows(
  storeId: number,
  shopDomain: string,
  scannedAt: Date,
  epoch: number,
  typeResults: TypeScanResult[],
  opts: { detail: boolean; storeUrl?: string; accessToken?: string },
): Promise<void> {
  const mirrorStartedAt = Date.now();
  try {
    const sweptTypes: SeoResourceType[] = [];

    for (const { type, rows, error } of typeResults) {
      if (error && !isPermanentDenial(error)) continue; // transient — leave prior rows
      if (rows.length > 0) {
        await rowStore.upsertLightRows(storeId, type, rows, epoch);
        if (opts.detail) await rowStore.upsertDetailRows(storeId, type, rows, scannedAt);
      }
      await rowStore.sweepEpoch(storeId, type, epoch);
      sweptTypes.push(type);
    }

    if (sweptTypes.length > 0) {
      // Duplicate detection is corpus-wide, so it runs once after every type
      // has landed — never per type, never on a read.
      await rowStore.recomputeDuplicates(storeId);
      await rowStore.rebuildAppPublished(storeId);
      await rowStore.refreshStoreRollup(storeId, sweptTypes);
    }

    // Freshness advances only when nothing failed transiently — same predicate
    // the blob write uses, so SWR keeps retrying instead of publishing a
    // truncated catalog as fresh.
    const anyTransient = typeResults.some((r) => r.error && !isPermanentDenial(r.error));
    if (!anyTransient) await rowStore.commitScanState(storeId, shopDomain ?? '', scannedAt);

    log.info('seo-rows', `mirror store=${storeId} epoch=${epoch} types=${sweptTypes.join(',') || 'none'} ` +
        `detail=${opts.detail} transient=${anyTransient} ${Date.now() - mirrorStartedAt}ms`);

    // Membership rides the DETAIL scan only, and only when collections
    // actually landed — a swept-empty or transiently-failed collections type
    // must not trigger a refresh that would wipe good rows.
    if (opts.detail && opts.storeUrl && opts.accessToken && sweptTypes.includes('collection')) {
      refreshCollectionMembership(storeId, opts.storeUrl, opts.accessToken, epoch);
    }

    // COLD-START WARM. A light scan writes no body_html, so a store that has
    // never been detail-scanned (first install, or its rows were cleared) has
    // an empty detail table — every later generate would then pay a live
    // Shopify fetch for its resource. Kick ONE background detail scan now, so
    // detail (and collection membership, which rides it) is already in place
    // by the time the merchant reaches Generate.
    //
    // Gated on EMPTY, never on staleness: a store with detail that has merely
    // gone stale on a few rows is repaired per row by the generate paths, and
    // rescanning 75k rows to fix a handful would be wildly disproportionate.
    // Deduped per store by warmFullScanInBackground's own in-flight guard.
    if (!opts.detail && opts.storeUrl && opts.accessToken && sweptTypes.length > 0) {
      const storeUrl = opts.storeUrl;
      const accessToken = opts.accessToken;
      void (async () => {
        try {
          if (await rowStore.hasAnyDetail(storeId)) return;
          log.info('seo-rows', `store=${storeId} has no detail — warming after light scan`);
          warmFullScanInBackground(storeId, storeUrl, accessToken, shopDomain);
        } catch (e: any) {
          log.warn('seo-rows', `cold-start detail check failed store=${storeId}:`, e?.message ?? e);
        }
      })();
    }
  } catch (e: any) {
    log.warn('seo-rows', `mirror failed store=${storeId}:`, e?.message ?? e);
  }
}
// Dedup guard: at most one background scan per (store, mode) in flight at a
// time. Keyed `${storeId}:${mode}` — 'all' (SWR refresh) and 'full' (generate
// warm) can run concurrently for the same store, but never two of the same.
const scanWarmInFlight = new Set<string>();

// ---------------------------------------------------------------------------
// In-flight FORCED-rescan registry.
//
// `/seo-scan/stream` force-scans unconditionally — that's its whole contract —
// and `scanWarmInFlight` above only guards BACKGROUND warms. So without this,
// two tabs (or one impatient reload, or the dashboard's first-scan screen
// racing a merchant-clicked Rescan) each kicked off a full concurrent scan of
// the same store: double the Shopify traffic and two writers racing the same
// cache row.
//
// The first caller owns the scan. Later callers attach as listeners, get the
// last `start` / `progress` frame replayed immediately so their bar isn't
// blank while they wait, then ride the same broadcast through to `done`.
// Per-process, like every other guard in this module — two App Engine
// instances can still overlap. That residue is bounded and benign: both runs
// write the same row with equivalent data, last writer wins.
// ---------------------------------------------------------------------------
type RescanFrameWriter = (payload: unknown) => void;

interface RescanRun {
  /** One writer per connected client, including the owner's. */
  listeners: Set<RescanFrameWriter>;
  /** Replayed to late joiners so an attached tab shows state at once. */
  lastStart: unknown | null;
  lastProgress: unknown | null;
  /** Resolves once the terminal frame has been broadcast. */
  finished: Promise<void>;
}

const rescanRuns = new Map<number, RescanRun>();

// -------------------------------------------------------------------------
// SEO scan — products, collections, and pages with metaTitle/metaDescription.
// Mirrors the frontend's SeoScanService so the Shopify app's "Published
// activity log view" page can consume a single backend endpoint rather than
// calling Shopify GraphQL from within the app.
// -------------------------------------------------------------------------
export async function scanSeoData(params: {
  storeId?: number;
  shop?: string;
  forceRefresh?: boolean;
}): Promise<ShopifyApiResponse> {
  try {
    const store = params.storeId
      ? await getStoreById(params.storeId)
      : params.shop
        ? await getStoreByShop(params.shop)
        : null;

    if (!store) {
      return {
        success: false,
        error: { message: 'Store not found', status: 404 },
      };
    }

    // getStoreById returns shop+access_token only. We need the numeric id
    // for the cache key. Look it up by shop when only shop was passed in.
    const storeId: number | undefined =
      store.id ?? (params.shop ? (await getStoreByShop(params.shop))?.id : params.storeId);

    const storeUrl: string = store.shop;
    const accessToken: string = store.access_token;

    // Table lookup — stale-while-revalidate. A FRESH generation is returned
    // as-is. An EXPIRED one is still returned instantly (flagged `stale:
    // true`) with a background refresh kicked off, so the merchant never waits
    // on a live scan once the tables have been primed at least once. Skipped
    // entirely when forceRefresh is set (the Shopify app's "Rescan" button
    // passes ?forceRefresh=true) so the merchant always gets a live scan.
    if (storeId && !params.forceRefresh) {
      const scanState = await rowStore.readScanState(storeId);
      if (scanState) {
        const byType = await rowStore.selectAllRows(storeId, scanState.shopDomain);
        if (scanState.isStale) {
          log.info('seo-scan', `stale hit store=${storeId}: serving ${byType.product.length}p/${byType.collection.length}c/${byType.page.length}pg + background refresh`);
          warmAllScanInBackground(storeId, storeUrl, accessToken);
        } else {
          log.info('seo-scan', `table hit store=${storeId}: ${byType.product.length}p/${byType.collection.length}c/${byType.page.length}pg`);
        }
        return {
          success: true,
          data: {
            products: byType.product,
            collections: byType.collection,
            pages: byType.page,
            articles: byType.article,
            shopDomain: scanState.shopDomain,
            scannedAt: scanState.scannedAt,
            ...(scanState.isStale ? { stale: true } : {}),
          },
        };
      }
    }

    // Never scanned into the tables (first scan for this store, or a hard
    // clear) — scan in the foreground; the caller waits this one time.
    log.info('seo-scan', `no scan state store=${storeId ?? '?'} shop=${storeUrl} — running full Shopify scan`);
    const result = await scanAllAndCache(storeId, storeUrl, accessToken);
    return { success: true, data: result };
  } catch (error: any) {
    log.error('test-api-calls', 'Error scanning SEO data:', error);
    return {
      success: false,
      error: { message: error.message, status: error.status || 500 },
    };
  }
}

/**
 * Returns only items that have a non-empty metaTitle — matches the
 * "isPublished" filter used by the statbid-meta-seo published-view loader.
 */
/**
 * Run the lightweight 'all' scan (all four resource types in parallel) and
 * cache it unless a TRANSIENT failure truncated the result. Used by BOTH the
 * foreground cache-miss path in scanSeoData and the stale-while-revalidate
 * background warm. Products route through Bulk Operations on large catalogs
 * (see scanProductsWithStrategy).
 */
export async function scanAllAndCache(
  storeId: number | undefined,
  storeUrl: string,
  accessToken: string,
  // Live per-batch progress tap — only the streaming rescan passes this.
  // `scanned` is cumulative for that resource type (the four scanners run
  // in parallel, so the caller aggregates across phases).
  onProgress?: (phase: 'products' | 'collections' | 'pages' | 'articles', scanned: number) => void,
): Promise<SeoScanResult & { warnings?: string[] }> {
  const tScanStart = Date.now();
  const shopDomain = await getShopDomain(storeUrl, accessToken);
  // Before the Shopify fetch — see allocateMirrorEpoch for why timing matters.
  const mirrorEpoch = await allocateMirrorEpoch(storeId);

  // Each resource is scanned independently and tolerated individually —
  // e.g. if the installed app scopes don't include `read_content`, the
  // `pages` query returns ACCESS_DENIED, and we shouldn't throw away
  // products+collections just because of that.
  const safe = async <T>(
    fn: () => Promise<T>,
    label: string,
  ): Promise<{ data: T | null; error: string | null }> => {
    try {
      return { data: await fn(), error: null };
    } catch (e: any) {
      log.warn('seo-scan', `${label} failed: ${e?.message ?? e}`);
      return { data: null, error: e?.message ?? String(e) };
    }
  };

  // `const` alias so the narrowing survives into the per-type closures.
  const tap = onProgress;
  const [prodResult, collResult, pageResult, articleResult] = await Promise.all([
    safe(
      () =>
        scanProductsWithStrategy(
          storeUrl,
          accessToken,
          shopDomain,
          'all',
          tap && ((n) => tap('products', n)),
        ),
      'products',
    ),
    safe(
      () =>
        scanCollectionsGraphql(
          storeUrl,
          accessToken,
          shopDomain,
          tap && ((n) => tap('collections', n)),
        ),
      'collections',
    ),
    safe(
      () => scanPagesGraphql(storeUrl, accessToken, shopDomain, tap && ((n) => tap('pages', n))),
      'pages',
    ),
    safe(
      () =>
        scanArticlesGraphql(storeUrl, accessToken, shopDomain, tap && ((n) => tap('articles', n))),
      'articles',
    ),
  ]);

  const warnings: string[] = [];
  if (prodResult.error) warnings.push(`products: ${prodResult.error}`);
  if (collResult.error) warnings.push(`collections: ${collResult.error}`);
  if (pageResult.error) warnings.push(`pages: ${pageResult.error}`);
  if (articleResult.error) warnings.push(`articles: ${articleResult.error}`);

  const result: SeoScanResult & { warnings?: string[] } = {
    products: prodResult.data ?? [],
    collections: collResult.data ?? [],
    pages: pageResult.data ?? [],
    articles: articleResult.data ?? [],
    shopDomain,
    scannedAt: new Date().toISOString(),
  };
  if (warnings.length > 0) result.warnings = warnings;

  log.info('seo-scan', `scan done shop=${storeUrl} ${result.products.length}p/${result.collections.length}c/${result.pages.length}pg warnings=${warnings.length} elapsed=${Date.now() - tScanStart}ms`);

  // Persist into the per-resource tables. A TRANSIENT failure no longer
  // discards the whole scan the way the all-or-nothing blob write did:
  // per-type sweeps isolate it to the type that failed, so a throttled
  // collections page keeps a completed 69k-product scan. ACCESS_DENIED (the
  // token lacks read_content for pages/articles) is a permanent steady state,
  // so that type is legitimately swept to empty.
  //
  // Queued, not awaited: the merchant is waiting on the Shopify scan above,
  // and these rows are read by the NEXT request.
  queueMirrorScanToRows(
    storeId,
    shopDomain,
    new Date(result.scannedAt),
    mirrorEpoch,
    [
      { type: 'product', rows: result.products, error: prodResult.error },
      { type: 'collection', rows: result.collections, error: collResult.error },
      { type: 'page', rows: result.pages, error: pageResult.error },
      { type: 'article', rows: result.articles ?? [], error: articleResult.error },
    ],
    { detail: false, storeUrl, accessToken },
  );

  return result;
}

/**
 * `GET /api/shopify/seo-scan/cache-status` — one indexed row from
 * shopify_scan_state, no catalog rows and no Shopify call.
 *
 * The Shopify app's dashboard loader awaits this on every open to branch
 * between the streamed dashboard and the first-scan screen, so it has to stay
 * in single-indexed-row territory. Both failure branches report
 * `cached: true`: a first-scan screen for a store we can't resolve, or whose
 * state read errored, could only ever fail.
 */
export async function seoScanCacheStatus(params: {
  storeId?: number;
  shop?: string;
}): Promise<ShopifyApiResponse> {
  try {
    let storeId = params.storeId;
    if (!storeId && params.shop) {
      storeId = (await getStoreByShop(params.shop))?.id;
    }
    if (!storeId) {
      return { success: true, data: { cached: true, stale: false, scannedAt: null } };
    }
    const state = await rowStore.readScanState(storeId);
    return {
      success: true,
      data: {
        cached: Boolean(state),
        stale: state?.isStale ?? false,
        scannedAt: state?.scannedAt ?? null,
        updatedAt: state?.updatedAt ?? null,
      },
    };
  } catch (error: any) {
    log.warn('seo-scan', 'cache-status read failed:', error?.message ?? error);
    return { success: true, data: { cached: true, stale: false, scannedAt: null } };
  }
}

/**
 * Fire-and-forget refresh of the 'all' cache — the revalidate half of
 * stale-while-revalidate. scanSeoData serves the expired row instantly and
 * calls this; the next read (or the dashboard's auto-revalidate) picks up
 * the fresh row. Deduped per store so a burst of stale reads triggers ONE
 * scan. A process restart just drops the guard — the next stale read
 * re-triggers it.
 */
export function warmAllScanInBackground(
  storeId: number,
  storeUrl: string,
  accessToken: string,
): void {
  const key = `${storeId}:all`;
  if (!storeId || scanWarmInFlight.has(key)) return;
  scanWarmInFlight.add(key);
  log.info('seo-scan-cache', `background 'all' warm started store=${storeId}`);
  void (async () => {
    try {
      await scanAllAndCache(storeId, storeUrl, accessToken);
      // Hold the guard through the queued mirror + scan-state commit: the
      // scan returning doesn't clear the staleness flag — the commit does,
      // a few seconds later. Releasing early let a read in that gap see
      // "stale" and spawn a second identical whole-store warm (observed
      // live: two full bulk scans 10s apart for one SWR refresh).
      await mirrorSettled(storeId);
    } catch (e: any) {
      log.warn('seo-scan-cache', `background 'all' warm failed store=${storeId}:`, e?.message ?? e);
    } finally {
      scanWarmInFlight.delete(key);
    }
  })();
}

/**
 * Run the complete full-detail scan (all four resource types) and write it to
 * the 'full' cache, then return the scanned rows. Per-type failures (e.g. a
 * missing read_content scope) are tolerated and that type comes back empty;
 * the cache is only written when every attempted type succeeded, so a
 * transient failure doesn't poison the cache for the whole TTL.
 */
export async function scanFullAndCache(
  storeId: number,
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
): Promise<SeoRowFull[]> {
  // Before the Shopify fetch — see allocateMirrorEpoch for why timing matters.
  const mirrorEpoch = await allocateMirrorEpoch(storeId);

  // Only TRANSIENT failures block the cache write. ACCESS_DENIED (no
  // read_content for pages/articles) is permanent — that type is just empty
  // for this store, so we still cache the accessible types. Same
  // { data, error } shape as scanAllAndCache's safe(), so both mirror call
  // sites pass raw scanner errors and classification lives in ONE place
  // (isPermanentDenial).
  const safe = async (
    fn: () => Promise<SeoRowFull[]>,
    label: string,
  ): Promise<{ data: SeoRowFull[]; error: string | null }> => {
    try {
      return { data: await fn(), error: null };
    } catch (e: any) {
      const message = e?.message ?? String(e);
      log.warn('scanFullAndCache', `${label} failed: ${message}`);
      return { data: [], error: message };
    }
  };

  const [prodResult, collResult, pageResult, articleResult] = await Promise.all([
    safe(() => scanProductsWithStrategy(storeUrl, accessToken, shopDomain, 'full'), 'products'),
    safe(() => scanCollectionsFull(storeUrl, accessToken, shopDomain), 'collections'),
    safe(() => scanPagesFull(storeUrl, accessToken, shopDomain), 'pages'),
    safe(() => scanArticlesFull(storeUrl, accessToken, shopDomain), 'articles'),
  ]);
  const products = prodResult.data;
  const collections = collResult.data;
  const pages = pageResult.data;
  const articles = articleResult.data;
  const transientWarnings = (
    [
      ['products', prodResult.error],
      ['collections', collResult.error],
      ['pages', pageResult.error],
      ['articles', articleResult.error],
    ] as const
  )
    .filter(([, error]) => error && !isPermanentDenial(error))
    .map(([label]) => label);

  // Persist the detail payload: body_html into shopify_resource_detail plus
  // the small product-only columns. Queued, not awaited — bulk-generate Path C
  // awaits this function for the ROWS it returns, which are already in hand.
  queueMirrorScanToRows(
    storeId,
    shopDomain,
    new Date(),
    mirrorEpoch,
    [
      { type: 'product', rows: products, error: prodResult.error },
      { type: 'collection', rows: collections, error: collResult.error },
      { type: 'page', rows: pages, error: pageResult.error },
      { type: 'article', rows: articles, error: articleResult.error },
    ],
    { detail: true, storeUrl, accessToken },
  );
  if (transientWarnings.length > 0) {
    log.warn('scanFullAndCache', `partial detail scan store=${storeId}, transient failures: ${transientWarnings.join(', ')} — those types keep their previous rows`);
  }
  return [...products, ...collections, ...pages, ...articles];
}

/**
 * Fire-and-forget warm of the 'full' cache. Used by the cheap cold-cache
 * generate paths (bulkGenerate Path B + generateOne) so the user's request is
 * served immediately while the complete scan repopulates the cache for next
 * time. Deduped per store via `fullScanInFlight` so overlapping generates
 * don't spawn N concurrent full scans. A ts-node-dev restart just drops the
 * guard — the next cold generate re-triggers it.
 */
export function warmFullScanInBackground(
  storeId: number,
  storeUrl: string,
  accessToken: string,
  shopDomain?: string,
): void {
  const key = `${storeId}:full`;
  if (!storeId || scanWarmInFlight.has(key)) return;
  scanWarmInFlight.add(key);
  log.info('seo-scan-cache', `background 'full' warm started store=${storeId}`);
  // Fully detached — never awaited on a request path. Resolves shopDomain
  // itself when the caller doesn't have it (e.g. generateOne), so the user's
  // response isn't blocked by the extra lookup.
  void (async () => {
    try {
      const domain = shopDomain ?? (await getShopDomain(storeUrl, accessToken).catch(() => ''));
      await scanFullAndCache(storeId, storeUrl, accessToken, domain);
      // Same gap as the 'all' warm: this warm's trigger ("store has no
      // detail") only flips once the queued detail mirror lands — hold the
      // guard until then so a check in the gap dedupes instead of spawning
      // a second full detail scan.
      await mirrorSettled(storeId);
    } catch (e: any) {
      log.warn('seo-scan-cache', `background 'full' warm failed store=${storeId}:`, e?.message ?? e);
    } finally {
      scanWarmInFlight.delete(key);
    }
  })();
}

/**
 * Streaming forced rescan — SSE feed for the dashboard's Rescan button.
 * Always live-scans (the whole point of Rescan is bypassing the cache),
 * writes the fresh 'all' row back via scanAllAndCache, then busts the
 * heavyweight 'full' row so the next bulk-generate re-scans too — the same
 * two-step the old non-streaming rescan action performed, but with real
 * per-batch progress instead of a silent 5–60 s round-trip.
 *
 * Frames match the other streams (plain `data: {type: ...}` lines, no
 * `event:` field — the frontend hooks parse on `onmessage`):
 *   start    { total }   — productsCount+collectionsCount+pagesCount upfront
 *                          (QueryRoot has no articlesCount — schema-checked
 *                          through 2025-10; it exists only per-Blog — so the
 *                          total grows as article pages stream in; 0 when
 *                          the counts query failed → indeterminate UI)
 *   progress { current, total, phase }
 *   done     { total, products, collections, pages, articles,
 *              critical, needsWork, good, warnings, elapsedMs }
 *   error    { message }
 */
export async function rescanAllStreaming(
  res: Response,
  isCancelled: () => boolean,
  params: { shop?: string; storeId?: number },
): Promise<void> {
  const t0 = Date.now();
  /** This connection's writer. Dead once its client disconnects; the run it
   *  belongs to carries on regardless (the cache write is the point). */
  const write: RescanFrameWriter = (payload: unknown) => {
    if (isCancelled() || res.writableEnded || res.destroyed) return;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      /* socket torn down — swallow */
    }
  };

  let store: any = null;
  let storeId: number | undefined;
  try {
    store = params.storeId
      ? await getStoreById(params.storeId)
      : params.shop
        ? await getStoreByShop(params.shop)
        : null;
    // getStoreById selects shop + access_token only, so fall back to the id
    // the caller already handed us.
    storeId = store ? (store.id ?? params.storeId) : undefined;
  } catch (e: any) {
    log.error('rescan-stream', 'store lookup failed:', e?.message ?? e);
  }
  if (!store) {
    write({ type: 'error', message: 'Store not found' });
    if (!res.writableEnded) res.end();
    return;
  }

  // ── Attach path: a scan for this store is already running. Ride it.
  const running = storeId ? rescanRuns.get(storeId) : undefined;
  if (running) {
    log.info('rescan-stream', `attaching to in-flight scan store=${storeId}`);
    running.listeners.add(write);
    if (running.lastStart) write(running.lastStart);
    if (running.lastProgress) write(running.lastProgress);
    try {
      await running.finished;
    } finally {
      running.listeners.delete(write);
      if (!res.writableEnded) res.end();
    }
    return;
  }

  // ── Owner path: this connection drives the scan and broadcasts every frame.
  let settle!: () => void;
  const run: RescanRun = {
    listeners: new Set<RescanFrameWriter>([write]),
    lastStart: null,
    lastProgress: null,
    finished: new Promise<void>((resolve) => {
      settle = resolve;
    }),
  };
  if (storeId) rescanRuns.set(storeId, run);

  const broadcast = (payload: unknown) => {
    for (const listener of run.listeners) listener(payload);
  };

  try {
    const storeUrl: string = store.shop;
    const accessToken: string = store.access_token;

    // Upfront denominator for the x/n label. Tolerated failure: total 0
    // tells the frontend to stay on its indeterminate label until `done`.
    let baseTotal = 0;
    try {
      const counts = await graphqlRequest(
        storeUrl,
        accessToken,
        `query ScanCounts {
            productsCount { count }
            collectionsCount { count }
            pagesCount { count }
          }`,
      );
      baseTotal =
        Number(counts?.productsCount?.count ?? 0) +
        Number(counts?.collectionsCount?.count ?? 0) +
        Number(counts?.pagesCount?.count ?? 0);
    } catch (e: any) {
      log.warn('rescan-stream', `counts query failed shop=${storeUrl}: ${e?.message ?? e}`);
    }
    run.lastStart = { type: 'start', total: baseTotal };
    broadcast(run.lastStart);
    log.info('rescan-stream', `start shop=${storeUrl} total≈${baseTotal}`);

    // The four scanners run in parallel — fold their per-type cumulative
    // counts into one monotonic current. Articles aren't in the upfront
    // count, so the emitted total grows with them (current never exceeds
    // the denominator).
    const scannedByPhase = { products: 0, collections: 0, pages: 0, articles: 0 };
    let lastEmitted = -1;
    const result = await scanAllAndCache(storeId, storeUrl, accessToken, (phase, scanned) => {
      scannedByPhase[phase] = Math.max(scannedByPhase[phase], scanned);
      const current =
        scannedByPhase.products +
        scannedByPhase.collections +
        scannedByPhase.pages +
        scannedByPhase.articles;
      if (current === lastEmitted) return;
      lastEmitted = current;
      run.lastProgress = {
        type: 'progress',
        current,
        total: Math.max(baseTotal + scannedByPhase.articles, current),
        phase,
      };
      broadcast(run.lastProgress);
    });

    // No 'full' row to bust: detail lives on the same rows as the light scan
    // now, and a light scan never touches the detail columns. A stale
    // body_html is caught per row by the detail_scanned_at freshness rule.

    // Severity tallies for the dashboard's result modal. Duplicate detection
    // is corpus-wide, so classify the freshly-scanned rows in memory rather
    // than reading the rollup — the mirror that computes it is queued and may
    // not have landed yet.
    const allRows: SeoRow[] = [
      ...result.products,
      ...result.collections,
      ...(result.pages ?? []),
      ...(result.articles ?? []),
    ];
    const severity = { critical: 0, needsWork: 0, good: 0 };
    for (const { issues } of classifyRows(allRows)) {
      severity[rowSeverity(issues)]++;
    }

    // Wait for the queued row mirror + scan-state commit BEFORE `done`:
    // the frontend revalidates on this frame, and emitting it mid-mirror
    // made the cache-status probe see a stale/absent state and kick a
    // redundant whole-store background scan (observed live: a second full
    // bulk scan one second after the first). The stream stays warm through
    // the wait — the proxy's heartbeats cover the silence.
    await mirrorSettled(storeId);

    broadcast({
      type: 'done',
      total: allRows.length,
      products: result.products.length,
      collections: result.collections.length,
      pages: (result.pages ?? []).length,
      articles: (result.articles ?? []).length,
      critical: severity.critical,
      needsWork: severity.needsWork,
      good: severity.good,
      warnings: result.warnings ?? [],
      elapsedMs: Date.now() - t0,
    });
    log.info('rescan-stream', `done shop=${storeUrl} rows=${allRows.length} elapsed=${Date.now() - t0}ms`);
  } catch (error: any) {
    log.error('rescan-stream', 'failed:', error);
    broadcast({ type: 'error', message: error?.message ?? 'Rescan failed' });
  } finally {
    // Deregister BEFORE settling so a connection arriving in the same tick
    // starts a fresh run instead of attaching to one that's already over.
    if (storeId) rescanRuns.delete(storeId);
    settle();
    if (!res.writableEnded) res.end();
  }
}
