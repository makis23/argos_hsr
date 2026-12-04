// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/bulk-scan.ts
//
// Shopify Bulk Operations path for large catalogs — one async job + JSONL
// download instead of cursor pagination. Shopify allows one bulk query per
// app+shop, so runs are serialized per store via `withBulkLock`.

import axios from 'axios';
import { graphqlRequest } from './core';
import { scanProductsGraphql } from './scanners';
import { scanCollectionMembers, scanProductsFull } from './scanners-full';
import type { SeoRowFull } from '@argos/types';
import env from '../../../../../config/env';
import { log } from '../../../../../utils/log';
// Shopify allows ONE bulk query operation per app+shop at a time. Serialize
// our bulk scans per store (keyed by storeUrl) so an 'all' warm and a 'full'
// warm can't collide at the bulkOperationRunQuery layer — the second waits.
const bulkScanChains = new Map<string, Promise<void>>();

// Catalogs above this product count are scanned via Shopify Bulk Operations
// (one async job + JSONL download) instead of cursor pagination. Paged scans
// at 250/page are faster for small stores; bulk wins once the page count (and
// throttle risk) grows. Override with BULK_SCAN_PRODUCT_THRESHOLD.
const BULK_SCAN_PRODUCT_THRESHOLD =
  Number(env.BULK_SCAN_PRODUCT_THRESHOLD) > 0
    ? Number(env.BULK_SCAN_PRODUCT_THRESHOLD)
    : 5000;
const BULK_SCAN_POLL_MS = 3000;
const BULK_SCAN_TIMEOUT_MS = 10 * 60 * 1000;

/** One cheap aggregate call deciding paged vs bulk. Any failure → paged. */
export async function shouldUseBulkScan(storeUrl: string, accessToken: string): Promise<boolean> {
  try {
    const data = await graphqlRequest(
      storeUrl,
      accessToken,
      `query ProductsCount { productsCount { count } }`,
    );
    const count = Number(data?.productsCount?.count ?? 0);
    const useBulk = count > BULK_SCAN_PRODUCT_THRESHOLD;
    if (useBulk) {
      log.info('bulk-scan', `shop=${storeUrl} productsCount=${count} > ${BULK_SCAN_PRODUCT_THRESHOLD} — using Bulk Operations`);
    }
    return useBulk;
  } catch (e: any) {
    log.warn('bulk-scan', `productsCount failed shop=${storeUrl} — using paged scan: ${e?.message ?? e}`);
    return false;
  }
}

/**
 * Serialize bulk scans per store. Shopify allows one bulk query operation
 * per app+shop at a time — a second submit while one runs is rejected. The
 * chain makes a concurrent 'all' + 'full' warm queue instead of collide.
 */
export function withBulkLock<T>(storeUrl: string, fn: () => Promise<T>): Promise<T> {
  const prev = bulkScanChains.get(storeUrl) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  // The stored tail must never reject, or the chain poisons permanently.
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  bulkScanChains.set(storeUrl, tail);
  void tail.then(() => {
    if (bulkScanChains.get(storeUrl) === tail) bulkScanChains.delete(storeUrl);
  });
  return run;
}

/**
 * Submit a bulk query, poll until terminal, return the JSONL download URL
 * (null when the operation produced zero objects). Throws on FAILED /
 * CANCELED / EXPIRED / timeout — callers fall back to the paged scan.
 */
export async function runBulkQueryOperation(
  storeUrl: string,
  accessToken: string,
  innerQuery: string,
  onCount?: (objects: number) => void,
): Promise<string | null> {
  const submit = await graphqlRequest(
    storeUrl,
    accessToken,
    `mutation RunBulkScan($q: String!) {
        bulkOperationRunQuery(query: $q) {
          bulkOperation { id status }
          userErrors { field message }
        }
      }`,
    { q: innerQuery },
  );
  const userErrors = submit?.bulkOperationRunQuery?.userErrors ?? [];
  if (userErrors.length > 0) {
    throw new Error(
      `bulkOperationRunQuery rejected: ${userErrors.map((e: any) => e.message).join('; ')}`,
    );
  }
  const opId: string | undefined = submit?.bulkOperationRunQuery?.bulkOperation?.id;
  if (!opId) throw new Error('bulkOperationRunQuery returned no operation id');

  const deadline = Date.now() + BULK_SCAN_TIMEOUT_MS;
  let lastLoggedCount = '';
  while (true) {
    await new Promise((r) => setTimeout(r, BULK_SCAN_POLL_MS));
    const data = await graphqlRequest(
      storeUrl,
      accessToken,
      `query BulkOpStatus($id: ID!) {
          node(id: $id) {
            ... on BulkOperation { id status errorCode objectCount url }
          }
        }`,
      { id: opId },
    );
    const op = data?.node;
    const status: string = op?.status ?? 'UNKNOWN';

    // Surface objectCount on EVERY poll — including the COMPLETED one —
    // BEFORE the terminal returns below. `objectCount` is Shopify's running
    // count of processed root objects (verified against the BulkOperation
    // docs: "can be used to track operation progress"), so this drives the
    // rescan modal's live x/n during the products phase. Emitting before
    // the `COMPLETED` return is what makes the final count land one poll
    // earlier instead of only after the JSONL download+parse.
    const count = String(op?.objectCount ?? '');
    if (count && count !== lastLoggedCount) {
      lastLoggedCount = count;
      onCount?.(Number(count) || 0);
      log.info('bulk-scan', `shop=${storeUrl} op=${opId} ${status} objects=${count}`);
    }

    if (status === 'COMPLETED') return op?.url ?? null;
    if (status === 'FAILED' || status === 'CANCELED' || status === 'EXPIRED') {
      throw new Error(`bulk operation ${status}${op?.errorCode ? ` (${op.errorCode})` : ''}`);
    }
    if (Date.now() > deadline) {
      throw new Error(
        `bulk operation timed out after ${BULK_SCAN_TIMEOUT_MS}ms (status=${status})`,
      );
    }
  }
}

