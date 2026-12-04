// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/core.ts
//
// Store resolution + the two transports every other module talks through:
// the Admin GraphQL client and the Admin REST helper.

import axios from 'axios';
import env from '../../../../../config/env';
import { argosPool } from '../../../../../config/database';
import type { ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

/** Admin API version every request in this module pins to. */
const API_VERSION: string = env.SHOPIFY_API_VERSION || '2024-01';

export function getBaseUrl(storeUrl: string): string {
  return `https://${storeUrl}/admin/api/${API_VERSION}`;
}

export async function getStores(): Promise<ShopifyApiResponse> {
  try {
    const [rows] = await argosPool.query('SELECT id, shop FROM shopify_store ORDER BY shop ASC');
    return { success: true, data: rows };
  } catch (error: any) {
    log.error('test-api-calls', 'Error fetching stores from DB:', error);
    return { success: false, error: { message: error.message } };
  }
}

export async function getStoreById(id: number): Promise<any> {
  const [rows]: any = await argosPool.query(
    'SELECT shop, access_token FROM shopify_store WHERE id = ?',
    [id],
  );
  return rows[0];
}

export async function getStoreByShop(shop: string): Promise<any> {
  const [rows]: any = await argosPool.query(
    'SELECT id, shop, access_token FROM shopify_store WHERE shop = ? AND uninstalledAt IS NULL LIMIT 1',
    [shop],
  );
  return rows[0];
}

/** Resolve a store row from either a numeric id or a shop domain. */
export async function resolveStore(
  storeId?: number,
  shop?: string,
): Promise<{ id: number; shop: string; access_token: string } | null> {
  if (storeId) {
    const s = await getStoreById(storeId);
    if (!s) return null;
    return { id: storeId, shop: s.shop, access_token: s.access_token };
  }
  if (shop) {
    const s = await getStoreByShop(shop);
    if (!s) return null;
    return { id: s.id, shop: s.shop, access_token: s.access_token };
  }
  return null;
}

// -------------------------------------------------------------------------
// Cached shop metadata (`shopify_store.shop_name` / `shop_domain`). The
// storefront domain and store name change rarely, so we persist them at
// install/re-auth instead of asking Shopify on every scan and every
// generation run. NULL columns mean the store predates the cache or its
// refresh never landed - the reader falls back to a live call and backfills.
// -------------------------------------------------------------------------

export async function getShopMetaFromDb(
  shop: string,
): Promise<{ domain: string; name: string | null } | null> {
  try {
    const [rows]: any = await argosPool.query(
      'SELECT shop_name, shop_domain FROM shopify_store WHERE shop = ? LIMIT 1',
      [shop],
    );
    const row = rows[0];
    if (!row?.shop_domain) return null;
    return { domain: row.shop_domain, name: row.shop_name || null };
  } catch (e: any) {
    log.warn('shop-meta', `db read failed shop=${shop}:`, e?.message ?? e);
    return null;
  }
}

export async function saveShopMetaToDb(
  shop: string,
  meta: { domain: string; name: string | null },
): Promise<void> {
  try {
    await argosPool.query(
      `UPDATE shopify_store
          SET shop_name = ?, shop_domain = ?, shop_meta_updated_at = NOW()
        WHERE shop = ?`,
      [meta.name, meta.domain, shop],
    );
    log.info('shop-meta', `cached shop=${shop} name=${meta.name ?? 'null'} domain=${meta.domain}`);
  } catch (e: any) {
    log.warn('shop-meta', `db write failed shop=${shop}:`, e?.message ?? e);
  }
}

// -------------------------------------------------------------------------
// GraphQL helper — every Admin GraphQL call in the module goes through here.
// Throws on GraphQL-level errors too, so withShopifyRetry (support.ts) can
// match THROTTLED on the message.
// -------------------------------------------------------------------------
export async function graphqlRequest(
  storeUrl: string,
  accessToken: string,
  query: string,
  variables: Record<string, any> = {},
): Promise<any> {
  const url = `https://${storeUrl}/admin/api/${API_VERSION}/graphql.json`;
  try {
    const response = await axios.post(
      url,
      { query, variables },
      {
        headers: {
          'X-Shopify-Access-Token': accessToken,
          'Content-Type': 'application/json',
        },
      },
    );
    if (response.data.errors) {
      const enhancedError: any = new Error(
        `Shopify GraphQL errors: ${JSON.stringify(response.data.errors)}`,
      );
      enhancedError.status = 502;
      throw enhancedError;
    }
    return response.data.data;
  } catch (error: any) {
    if (error.status) throw error;
    const status = error.response?.status;
    const msg = error.response?.data?.errors || error.message;
    const enhancedError: any = new Error(
      `Shopify GraphQL Error [${status}]: ${JSON.stringify(msg)}`,
    );
    enhancedError.status = status || 500;
    throw enhancedError;
  }
}

export async function makeRequest(
  endpoint: string,
  storeUrl: string,
  accessToken: string,
): Promise<any> {
  const baseUrl = getBaseUrl(storeUrl);

  try {
    const response = await axios.get(`${baseUrl}${endpoint}`, {
      headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
    });
    return response.data;
  } catch (error: any) {
    const status = error.response?.status;
    const msg = error.response?.data?.errors || error.message;
    const enhancedError: any = new Error(`Shopify API Error [${status}]: ${JSON.stringify(msg)}`);
    enhancedError.status = status;
    throw enhancedError;
  }
}
