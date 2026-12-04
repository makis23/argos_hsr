// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/scanners.ts
//
// Raw Admin GraphQL cursor scans producing lightweight `SeoRow`s, plus the
// shop-metadata lookups. No caching here — see cache.ts / scan.ts.

import axios from 'axios';
import { getBaseUrl, getShopMetaFromDb, graphqlRequest, saveShopMetaToDb } from './core';
import { getNextUrl } from './support';
import type { SeoLiveStatus, SeoRow } from '@argos/types';
import { log } from '../../../../../utils/log';

// At most one background shop-meta refresh per shop in flight. A burst of
// re-auths for the same store triggers ONE Shopify call.
const shopMetaRefreshInFlight = new Set<string>();

/** Primary storefront URL (no trailing slash) used to build public URLs. */
export async function getShopDomain(storeUrl: string, accessToken: string): Promise<string> {
  const meta = await getShopMeta(storeUrl, accessToken);
  return meta.domain;
}

/**
 * Live lookup against Shopify's `shop` query:
 *   • `domain` — primary storefront URL (no trailing slash). Falls back
 *     to the `*.myshopify.com` domain if the merchant hasn't set a primary.
 *   • `name`   — merchant-set storefront name (e.g. "MyBinding"). Used
 *     to inject a clean brand into LLM prompts. `null` when the field is
 *     empty.
 * Returns `null` when the call fails or the shop query comes back empty, so
 * callers can tell a real answer from a guess and never cache a guess.
 */
export async function fetchShopMetaFromShopify(
  storeUrl: string,
  accessToken: string,
): Promise<{ domain: string; name: string | null } | null> {
  const query = `
      query ShopMeta {
        shop {
          name
          primaryDomain { url }
          myshopifyDomain
        }
      }
    `;
  try {
    const data = await graphqlRequest(storeUrl, accessToken, query);
    const primary: string | undefined = data?.shop?.primaryDomain?.url;
    const myshopify: string | undefined = data?.shop?.myshopifyDomain;
    const base = primary || (myshopify ? `https://${myshopify}` : '');
    if (!base) return null;
    const rawName: string | undefined = data?.shop?.name;
    const name = rawName && rawName.trim() ? rawName.trim() : null;
    return { domain: base.replace(/\/$/, ''), name };
  } catch (e: any) {
    log.warn('shop-meta', `shopify fetch failed shop=${storeUrl}: ${e?.message ?? e}`);
    return null;
  }
}

/**
 * Shop name + storefront domain, served from `shopify_store`. Shopify is
 * only called when the cached columns are empty (store installed before the
 * cache existed, or a refresh that never landed), and that miss backfills
 * the row so it doesn't repeat. Steady state is one indexed SELECT instead
 * of a Shopify round-trip on every scan / generation run;
 * {@link refreshShopMetaInBackground} keeps the row current on re-auth.
 */
export async function getShopMeta(
  storeUrl: string,
  accessToken: string,
): Promise<{ domain: string; name: string | null }> {
  const cached = await getShopMetaFromDb(storeUrl);
  if (cached) return cached;

  const live = await fetchShopMetaFromShopify(storeUrl, accessToken);
  if (!live) {
    // Deliberately NOT persisted - caching a derived domain would make a
    // transient Shopify failure permanent. The next call retries.
    return { domain: `https://${storeUrl}`.replace(/\/$/, ''), name: null };
  }
  await saveShopMetaToDb(storeUrl, live);
  return live;
}

/**
 * Fire-and-forget refresh of the cached shop meta. Called from the /sync
 * endpoint (the app's `afterAuth` hook) AFTER the response is sent, so a
 * slow Shopify call never delays the merchant's install / re-auth. Failures
 * are logged and dropped: the previous cached values stay in place, and a
 * store that has none falls back to the live lookup in getShopMeta.
 */
export function refreshShopMetaInBackground(shop: string, accessToken: string): void {
  if (!shop || !accessToken || shopMetaRefreshInFlight.has(shop)) return;
  shopMetaRefreshInFlight.add(shop);
  log.info('shop-meta', `background refresh started shop=${shop}`);
  void (async () => {
    try {
      const live = await fetchShopMetaFromShopify(shop, accessToken);
      if (live) await saveShopMetaToDb(shop, live);
    } finally {
      shopMetaRefreshInFlight.delete(shop);
    }
  })();
}

