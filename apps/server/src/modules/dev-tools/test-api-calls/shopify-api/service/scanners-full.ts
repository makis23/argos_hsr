// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/scanners-full.ts
//
// "Full detail" scans (`SeoRowFull`: + bodyHtml / vendor / productType) used
// by draft generation, plus the id-targeted `nodes(ids: [...])` lookup that
// lets bulk-generate skip a full scan on a cold cache.

import { withShopifyRetry } from './support';
import { graphqlRequest } from './core';
import { fetchCollectionPublishedMap, collectionLiveStatus } from './scanners';
import type { SeoRowFull } from '@argos/types';
import { log } from '../../../../../utils/log';

// -------------------------------------------------------------------------
// Full-detail scan helpers — pull body/vendor/type alongside SEO. Used by
// bulkGenerateDrafts so the LLM has enough context to write titles and
// descriptions without a second round-trip per item.
// -------------------------------------------------------------------------
export async function scanProductsFull(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  onProgress?: (scanned: number) => void,
): Promise<SeoRowFull[]> {
  const PAGE_SIZE = 100;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 100 pages = 10k rows.) Large catalogs use the Bulk
  // Operations path instead of these sync scans.
  const rows: SeoRowFull[] = [];
  let cursor: string | null = null;

  const query = `
      query ProductsFullSeoPage($cursor: String, $size: Int!) {
        products(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              vendor
              productType
              descriptionHtml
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
        vendor: n.vendor ?? '',
        productType: n.productType ?? '',
        bodyHtml: n.descriptionHtml ?? '',
        liveStatus: n.status === 'ACTIVE' ? 'live' : 'inactive',
      });
    }
    onProgress?.(rows.length);
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return rows;
}

export async function scanCollectionsFull(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
): Promise<SeoRowFull[]> {
  const PAGE_SIZE = 100;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 100 pages = 10k rows.) Large catalogs use the Bulk
  // Operations path instead of these sync scans.
  const rows: SeoRowFull[] = [];
  let cursor: string | null = null;

  // Online-store publication state comes from REST (see the helper) because
  // the GraphQL route would need a scope this app isn't installed with.
  const publishedMap = await fetchCollectionPublishedMap(storeUrl, accessToken);

  const query = `
      query CollectionsFullSeoPage($cursor: String, $size: Int!) {
        collections(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              descriptionHtml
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
        bodyHtml: n.descriptionHtml ?? '',
        liveStatus: collectionLiveStatus(n.id, publishedMap),
      });
    }
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return rows;
}

