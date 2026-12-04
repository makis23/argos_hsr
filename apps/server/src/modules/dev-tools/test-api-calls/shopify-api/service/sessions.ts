// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/sessions.ts
//
// Shop records + the Shopify session store backing the app's
// `CustomApiSessionStorage` on the frontend.

import { argosPool } from '../../../../../config/database';
import type { ShopifyApiResponse } from '@argos/types';
import { log } from '../../../../../utils/log';

/**
 * Upserts shop data into the local database (shopify_store table).
 * Alias for saveShopifyAppClient to match naming in ShopService.
 */
export async function sync(
  shop: string,
  accessToken: string,
  clientId?: number,
): Promise<ShopifyApiResponse> {
  return saveShopifyAppClient(shop, accessToken, clientId);
}

export async function saveShopifyAppClient(
  shop: string,
  accessToken: string,
  clientId?: number,
): Promise<ShopifyApiResponse> {
  try {
    const query = `
        INSERT INTO shopify_store (shop, access_token, client_id)
        SELECT ?, ?, ?
        WHERE ? IS NULL OR EXISTS (
          SELECT 1 FROM client WHERE id = ?
        )
        ON DUPLICATE KEY UPDATE 
          access_token = VALUES(access_token),
          client_id = VALUES(client_id),
          uninstalledAt = NULL,
          updatedAt = CURRENT_TIMESTAMP;
      `;

    await argosPool.query(query, [
      shop,
      accessToken,
      clientId || null,
      clientId || null,
      clientId || null,
    ]);

    return { success: true, data: { message: 'Shopify store saved successfully' } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error saving Shopify store:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Marks a shop as uninstalled and clears its Shopify session(s).
 *
 * Why we delete the session rows:
 * Shopify revokes the offline access token on uninstall, but the
 * shopify_sessions row remains. If the merchant re-enters the embedded
 * app before reinstalling, the Shopify adapter calls loadSession,
 * finds the stale row, and reuses the revoked token via session-token
 * exchange instead of forcing a fresh OAuth grant. afterAuth never
 * runs, shopify_store.uninstalledAt stays set, and every /seo-scan
 * 404s. Wiping the session row guarantees the adapter has nothing to
 * fall back to, so the next entry triggers full OAuth and the install
 * upsert resets uninstalledAt.
 */
export async function markAsUninstalled(shop: string): Promise<ShopifyApiResponse> {
  try {
    // Stamp uninstalledAt with MySQL's NOW() so it shares the same
    // clock and timezone as the column's auto-managed `updatedAt`
    // (DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP). Passing
    // a JS Date here would be serialized by mysql2 in the Node
    // process timezone and could drift from CURRENT_TIMESTAMP.
    // updatedAt is left out of the SET list — MySQL bumps it
    // automatically when the row is updated.
    await argosPool.query('UPDATE shopify_store SET uninstalledAt = NOW() WHERE shop = ?', [shop]);
    const [result]: any = await argosPool.query('DELETE FROM shopify_sessions WHERE shop = ?', [
      shop,
    ]);
    log.info('ShopifyApiService', `markAsUninstalled: cleared ${result?.affectedRows ?? 0} session row(s) for ${shop}`);
    return { success: true, data: { message: 'Shopify store marked as uninstalled' } };
  } catch (error: any) {
    log.error('test-api-calls', 'Error marking Shopify store as uninstalled:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

/**
 * Retrieves all stores from the database.
 */
export async function getAllShops(): Promise<ShopifyApiResponse> {
  try {
    const [rows] = await argosPool.query(
      'SELECT * FROM shopify_store WHERE uninstalledAt IS NULL ORDER BY shop ASC',
    );
    return { success: true, data: rows };
  } catch (error: any) {
    log.error('test-api-calls', 'Error fetching all Shopify stores:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

// --- Session Management ---

export async function storeSession(session: any): Promise<ShopifyApiResponse> {
  try {
    const expires = session.expires ? new Date(session.expires) : null;
    const refreshTokenExpires = session.refreshTokenExpires
      ? new Date(session.refreshTokenExpires)
      : null;

    const query = `
        REPLACE INTO shopify_sessions (
          id, shop, state, isOnline, scope, expires, accessToken, 
          userId, firstName, lastName, email, accountOwner, 
          locale, collaborator, refreshToken, refreshTokenExpires
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;

    const values = [
      session.id || null,
      session.shop || null,
      session.state || null,
      session.isOnline ? 1 : 0,
      session.scope || null,
      expires,
      session.accessToken || null,
      session.userId || null,
      session.firstName || null,
      session.lastName || null,
      session.email || null,
      session.accountOwner ? 1 : 0,
      session.locale || null,
      session.collaborator ? 1 : 0,
      session.refreshToken || null,
      refreshTokenExpires || null,
    ];

    // console.log(`Columns expected: 16, Values provided: ${values.length}`);
    await argosPool.execute(query, values);

    // Mirror offline-session access tokens into `shopify_store` so the
    // two stay in sync. Background:
    //   • shopify_sessions is owned by the Shopify React Router
    //     adapter; it gets written here on every fresh OAuth grant
    //     AND on every expiring-token rotation (~hourly once we
    //     enabled `expiringOfflineAccessTokens: true` — expiring
    //     offline tokens have `expires_in` 3600 s, not 24 h; 24 h is
    //     the *online* access-token lifetime).
    //   • shopify_store is owned by argos and is the source of truth
    //     for `/seo-scan`, `/seo-update`, `/bulk-generate-drafts`,
    //     etc. — anything that calls Shopify GraphQL server-side.
    //   • The adapter only invokes `afterAuth` (→ ShopService.sync →
    //     saveShopifyAppClient) on a *fresh OAuth grant*, NOT on
    //     token rotation. So without this hook, shopify_store keeps
    //     the access_token from the first install forever, while
    //     shopify_sessions rotates underneath it. Within hours every
    //     server-side Shopify call returns 401 and the dashboard
    //     silently shows zeros.
    // Doing the upsert here covers both events in one place. Gated
    // on offline + accessToken because: online sessions hold
    // user-scoped tokens we don't want clobbering the offline one,
    // and shopify_store.access_token is NOT NULL.
    if (!session.isOnline && session.accessToken) {
      const upsert = await saveShopifyAppClient(session.shop, session.accessToken);
      if (!upsert.success) {
        log.error('ShopifyApiService', 'storeSession: shopify_store upsert failed for', session.shop, upsert.error?.message);
      }
    }

    return { success: true, data: { message: 'Session stored successfully' } };
  } catch (error: any) {
    log.error('ShopifyApiService', 'Error in storeSession:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function loadSession(id: string): Promise<ShopifyApiResponse> {
  try {
    const [rows] = await argosPool.execute('SELECT * FROM shopify_sessions WHERE id = ?', [id]);
    const results = rows as any[];

    if (results.length === 0) {
      return { success: false, error: { message: 'Session not found', status: 404 } };
    }

    const session = results[0];
    // Convert boolean numbers to boolean types
    session.isOnline = !!session.isOnline;
    session.accountOwner = !!session.accountOwner;
    session.collaborator = !!session.collaborator;

    return { success: true, data: session };
  } catch (error: any) {
    log.error('ShopifyApiService', 'Error in loadSession:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function deleteSession(id: string): Promise<ShopifyApiResponse> {
  try {
    await argosPool.execute('DELETE FROM shopify_sessions WHERE id = ?', [id]);
    return { success: true, data: { message: 'Session deleted successfully' } };
  } catch (error: any) {
    log.error('ShopifyApiService', 'Error in deleteSession:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function deleteManySessions(ids: string[]): Promise<ShopifyApiResponse> {
  try {
    if (!Array.isArray(ids) || ids.length === 0) {
      return { success: true, data: { message: 'No sessions to delete' } };
    }

    const placeholders = ids.map(() => '?').join(', ');
    await argosPool.execute(`DELETE FROM shopify_sessions WHERE id IN (${placeholders})`, ids);
    return { success: true, data: { message: `${ids.length} sessions deleted successfully` } };
  } catch (error: any) {
    log.error('ShopifyApiService', 'Error in deleteManySessions:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}

export async function findSessionsByShop(shop: string): Promise<ShopifyApiResponse> {
  try {
    const [rows] = await argosPool.execute('SELECT * FROM shopify_sessions WHERE shop = ?', [shop]);
    const sessions = (rows as any[]).map((s) => ({
      ...s,
      isOnline: !!s.isOnline,
      accountOwner: !!s.accountOwner,
      collaborator: !!s.collaborator,
    }));

    return { success: true, data: sessions };
  } catch (error: any) {
    log.error('ShopifyApiService', 'Error in findSessionsByShop:', error);
    return { success: false, error: { message: error.message, status: 500 } };
  }
}