/** Run the products scan as a bulk operation and parse the JSONL result
 *  into the same row shape the paged scanners produce. */
export async function scanProductsBulk(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  mode: 'all' | 'full',
  onProgress?: (scanned: number) => void,
): Promise<SeoRowFull[]> {
  return withBulkLock(storeUrl, async () => {
    const t0 = Date.now();
    // `status` is a plain unargumented enum field — safe in a bulk query,
    // which cannot take GraphQL variables. Both variants select it so large
    // catalogs get liveStatus just like the paged scanners produce.
    const fields =
      mode === 'full'
        ? '__typename id title handle vendor productType descriptionHtml updatedAt status seo { title description }'
        : '__typename id title handle updatedAt status seo { title description }';
    const inner = `{ products { edges { node { ${fields} } } } }`;
    log.info('bulk-scan', `submitting products bulk query shop=${storeUrl} mode=${mode}`);
    // The poll loop's objectCount IS the scanned-products count here — the
    // query has no nested connections, so every JSONL object is one product.
    const url = await runBulkQueryOperation(storeUrl, accessToken, inner, onProgress);
    if (!url) {
      log.info('bulk-scan', `shop=${storeUrl} completed with zero objects`);
      return [];
    }

    // JSONL: one JSON object per line. Our query has no nested connections,
    // so every line is a root product node — no __parentId reassembly needed.
    // transformResponse identity stops axios from trying to JSON.parse the
    // body (JSONL is not valid JSON).
    const resp = await axios.get(url, {
      responseType: 'text',
      transformResponse: [(d: any) => d],
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    const text: string = resp.data ?? '';

    const rows: SeoRowFull[] = [];
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let n: any;
      try {
        n = JSON.parse(trimmed);
      } catch {
        continue; // tolerate a malformed line rather than failing the scan
      }
      if (n?.__typename && n.__typename !== 'Product') continue;
      if (!n?.id) continue;
      const row: SeoRowFull = {
        id: n.id,
        type: 'product',
        name: n.title ?? '',
        handle: n.handle ?? '',
        url: shopDomain && n.handle ? `${shopDomain}/products/${n.handle}` : '',
        metaTitle: n.seo?.title ?? '',
        metaDescription: n.seo?.description ?? '',
        updatedAt: n.updatedAt ?? '',
        // JSONL carries the raw enum name (`ACTIVE` / `DRAFT` / `ARCHIVED`),
        // same as the GraphQL node. Compare case-insensitively so a casing
        // change in the dump can't silently mark a whole catalog inactive;
        // anything that isn't ACTIVE — including a missing field — is
        // inactive, matching scanners.ts.
        liveStatus: String(n.status ?? '').toUpperCase() === 'ACTIVE' ? 'live' : 'inactive',
      };
      if (mode === 'full') {
        row.vendor = n.vendor ?? '';
        row.productType = n.productType ?? '';
        row.bodyHtml = n.descriptionHtml ?? '';
      }
      rows.push(row);
      // Keep the rescan modal moving through the download+parse tail —
      // Shopify's poll-time objectCount stops once the job COMPLETES, but
      // parsing a multi-MB JSONL for a big catalog still takes a few
      // seconds. Emit a real count every 500 rows so the bar climbs to the
      // final number instead of freezing after the last poll.
      if (rows.length % 500 === 0) onProgress?.(rows.length);
    }
    onProgress?.(rows.length);
    log.info('bulk-scan', `products bulk done shop=${storeUrl} mode=${mode} rows=${rows.length} elapsed=${Date.now() - t0}ms`);
    return rows;
  });
}

// -------------------------------------------------------------------------
// Bulk Operations scan path — for large catalogs, products are fetched via
// ONE asynchronous bulk job (Shopify walks the dataset server-side: no
// cursor pagination, no rate-limit cost) and the JSONL result is downloaded.
// Collections / pages / articles stay on the paged scans: they're small even
// on huge stores, and keeping them separate preserves the per-type
// ACCESS_DENIED tolerance (a single bulk query containing a denied
// connection would fail as a whole).
// -------------------------------------------------------------------------

/**
 * Products via Bulk Operations when the catalog exceeds the threshold;
 * cursor-paged otherwise. Any bulk failure falls back to the paged scan, so
 * callers see at most a slower scan — never a missing one.
 */
export async function scanProductsWithStrategy(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  mode: 'all' | 'full',
  onProgress?: (scanned: number) => void,
): Promise<SeoRowFull[]> {
  if (await shouldUseBulkScan(storeUrl, accessToken)) {
    try {
      return await scanProductsBulk(storeUrl, accessToken, shopDomain, mode, onProgress);
    } catch (e: any) {
      log.warn('bulk-scan', `bulk products scan failed shop=${storeUrl} — falling back to paged: ${e?.message ?? e}`);
    }
  }
  return mode === 'full'
    ? scanProductsFull(storeUrl, accessToken, shopDomain, onProgress)
    : scanProductsGraphql(storeUrl, accessToken, shopDomain, onProgress);
}

// -------------------------------------------------------------------------
// Collection -> product membership via Bulk Operations.
//
// A store with thousands of collections can't be walked with per-collection
// cursors (that's thousands of round trips). One bulk job returns the whole
// nested set: Shopify allows up to five connections at a maximum nesting
// depth of two, and collections { products } is exactly two.
//
// JSONL from a NESTED query interleaves parents and children: each product
// line carries `__parentId` pointing at the collection line above it, so the
// set has to be reassembled by that field rather than read positionally.
// -------------------------------------------------------------------------

/**
 * Every collection's full product membership, from one bulk operation.
 * Returns collection GID -> ordered product GIDs (Shopify emits children in
 * the parent's own order, so no re-sorting is needed).
 *
 * Serialized behind any other bulk run for this shop via `withBulkLock` —
 * Shopify permits one bulk query per app+shop at a time.
 */
export async function scanCollectionMembersBulk(
  storeUrl: string,
  accessToken: string,
): Promise<Map<string, string[]>> {
  return withBulkLock(storeUrl, async () => {
    const t0 = Date.now();
    const inner = `{ collections { edges { node { __typename id products { edges { node { __typename id } } } } } } }`;
    log.info('bulk-scan', `submitting collection-membership bulk query shop=${storeUrl}`);
    const url = await runBulkQueryOperation(storeUrl, accessToken, inner);
    const membership = new Map<string, string[]>();
    if (!url) {
      log.info('bulk-scan', `membership shop=${storeUrl} completed with zero objects`);
      return membership;
    }

    const resp = await axios.get(url, {
      responseType: 'text',
      transformResponse: [(d: any) => d],
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    const text: string = resp.data ?? '';

    let memberCount = 0;
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let node: any;
      try {
        node = JSON.parse(trimmed);
      } catch {
        continue; // tolerate a malformed line rather than failing the refresh
      }
      if (!node?.id) continue;
      if (node.__parentId) {
        // A product line — attach it to its collection.
        const members = membership.get(node.__parentId);
        if (members) {
          members.push(node.id);
        } else {
          membership.set(node.__parentId, [node.id]);
        }
        memberCount++;
      } else if (node.__typename === 'Collection') {
        // A collection line. Seed an empty list so a collection with NO
        // members still gets written (and thus clears any stale rows).
        if (!membership.has(node.id)) membership.set(node.id, []);
      }
    }
    log.info('bulk-scan', `membership bulk done shop=${storeUrl} collections=${membership.size} members=${memberCount} elapsed=${Date.now() - t0}ms`);
    return membership;
  });
}

/**
 * Membership via Bulk Operations on large catalogs, cursor-paged otherwise.
 * A bulk failure falls back to the paged walk, so the worst case is a slower
 * refresh rather than a missing one — same contract as the product scan.
 */
export async function scanCollectionMembersWithStrategy(
  storeUrl: string,
  accessToken: string,
): Promise<Map<string, string[]>> {
  if (await shouldUseBulkScan(storeUrl, accessToken)) {
    try {
      return await scanCollectionMembersBulk(storeUrl, accessToken);
    } catch (e: any) {
      log.warn('bulk-scan', `membership bulk failed shop=${storeUrl} — falling back to paged: ${e?.message ?? e}`);
    }
  }
  return scanCollectionMembers(storeUrl, accessToken);
}