export async function scanPagesFull(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
): Promise<SeoRowFull[]> {
  const PAGE_SIZE = 100;
  // No page cap — paginate until Shopify reports no more pages. (Was
  // capped at 100 pages = 10k rows.) Large catalogs use the Bulk
  // Operations path instead of these sync scans.
  const rows: SeoRowFull[] = [];
  let cursor: string | null = null;

  const query = `
      query PagesFullSeoPage($cursor: String, $size: Int!) {
        pages(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              body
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
        bodyHtml: n.body ?? '',
        liveStatus: n.isPublished ? 'live' : 'inactive',
      });
    }
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return rows;
}

export async function scanArticlesFull(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
): Promise<SeoRowFull[]> {
  // Full-detail variant of scanArticlesGraphql — adds `body` so the LLM has
  // the article content when drafting meta. SEO title/description live in the
  // global.title_tag / global.description_tag metafields (no `seo` field).
  const PAGE_SIZE = 100;
  const rows: SeoRowFull[] = [];
  let cursor: string | null = null;

  const query = `
      query ArticlesFullSeoPage($cursor: String, $size: Int!) {
        articles(first: $size, after: $cursor) {
          edges {
            cursor
            node {
              id
              title
              handle
              body
              updatedAt
              isPublished
              blog { handle }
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
        bodyHtml: n.body ?? '',
        liveStatus: n.isPublished ? 'live' : 'inactive',
      });
    }
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return rows;
}

// -------------------------------------------------------------------------
// Direct lookup by GID — skips the paginated full-scan when the caller
// already knows exactly which rows it wants drafts for. Groups IDs by
// resource type (parsed from the GID prefix), then runs one nodes(ids:[…])
// query per type in parallel. Each query is chunked at NODES_PER_CALL to
// stay well under Shopify's 1,000-point per-query ceiling.
//
// Used by /bulk-generate-drafts/stream when params.resourceIds is non-empty.
// -------------------------------------------------------------------------
export async function fetchRowsByIds(
  storeUrl: string,
  accessToken: string,
  shopDomain: string,
  ids: string[],
): Promise<SeoRowFull[]> {
  if (!ids.length) return [];

  const productIds: string[] = [];
  const collectionIds: string[] = [];
  const pageIds: string[] = [];
  const articleIds: string[] = [];
  for (const id of ids) {
    if (/\/Product\//.test(id)) productIds.push(id);
    else if (/\/Collection\//.test(id)) collectionIds.push(id);
    else if (/\/Article\//.test(id)) articleIds.push(id);
    else if (/\/(OnlineStorePage|Page)\//.test(id)) pageIds.push(id);
    else log.warn('fetchRowsByIds', `unrecognised GID, skipping: ${id}`);
  }

  const NODES_PER_CALL = 50;
  const chunk = <T>(arr: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  const productQuery = `
      query ProductsByIds($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product {
            id
            title
            handle
            vendor
            productType
            descriptionHtml
            updatedAt
            status
            seo { title description }
          }
        }
      }
    `;
  const collectionQuery = `
      query CollectionsByIds($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Collection {
            id
            title
            handle
            descriptionHtml
            updatedAt
            seo { title description }
          }
        }
      }
    `;
  const pageQuery = `
      query PagesByIds($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Page {
            id
            title
            handle
            body
            updatedAt
            isPublished
            titleMetafield: metafield(namespace: "global", key: "title_tag") { value }
            descMetafield: metafield(namespace: "global", key: "description_tag") { value }
          }
        }
      }
    `;
  const articleQuery = `
      query ArticlesByIds($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Article {
            id
            title
            handle
            body
            updatedAt
            isPublished
            blog { handle }
            titleMetafield: metafield(namespace: "global", key: "title_tag") { value }
            descMetafield: metafield(namespace: "global", key: "description_tag") { value }
          }
        }
      }
    `;

  // Collections need the REST publication pass (see the helper); skip it
  // entirely when the caller didn't ask for any collection.
  const publishedMap = collectionIds.length
    ? await fetchCollectionPublishedMap(storeUrl, accessToken)
    : new Map<string, boolean>();

  const calls: Promise<SeoRowFull[]>[] = [];

  for (const ch of chunk(productIds, NODES_PER_CALL)) {
    calls.push(
      withShopifyRetry(() => graphqlRequest(storeUrl, accessToken, productQuery, { ids: ch })).then(
        (data: any): SeoRowFull[] =>
          (data.nodes || [])
            .filter((n: any) => n && n.id)
            .map(
              (n: any): SeoRowFull => ({
                id: n.id,
                type: 'product',
                name: n.title,
                handle: n.handle,
                url: shopDomain ? `${shopDomain}/products/${n.handle}` : '',
                metaTitle: n.seo?.title ?? '',
                metaDescription: n.seo?.description ?? '',
                updatedAt: n.updatedAt,
                vendor: n.vendor ?? '',
                productType: n.productType ?? '',
                bodyHtml: n.descriptionHtml ?? '',
                liveStatus: n.status === 'ACTIVE' ? 'live' : 'inactive',
              }),
            ),
      ),
    );
  }
  for (const ch of chunk(collectionIds, NODES_PER_CALL)) {
    calls.push(
      withShopifyRetry(() =>
        graphqlRequest(storeUrl, accessToken, collectionQuery, { ids: ch }),
      ).then((data: any): SeoRowFull[] =>
        (data.nodes || [])
          .filter((n: any) => n && n.id)
          .map(
            (n: any): SeoRowFull => ({
              id: n.id,
              type: 'collection',
              name: n.title,
              handle: n.handle,
              url: shopDomain ? `${shopDomain}/collections/${n.handle}` : '',
              metaTitle: n.seo?.title ?? '',
              metaDescription: n.seo?.description ?? '',
              updatedAt: n.updatedAt,
              bodyHtml: n.descriptionHtml ?? '',
              liveStatus: collectionLiveStatus(n.id, publishedMap),
            }),
          ),
      ),
    );
  }
  for (const ch of chunk(pageIds, NODES_PER_CALL)) {
    calls.push(
      withShopifyRetry(() => graphqlRequest(storeUrl, accessToken, pageQuery, { ids: ch })).then(
        (data: any): SeoRowFull[] =>
          (data.nodes || [])
            .filter((n: any) => n && n.id)
            .map(
              (n: any): SeoRowFull => ({
                id: n.id,
                type: 'page',
                name: n.title,
                handle: n.handle,
                url: shopDomain ? `${shopDomain}/pages/${n.handle}` : '',
                metaTitle: n.titleMetafield?.value ?? '',
                metaDescription: n.descMetafield?.value ?? '',
                updatedAt: n.updatedAt,
                bodyHtml: n.body ?? '',
                liveStatus: n.isPublished ? 'live' : 'inactive',
              }),
            ),
      ),
    );
  }
  for (const ch of chunk(articleIds, NODES_PER_CALL)) {
    calls.push(
      withShopifyRetry(() => graphqlRequest(storeUrl, accessToken, articleQuery, { ids: ch })).then(
        (data: any): SeoRowFull[] =>
          (data.nodes || [])
            .filter((n: any) => n && n.id)
            .map(
              (n: any): SeoRowFull => ({
                id: n.id,
                type: 'article',
                name: n.title,
                handle: n.handle,
                url:
                  shopDomain && n.blog?.handle
                    ? `${shopDomain}/blogs/${n.blog.handle}/${n.handle}`
                    : '',
                blogHandle: n.blog?.handle ?? '',
                metaTitle: n.titleMetafield?.value ?? '',
                metaDescription: n.descMetafield?.value ?? '',
                updatedAt: n.updatedAt,
                bodyHtml: n.body ?? '',
                liveStatus: n.isPublished ? 'live' : 'inactive',
              }),
            ),
      ),
    );
  }

  const tStart = Date.now();
  const chunks = await Promise.all(calls);
  const rows = chunks.flat();
  log.info('fetch-by-ids', `shop=${storeUrl} requested=${ids.length} fetched=${rows.length} (p=${productIds.length} c=${collectionIds.length} pg=${pageIds.length} a=${articleIds.length}) calls=${calls.length} elapsed=${Date.now() - tStart}ms`);
  return rows;
}

// ---------------------------------------------------------------------------
// Collection -> product membership (paged path).
//
// Feeds the ~10-product sample the Collection generation prompt is grounded
// in. Membership is stored IN FULL, so a collection with more members than one
// page gets an inner-cursor loop of its own.
//
// Only the DETAIL scan writes membership — a light scan must never touch it.
// Large catalogs use the Bulk Operations path in bulk-scan.ts instead; this
// one is for stores under the threshold, where collection counts are small.
// ---------------------------------------------------------------------------

/** Collections per outer page. Lower than the plain collection scan's 100:
 *  a nested connection multiplies the query's calculated cost against
 *  Shopify's 1000-point bucket. */
const MEMBERS_COLLECTION_PAGE = 25;
/** Members per inner page — the max Shopify allows on a connection. */
const MEMBERS_PRODUCT_PAGE = 250;

/**
 * Every collection's full product membership, in the collection's own
 * curation order (Shopify returns `products` in the collection's sortOrder).
 *
 * Returns collection GID -> ordered product GIDs. Errors are fatal to the
 * caller's membership refresh only — never to the scan that triggered it.
 */
export async function scanCollectionMembers(
  storeUrl: string,
  accessToken: string,
): Promise<Map<string, string[]>> {
  const membership = new Map<string, string[]>();
  let cursor: string | null = null;

  const pageQuery = `
      query CollectionMembersPage($cursor: String, $size: Int!, $members: Int!) {
        collections(first: $size, after: $cursor) {
          edges {
            node {
              id
              products(first: $members) {
                edges { node { id } }
                pageInfo { hasNextPage endCursor }
              }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;

  // Drains one collection's remaining members after the first nested page.
  const drainRest = async (collectionGid: string, after: string): Promise<string[]> => {
    const rest: string[] = [];
    let innerCursor: string | null = after;
    while (innerCursor) {
      const data = await graphqlRequest(
        storeUrl,
        accessToken,
        `query CollectionMembersRest($id: ID!, $cursor: String, $size: Int!) {
            collection(id: $id) {
              products(first: $size, after: $cursor) {
                edges { node { id } }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
        { id: collectionGid, cursor: innerCursor, size: MEMBERS_PRODUCT_PAGE },
      );
      const conn = data?.collection?.products;
      for (const edge of conn?.edges ?? []) {
        if (edge?.node?.id) rest.push(edge.node.id);
      }
      innerCursor = conn?.pageInfo?.hasNextPage ? conn.pageInfo.endCursor : null;
    }
    return rest;
  };

  while (true) {
    const data = await graphqlRequest(storeUrl, accessToken, pageQuery, {
      cursor,
      size: MEMBERS_COLLECTION_PAGE,
      members: MEMBERS_PRODUCT_PAGE,
    });
    const connection = data?.collections;
    for (const edge of connection?.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) continue;
      const memberIds: string[] = [];
      for (const productEdge of node.products?.edges ?? []) {
        if (productEdge?.node?.id) memberIds.push(productEdge.node.id);
      }
      if (node.products?.pageInfo?.hasNextPage) {
        memberIds.push(...(await drainRest(node.id, node.products.pageInfo.endCursor)));
      }
      membership.set(node.id, memberIds);
    }
    if (!connection?.pageInfo?.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }

  const totalMembers = [...membership.values()].reduce((sum, ids) => sum + ids.length, 0);
  log.info('seo-scan', `collection membership (paged) shop=${storeUrl} collections=${membership.size} members=${totalMembers}`);
  return membership;
}