/** Numeric id out of a `gid://shopify/Collection/123` GraphQL id. */
export function numericIdFromGid(gid: string): string {
  return String(gid).split('/').pop() ?? '';
}

/**
 * Online-store publication state for every collection, keyed by numeric id.
 *
 * Collections are the one resource type whose publication state we can't read
 * from GraphQL here: `Collection` exposes it via the `Publishable` interface,
 * which needs the Online Store publication GID, and resolving that requires
 * the `read_publications` scope. This app is installed with only
 * read/write_products + read/write_content, so asking for it would force
 * every existing merchant through a re-auth. The REST collection endpoints
 * expose `published_at` under `read_products`, which we already hold.
 *
 * `published_at === null` ⇒ unpublished from the online store. A failure is
 * non-fatal: the id is simply absent from the map and the row falls back to
 * `liveStatus: 'unknown'` rather than being mislabelled inactive.
 */
export async function fetchCollectionPublishedMap(
  storeUrl: string,
  accessToken: string,
): Promise<Map<string, boolean>> {
  const published = new Map<string, boolean>();
  const baseUrl = getBaseUrl(storeUrl);

  for (const kind of ['custom_collections', 'smart_collections'] as const) {
    let url: string | null = `${baseUrl}/${kind}.json?limit=250&fields=id,published_at`;
    try {
      while (url) {
        const res = await axios.get(url, {
          headers: {
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json',
          },
        });
        for (const c of res.data?.[kind] ?? []) {
          published.set(String(c.id), Boolean(c.published_at));
        }
        url = getNextUrl(res);
      }
    } catch (e: any) {
      log.warn('seo-scan', `${kind} publication lookup failed shop=${storeUrl}: ${e?.message ?? e}`);
    }
  }
  return published;
}

/** Map a collection's numeric id through the publication map. */
export function collectionLiveStatus(
  gid: string,
  published: Map<string, boolean>,
): SeoLiveStatus {
  const id = numericIdFromGid(gid);
  if (!published.has(id)) return 'unknown';
  return published.get(id) ? 'live' : 'inactive';
}

