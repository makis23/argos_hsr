// apps/server/src/modules/dev-tools/feed-data-tool/sources/shopify-store-token.ts

import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import type { LiveShopifyToken } from '@argos/types';

interface ShopifyStoreTokenRow extends RowDataPacket {
  access_token: string;
  expires: Date | null;
}


// `shopify_store.access_token` is kept fresh by the SEO app's offline-token
// refresh job (it expires hourly otherwise), unlike a Feed Data Tool import's
// own `source_config.accessToken`, which is a one-time snapshot pasted/pulled
// at setup time. When an import's shop matches a store managed there, prefer
// that live token over the frozen config copy.
export async function resolveLiveShopifyToken(shopName: string): Promise<LiveShopifyToken | null> {
  const shop = shopName.includes('.myshopify.com') ? shopName : `${shopName}.myshopify.com`;

  const [rows] = await argosPool.query<ShopifyStoreTokenRow[]>(
    `SELECT st.access_token, s.expires
       FROM shopify_store st
       LEFT JOIN shopify_sessions s ON s.shop = st.shop AND s.isOnline = 0
      WHERE st.shop = ? AND st.uninstalledAt IS NULL
      ORDER BY s.expires DESC
      LIMIT 1`,
    [shop]
  );

  const row = rows[0];
  if (!row?.access_token) return null;
  return { accessToken: row.access_token, expiresAt: row.expires ?? null };
}

export async function resolveLiveShopifyAccessToken(shopName: string): Promise<string | null> {
  return (await resolveLiveShopifyToken(shopName))?.accessToken ?? null;
}
