// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/products.ts
//
// Admin REST product / inventory reads and the NDJSON streaming endpoints
// used by the internal dev-tools UI.

import axios, { AxiosResponse } from 'axios';
import type { Response } from 'express';
import { getNextUrl } from './support';
import { getBaseUrl, getStoreById, makeRequest } from './core';
import type { ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

export async function getProducts(
  storeId: number,
  limit: number = 50,
): Promise<ShopifyApiResponse> {
  try {
    const store = await getStoreById(storeId);
    if (!store) throw new Error('Store not found');
    const data = await makeRequest(`/products.json?limit=${limit}`, store.shop, store.access_token);
    return {
      success: true,
      data: { products: data.products, count: data.products?.length || 0 },
    };
  } catch (error: any) {
    return { success: false, error: { message: error.message, status: error.status || 500 } };
  }
}

export async function getInventoryLevels(storeId: number): Promise<ShopifyApiResponse> {
  try {
    const store = await getStoreById(storeId);
    if (!store) throw new Error('Store not found');

    const locationsData = await makeRequest('/locations.json', store.shop, store.access_token);
    const locations = locationsData.locations || [];
    if (locations.length === 0)
      return { success: true, data: { locations: [], inventory_levels: [] } };

    const locationId = locations[0].id;
    const inventoryData = await makeRequest(
      `/inventory_levels.json?location_ids=${locationId}&limit=50`,
      store.shop,
      store.access_token,
    );
    return {
      success: true,
      data: { locations, inventory_levels: inventoryData.inventory_levels || [] },
    };
  } catch (error: any) {
    return { success: false, error: { message: error.message, status: error.status || 500 } };
  }
}

export async function getProductFeeds(storeId: number): Promise<ShopifyApiResponse> {
  return getProducts(storeId, 50);
}

export async function streamProductsToResponse(
  res: Response,
  storeId: number,
  seoType: string = 'Product',
): Promise<void> {
  const store = await getStoreById(storeId);
  if (!store) {
    throw new Error('Store not found for ID: ' + storeId);
  }

  const storeUrl = store.shop;
  const accessToken = store.access_token;
  log.info('test-api-calls', `Streaming [${seoType}] for shop: ${storeUrl}`);
  const baseUrl = getBaseUrl(storeUrl);

  try {
    if (seoType === 'Collection') {
      // Stream Collections (Custom + Smart)
      await streamCollections(res, baseUrl, accessToken);
    } else if (seoType === 'Image alt Text') {
      // Stream Image Alt Text (Flattened)
      await streamImageAltText(res, baseUrl, accessToken);
    } else {
      // Default: Stream Products
      await streamProducts(res, baseUrl, accessToken);
    }
  } catch (error: any) {
    log.error('test-api-calls', 'Streaming error:', error);
    const msg = error.response?.data?.errors || error.message;
    res.write(
      `data: ${JSON.stringify({ type: 'error', message: `Stream failed: ${JSON.stringify(msg)}` })}\n\n`,
    );
    res.end();
  }
}

export async function streamProducts(
  res: Response,
  baseUrl: string,
  accessToken: string,
): Promise<void> {
  let nextUrl: string | null = `${baseUrl}/products.json?limit=250`;
  let totalFetched = 0;

  while (nextUrl) {
    const response: AxiosResponse = await axios.get(nextUrl, {
      headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
    });

    const products: any[] = response.data.products || [];
    totalFetched += products.length;

    // Extract SKU from first variant for each product
    const processed = products.map((p) => ({
      ...p,
      sku: p.variants && p.variants.length > 0 ? p.variants[0].sku : '',
    }));

    res.write(`data: ${JSON.stringify({ type: 'chunk', products: processed, totalFetched })}\n\n`);
    nextUrl = getNextUrl(response);
  }

  res.write(`data: ${JSON.stringify({ type: 'done', totalFetched })}\n\n`);
  res.end();
}

export async function streamCollections(
  res: Response,
  baseUrl: string,
  accessToken: string,
): Promise<void> {
  const types = ['custom_collections', 'smart_collections'];
  let totalFetched = 0;

  for (const type of types) {
    let nextUrl: string | null = `${baseUrl}/${type}.json?limit=250`;
    while (nextUrl) {
      const response: AxiosResponse = await axios.get(nextUrl, {
        headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
      });

      const collections: any[] = response.data[type] || [];
      totalFetched += collections.length;

      // Map to a consistent format with SEO metadata
      const formatted = await Promise.all(
        collections.map(async (c) => {
          try {
            const mfResponse = await axios.get(
              `${baseUrl}/collections/${c.id}/metafields.json?namespace=global`,
              {
                headers: { 'X-Shopify-Access-Token': accessToken },
              },
            );
            const metafields = mfResponse.data.metafields || [];
            return {
              id: c.id,
              title: c.title,
              handle: c.handle,
              body_html: c.body_html || '',
              seo_title: metafields.find((m: any) => m.key === 'title_tag')?.value || '',
              seo_description:
                metafields.find((m: any) => m.key === 'description_tag')?.value || '',
              updated_at: c.updated_at,
              type: type === 'custom_collections' ? 'Custom' : 'Smart',
            };
          } catch (e) {
            return {
              id: c.id,
              title: c.title,
              handle: c.handle,
              body_html: c.body_html || '',
              seo_title: '',
              seo_description: '',
              updated_at: c.updated_at,
              type: type === 'custom_collections' ? 'Custom' : 'Smart',
            };
          }
        }),
      );

      res.write(
        `data: ${JSON.stringify({ type: 'chunk', products: formatted, totalFetched })}\n\n`,
      );
      nextUrl = getNextUrl(response);
    }
  }

  res.write(`data: ${JSON.stringify({ type: 'done', totalFetched })}\n\n`);
  res.end();
}

export async function streamImageAltText(
  res: Response,
  baseUrl: string,
  accessToken: string,
): Promise<void> {
  let nextUrl: string | null = `${baseUrl}/products.json?limit=250&fields=id,title,images,variants`;
  let totalFetched = 0;

  while (nextUrl) {
    const response: AxiosResponse = await axios.get(nextUrl, {
      headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
    });

    const products: any[] = response.data.products || [];
    const imageRecords: any[] = [];

    for (const product of products) {
      const productSku =
        product.variants && product.variants.length > 0 ? product.variants[0].sku : '';

      if (product.images && product.images.length > 0) {
        for (const img of product.images) {
          imageRecords.push({
            id: img.id,
            product_id: product.id,
            product_title: product.title,
            product_sku: productSku,
            src: img.src,
            alt: img.alt || '',
            width: img.width,
            height: img.height,
          });
        }
      }
    }

    totalFetched += imageRecords.length;
    res.write(
      `data: ${JSON.stringify({ type: 'chunk', products: imageRecords, totalFetched })}\n\n`,
    );
    nextUrl = getNextUrl(response);
  }

  res.write(`data: ${JSON.stringify({ type: 'done', totalFetched })}\n\n`);
  res.end();
}
