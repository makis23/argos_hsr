// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/seo-update.ts
//
// Writing metafields back to Shopify: the single-resource mutation and the
// `seoUpdate` / `seoUpdateBulk` entry points, each patching the scan cache
// in place after a successful write.

import { graphqlRequest, resolveStore } from './core';
import { applyMetaUpdatesToCache } from './cache';
import type { SeoResourceType, ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

// ---------------------------------------------------------------------------
// SEO update (GraphQL, lowercase types, GID-based) — the contract the
// statbid-meta-seo frontend consumes for its "Save" eye-icon modal and
// ad-hoc bulk Publish button. Every Shopify write lives here so the app
// never touches Shopify directly.
// ---------------------------------------------------------------------------
export async function pushSeoForOne(
  storeUrl: string,
  accessToken: string,
  item: {
    id: string;
    type: SeoResourceType;
    title: string | null;
    description: string | null;
  },
): Promise<void> {
  if (item.type === 'product') {
    const data = await graphqlRequest(
      storeUrl,
      accessToken,
      `mutation UpdateProductSeo($product: ProductUpdateInput!) {
          productUpdate(product: $product) {
            product { id }
            userErrors { field message }
          }
        }`,
      {
        product: {
          id: item.id,
          seo: { title: item.title, description: item.description },
        },
      },
    );
    const errs = data?.productUpdate?.userErrors ?? [];
    if (errs.length) {
      throw new Error(errs.map((e: any) => e.message).join('; '));
    }
    return;
  }

  if (item.type === 'collection') {
    const data = await graphqlRequest(
      storeUrl,
      accessToken,
      `mutation UpdateCollectionSeo($input: CollectionInput!) {
          collectionUpdate(input: $input) {
            collection { id }
            userErrors { field message }
          }
        }`,
      {
        input: {
          id: item.id,
          seo: { title: item.title, description: item.description },
        },
      },
    );
    const errs = data?.collectionUpdate?.userErrors ?? [];
    if (errs.length) {
      throw new Error(errs.map((e: any) => e.message).join('; '));
    }
    return;
  }

  if (item.type === 'article') {
    // Articles — like pages, SEO lives on the global.title_tag /
    // global.description_tag metafields, written via articleUpdate.
    const metafields: Array<{
      namespace: string;
      key: string;
      value: string;
      type: string;
    }> = [];
    if (item.title !== undefined) {
      metafields.push({
        namespace: 'global',
        key: 'title_tag',
        value: item.title ?? '',
        type: 'single_line_text_field',
      });
    }
    if (item.description !== undefined) {
      metafields.push({
        namespace: 'global',
        key: 'description_tag',
        value: item.description ?? '',
        type: 'single_line_text_field',
      });
    }
    if (metafields.length === 0) return;

    const data = await graphqlRequest(
      storeUrl,
      accessToken,
      `mutation UpdateArticleSeo($id: ID!, $article: ArticleUpdateInput!) {
          articleUpdate(id: $id, article: $article) {
            article { id }
            userErrors { field message }
          }
        }`,
      { id: item.id, article: { metafields } },
    );
    const errs = data?.articleUpdate?.userErrors ?? [];
    if (errs.length) {
      throw new Error(errs.map((e: any) => e.message).join('; '));
    }
    return;
  }

  // Pages — SEO lives on `global.title_tag` / `global.description_tag`
  // metafields. Only write fields the caller actually set; Shopify expects
  // an empty string "" to clear a metafield, never `null`.
  const metafields: Array<{
    namespace: string;
    key: string;
    value: string;
    type: string;
  }> = [];
  if (item.title !== undefined) {
    metafields.push({
      namespace: 'global',
      key: 'title_tag',
      value: item.title ?? '',
      type: 'single_line_text_field',
    });
  }
  if (item.description !== undefined) {
    metafields.push({
      namespace: 'global',
      key: 'description_tag',
      value: item.description ?? '',
      type: 'single_line_text_field',
    });
  }
  if (metafields.length === 0) return;

  const data = await graphqlRequest(
    storeUrl,
    accessToken,
    `mutation UpdatePageSeo($id: ID!, $page: PageUpdateInput!) {
        pageUpdate(id: $id, page: $page) {
          page { id }
          userErrors { field message }
        }
      }`,
    { id: item.id, page: { metafields } },
  );
  const errs = data?.pageUpdate?.userErrors ?? [];
  if (errs.length) {
    throw new Error(errs.map((e: any) => e.message).join('; '));
  }
}

/** Single-item SEO update. Resolves store from `shop` or `storeId`. */
export async function seoUpdate(params: {
  storeId?: number;
  shop?: string;
  id: string;
  type: SeoResourceType;
  title: string | null;
  description: string | null;
}): Promise<ShopifyApiResponse> {
  try {
    if (!params.id || !params.type) {
      return {
        success: false,
        error: { message: 'id and type are required', status: 400 },
      };
    }
    const store = await resolveStore(params.storeId, params.shop);
    if (!store) {
      return {
        success: false,
        error: { message: 'Store not found', status: 404 },
      };
    }
    await pushSeoForOne(store.shop, store.access_token, {
      id: params.id,
      type: params.type,
      title: params.title,
      description: params.description,
    });
    // Update the row in place so the dashboard reflects the inline edit
    // without a re-scan. pushSeoForOne writes both fields, so the live state
    // is exactly {title, description} (null clears → ''). Fire-and-forget:
    // it also re-scopes duplicate detection and refreshes the rollup, none of
    // which the caller needs to wait on.
    applyMetaUpdatesToCache(
      store.id,
      new Map([
        [
          params.id,
          {
            metaTitle: params.title ?? '',
            metaDescription: params.description ?? '',
            type: params.type,
          },
        ],
      ]),
    ).catch((e: any) =>
      log.warn('seo-update', 'post-response cache patch failed:', e?.message ?? e),
    );
    return { success: true, data: {} };
  } catch (error: any) {
    log.error('test-api-calls', 'Error in seoUpdate:', error);
    return {
      success: false,
      error: { message: error.message, status: error.status || 500 },
    };
  }
}

/**
 * Batch SEO update. Runs items sequentially so partial failures don't
 * cancel the rest, and returns per-item success/error so the UI can show
 * a partial-success summary.
 */
export async function seoUpdateBulk(params: {
  storeId?: number;
  shop?: string;
  items: Array<{
    id: string;
    type: SeoResourceType;
    title: string | null;
    description: string | null;
  }>;
}): Promise<ShopifyApiResponse> {
  try {
    if (!Array.isArray(params.items) || params.items.length === 0) {
      return { success: true, data: [] };
    }
    const store = await resolveStore(params.storeId, params.shop);
    if (!store) {
      return {
        success: false,
        error: { message: 'Store not found', status: 404 },
      };
    }

    const results: Array<{
      id: string;
      type: SeoResourceType;
      success: boolean;
      error?: string;
    }> = [];
    const cacheUpdates = new Map<
      string,
      { metaTitle: string; metaDescription: string; type: SeoResourceType }
    >();
    for (const item of params.items) {
      if (!item?.id || !item?.type) {
        results.push({
          id: item?.id ?? '',
          type: item?.type ?? 'product',
          success: false,
          error: 'id and type are required',
        });
        continue;
      }
      try {
        await pushSeoForOne(store.shop, store.access_token, item);
        results.push({ id: item.id, type: item.type, success: true });
        cacheUpdates.set(item.id, {
          metaTitle: item.title ?? '',
          metaDescription: item.description ?? '',
          type: item.type,
        });
      } catch (err: any) {
        results.push({
          id: item.id,
          type: item.type,
          success: false,
          error: err?.message ?? String(err),
        });
      }
    }
    // Patch the cache once for every item that published, instead of wiping.
    // Fire-and-forget — see seoUpdate: the response must not wait ~14s for
    // the big-store blob rewrite.
    applyMetaUpdatesToCache(store.id, cacheUpdates).catch((e: any) =>
      log.warn('seo-update-bulk', 'post-response cache patch failed:', e?.message ?? e),
    );
    return { success: true, data: results };
  } catch (error: any) {
    log.error('test-api-calls', 'Error in seoUpdateBulk:', error);
    return {
      success: false,
      error: { message: error.message, status: error.status || 500 },
    };
  }
}
