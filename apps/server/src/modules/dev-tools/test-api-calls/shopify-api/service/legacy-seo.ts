// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/legacy-seo.ts
//
// Older REST-flavoured SEO endpoints kept for the internal dev-tools UI.
// New work should go through seo-update.ts / bulk-generate.ts instead.

import axios, { AxiosResponse } from 'axios';
import type { Response } from 'express';
import { brandFromShopDomain, getNextUrl, stripHtml } from './support';
import { getBaseUrl, getStoreById } from './core';
import { getShopMeta } from './scanners';
import { generateSEO, getCollectionSEO } from './generate';
import type { ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

export async function updateShopifySEO(
  storeId: number,
  type: string,
  itemId: number,
  seoData: any,
): Promise<ShopifyApiResponse> {
  try {
    const store = await getStoreById(storeId);
    if (!store) throw new Error('Store not found');

    const baseUrl = getBaseUrl(store.shop);
    let endpoint = '';
    let payload = {};

    if (type === 'Product') {
      endpoint = `/products/${itemId}.json`;
      payload = {
        product: {
          id: itemId,
          title: seoData.title,
          body_html: seoData.description, // User said "title and body_html" for product
        },
      };
    } else if (type === 'Collection') {
      const mfResponse = await axios.get(
        `${baseUrl}/collections/${itemId}/metafields.json?namespace=global`,
        {
          headers: { 'X-Shopify-Access-Token': store.access_token },
        },
      );
      const existingMFs = mfResponse.data.metafields || [];

      const titleMF = existingMFs.find((m: any) => m.key === 'title_tag');
      const descMF = existingMFs.find((m: any) => m.key === 'description_tag');

      // Update or Create Title Tag
      if (seoData.title) {
        if (titleMF) {
          await axios.put(
            `${baseUrl}/metafields/${titleMF.id}.json`,
            {
              metafield: { id: titleMF.id, value: seoData.title },
            },
            { headers: { 'X-Shopify-Access-Token': store.access_token } },
          );
        } else {
          await axios.post(
            `${baseUrl}/collections/${itemId}/metafields.json`,
            {
              metafield: {
                namespace: 'global',
                key: 'title_tag',
                value: seoData.title,
                type: 'single_line_text_field',
              },
            },
            { headers: { 'X-Shopify-Access-Token': store.access_token } },
          );
        }
      }

      // Update or Create Description Tag
      if (seoData.description) {
        if (descMF) {
          await axios.put(
            `${baseUrl}/metafields/${descMF.id}.json`,
            {
              metafield: { id: descMF.id, value: seoData.description },
            },
            { headers: { 'X-Shopify-Access-Token': store.access_token } },
          );
        } else {
          await axios.post(
            `${baseUrl}/collections/${itemId}/metafields.json`,
            {
              metafield: {
                namespace: 'global',
                key: 'description_tag',
                value: seoData.description,
                type: 'multi_line_text_field',
              },
            },
            { headers: { 'X-Shopify-Access-Token': store.access_token } },
          );
        }
      }

      return { success: true };
    } else if (type === 'Image alt Text') {
      const productId = seoData.product_id;
      const imageId = itemId;

      if (!productId) {
        throw new Error('product_id is required for image updates');
      }

      endpoint = `/products/${productId}/images/${imageId}.json`;
      payload = {
        image: {
          id: imageId,
          alt: seoData.alt,
        },
      };
    }

    if (endpoint && Object.keys(payload).length > 0) {
      await axios.put(`${baseUrl}${endpoint}`, payload, {
        headers: {
          'X-Shopify-Access-Token': store.access_token,
          'Content-Type': 'application/json',
        },
      });
    }

    return { success: true };
  } catch (error: any) {
    log.error('test-api-calls', 'Error updating Shopify SEO:', error);
    return { success: false, error: { message: error.message } };
  }
}

export async function bulkOptimizeSEO(
  res: Response,
  storeId: number,
  type: string,
  limit: number,
  missingOnly: boolean,
): Promise<void> {
  try {
    const store = await getStoreById(storeId);
    if (!store) throw new Error('Store not found');

    const baseUrl = getBaseUrl(store.shop);
    const accessToken = store.access_token;

    // Resolve the store's display brand once (real Shopify `shop.name`,
    // e.g. "MyBinding") and reuse it for every item, mirroring the
    // bulk-drafts path. Without this each generateSEO call falls back to
    // the myshopify slug ("buybinding" → "Buybinding"), which then leaks
    // into the title written live to Shopify below.
    const shopMeta = await getShopMeta(store.shop, accessToken);
    const shopBrand = shopMeta.name ?? brandFromShopDomain(store.shop);

    let success = 0;
    let failed = 0;
    let processedTotal = 0; // Cumulative items inspected

    res.write(`data: ${JSON.stringify({ type: 'start', total: limit })}\n\n`);

    let nextUrl: string | null = null;
    if (type === 'Product') {
      nextUrl = `${baseUrl}/products.json?limit=250`;
    } else if (type === 'Collection') {
      // We'll handle collections specifically since there are two endpoints
      nextUrl = 'collections-start';
    } else if (type === 'Image alt Text') {
      nextUrl = `${baseUrl}/products.json?limit=250&fields=id,title,images,variants`;
    }

    const collectionTypes = ['custom_collections', 'smart_collections'];
    let collTypeIndex = 0;

    while (nextUrl && success + failed < limit) {
      let items: any[] = [];
      let currentResponse: AxiosResponse | null = null;

      if (nextUrl === 'collections-start' || nextUrl.includes('collections.json')) {
        const cType = collectionTypes[collTypeIndex] as 'custom_collections' | 'smart_collections';
        const fetchUrl =
          nextUrl === 'collections-start' ? `${baseUrl}/${cType}.json?limit=250` : nextUrl;

        currentResponse = await axios.get(fetchUrl, {
          headers: { 'X-Shopify-Access-Token': accessToken },
        });
        if (!currentResponse) break;

        const rawItems = currentResponse.data[cType] || [];

        // Map to consistent format
        items = await Promise.all(
          rawItems.map(async (c: any) => {
            const currentSeo = await getCollectionSEO(storeId, c.id);
            return {
              ...c,
              currentSeo,
              type: cType === 'custom_collections' ? 'Custom' : 'Smart',
            };
          }),
        );

        nextUrl = getNextUrl(currentResponse);
        if (!nextUrl && collTypeIndex < collectionTypes.length - 1) {
          collTypeIndex++;
          nextUrl = 'collections-start';
        }
      } else {
        // Products or Image Alt Text
        currentResponse = await axios.get(nextUrl, {
          headers: { 'X-Shopify-Access-Token': accessToken },
        });
        if (!currentResponse) break;

        const rawItems = currentResponse.data.products || [];

        if (type === 'Image alt Text') {
          for (const p of rawItems as any[]) {
            const productSku = p.variants && p.variants.length > 0 ? p.variants[0].sku : '';
            if (p.images) {
              for (const img of p.images) {
                items.push({
                  ...img,
                  product_id: p.id,
                  product_title: p.title,
                  product_sku: productSku,
                });
              }
            }
          }
        } else {
          items = rawItems.map((p: any) => ({
            ...p,
            sku: p.variants && p.variants.length > 0 ? p.variants[0].sku : '',
          }));
        }
        nextUrl = getNextUrl(currentResponse);
      }

      // Process this batch
      for (const item of items) {
        if (success + failed >= limit) break;

        let shouldProcess = true;
        if (missingOnly) {
          if (type === 'Product') {
            shouldProcess = !item.title || !stripHtml(item.body_html);
          } else if (type === 'Collection') {
            shouldProcess = !item.currentSeo.title || !item.currentSeo.description;
          } else if (type === 'Image alt Text') {
            shouldProcess = !item.alt;
          }
        }

        if (!shouldProcess) {
          // Log skip but don't count towards the processing limit (success+failed)
          // But we notify UI so it knows we are still alive
          res.write(
            `data: ${JSON.stringify({
              type: 'progress',
              current: success + failed,
              total: limit,
              success,
              failed,
              message: `Skipping ${item.id} (Data exists)`,
              itemId: item.id,
            })}\n\n`,
          );
          continue;
        }

        try {
          const genRes = await generateSEO(storeId, type, item, { shopBrand });
          if (!genRes.success) throw new Error(genRes.error?.message || 'Generation failed');

          const seoToSync = { ...genRes.data.ai, product_id: item.product_id };
          const upRes = await updateShopifySEO(storeId, type, item.id, seoToSync);
          if (!upRes.success) throw new Error(upRes.error?.message || 'Update failed');

          success++;
          res.write(
            `data: ${JSON.stringify({
              type: 'progress',
              current: success + failed,
              total: limit,
              success,
              failed,
              itemId: item.id,
              updatedSeo: seoToSync,
            })}\n\n`,
          );
        } catch (err: any) {
          log.error('test-api-calls', `Bulk failure for ${item.id}:`, err.message);
          failed++;
          res.write(
            `data: ${JSON.stringify({
              type: 'progress',
              current: success + failed,
              total: limit,
              success,
              failed,
              error: err.message,
              itemId: item.id,
            })}\n\n`,
          );
        }

        await new Promise((resolve) => setTimeout(resolve, 800));
      }
    }

    res.write(
      `data: ${JSON.stringify({
        type: 'done',
        success,
        failed,
        message: `Processed ${success + failed} items (${success} success, ${failed} failed). Requested limit: ${limit}.`,
      })}\n\n`,
    );
    res.end();
  } catch (error: any) {
    log.error('test-api-calls', 'Bulk optimization fatal error:', error);
    res.write(`data: ${JSON.stringify({ type: 'error', message: error.message })}\n\n`);
    res.end();
  }
}