export async function scanProductsGraphql(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  onProgress?: (scanned: number) => void,
): Promise<SeoRow[]> {
  const PAGE_SIZE = 250;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 40 pages = 10k rows, which silently truncated large
  // catalogs; a 140k-product store only saw ~7%.) Very large stores are
  // routed to the Bulk Operations path before reaching these sync scans.
  const rows: SeoRow[] = [];
  let cursor: string | null = null;

  const query = `
      query ProductsSeoPage($cursor: String, $size: Int!) {
        products(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              updatedAt
              status
              seo { title description }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

  while (true) {
    const data = await graphqlRequest(storeUrl, accessToken, query, {
      cursor,
      size: PAGE_SIZE,
    });
    const connection = data.products;
    for (const edge of connection.edges) {
      const n = edge.node;
      rows.push({
        id: n.id,
        type: 'product',
        name: n.title,
        handle: n.handle,
        url: shopDomain ? `${shopDomain}/products/${n.handle}` : '',
        metaTitle: n.seo?.title ?? '',
        metaDescription: n.seo?.description ?? '',
        updatedAt: n.updatedAt,
        liveStatus: n.status === 'ACTIVE' ? 'live' : 'inactive',
      });
    }
    onProgress?.(rows.length);
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }

  return rows;
}

export async function scanCollectionsGraphql(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  onProgress?: (scanned: number) => void,
): Promise<SeoRow[]> {
  const PAGE_SIZE = 250;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 40 pages = 10k rows, which silently truncated large
  // catalogs; a 140k-product store only saw ~7%.) Very large stores are
  // routed to the Bulk Operations path before reaching these sync scans.
  const rows: SeoRow[] = [];
  let cursor: string | null = null;

  // Online-store publication state comes from REST (see the helper) because
  // the GraphQL route would need a scope this app isn't installed with.
  const publishedMap = await fetchCollectionPublishedMap(storeUrl, accessToken);

  const query = `
      query CollectionsSeoPage($cursor: String, $size: Int!) {
        collections(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              updatedAt
              seo { title description }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

  while (true) {
    const data = await graphqlRequest(storeUrl, accessToken, query, {
      cursor,
      size: PAGE_SIZE,
    });
    const connection = data.collections;
    for (const edge of connection.edges) {
      const n = edge.node;
      rows.push({
        id: n.id,
        type: 'collection',
        name: n.title,
        handle: n.handle,
        url: shopDomain ? `${shopDomain}/collections/${n.handle}` : '',
        metaTitle: n.seo?.title ?? '',
        metaDescription: n.seo?.description ?? '',
        updatedAt: n.updatedAt,
        liveStatus: collectionLiveStatus(n.id, publishedMap),
      });
    }
    onProgress?.(rows.length);
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }

  return rows;
}

export async function scanPagesGraphql(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  onProgress?: (scanned: number) => void,
): Promise<SeoRow[]> {
  // Page type has no `seo` field — SEO title/description live in the
  // standard metafields `global.title_tag` and `global.description_tag`.
  const PAGE_SIZE = 250;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 40 pages = 10k rows, which silently truncated large
  // catalogs; a 140k-product store only saw ~7%.) Very large stores are
  // routed to the Bulk Operations path before reaching these sync scans.
  const rows: SeoRow[] = [];
  let cursor: string | null = null;

  const query = `
      query PagesSeoPage($cursor: String, $size: Int!) {
        pages(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              updatedAt
              isPublished
              titleMetafield: metafield(namespace: "global", key: "title_tag") { value }
              descMetafield: metafield(namespace: "global", key: "description_tag") { value }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

  while (true) {
    const data = await graphqlRequest(storeUrl, accessToken, query, {
      cursor,
      size: PAGE_SIZE,
    });
    const connection = data.pages;
    for (const edge of connection.edges) {
      const n = edge.node;
      rows.push({
        id: n.id,
        type: 'page',
        name: n.title,
        handle: n.handle,
        url: shopDomain ? `${shopDomain}/pages/${n.handle}` : '',
        metaTitle: n.titleMetafield?.value ?? '',
        metaDescription: n.descMetafield?.value ?? '',
        updatedAt: n.updatedAt,
        liveStatus: n.isPublished ? 'live' : 'inactive',
      });
    }
    onProgress?.(rows.length);
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }

  return rows;
}

export async function scanArticlesGraphql(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  onProgress?: (scanned: number) => void,
): Promise<SeoRow[]> {
  // Like pages, blog articles have no `seo` field — SEO title/description
  // live in the `global.title_tag` / `global.description_tag` metafields.
  // Public URL is /blogs/<blog handle>/<article handle>.
  const PAGE_SIZE = 250;
  const rows: SeoRow[] = [];
  let cursor: string | null = null;

  const query = `
      query ArticlesSeoPage($cursor: String, $size: Int!) {
        articles(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              updatedAt
              blog { handle }
              isPublished
              titleMetafield: metafield(namespace: "global", key: "title_tag") { value }
              descMetafield: metafield(namespace: "global", key: "description_tag") { value }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

  while (true) {
    const data = await graphqlRequest(storeUrl, accessToken, query, {
      cursor,
      size: PAGE_SIZE,
    });
    const connection = data.articles;
    for (const edge of connection.edges) {
      const n = edge.node;
      const blogHandle = n.blog?.handle ?? '';
      rows.push({
        id: n.id,
        type: 'article',
        name: n.title,
        handle: n.handle,
        url: shopDomain && blogHandle ? `${shopDomain}/blogs/${blogHandle}/${n.handle}` : '',
        blogHandle,
        metaTitle: n.titleMetafield?.value ?? '',
        metaDescription: n.descMetafield?.value ?? '',
        updatedAt: n.updatedAt,
        liveStatus: n.isPublished ? 'live' : 'inactive',
      });
    }
    onProgress?.(rows.length);
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }

  return rows;
}
