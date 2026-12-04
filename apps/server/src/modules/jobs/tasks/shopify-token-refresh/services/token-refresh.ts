// apps/server/src/modules/jobs/tasks/shopify-token-refresh/services/token-refresh.ts
//
// Keeps `shopify_store.access_token` (and the backing `shopify_sessions` row)
// alive independently of the statbid-meta-seo app's traffic.
//
// Background: with `expiringOfflineAccessTokens: true` a Shopify offline access
// token lives 3600 s and its refresh token 90 days. The external app rotates
// tokens only when it receives traffic (its session adapter refreshes on load
// and mirrors into our DB via storeSession). If the app sits idle for an hour,
// every server-side Shopify call from Argos 401s until the next merchant visit.
// This task closes that gap by refreshing proactively on a schedule.
//
// Race note: the refresh grant is single-use — a successful exchange invalidates
// the refresh token it was made with. If the live app refreshes concurrently,
// one side's exchange fails with invalid_grant. That is expected and safe: the
// loser logs a failure and picks up the winner's tokens from the DB on the next
// run (both sides persist to the same shopify_sessions row). We therefore treat
// exchange failures as non-fatal and never modify the DB on failure.
//
// Persist note: the one genuinely dangerous window is exchange-succeeded /
// DB-write-failed — the old refresh token is already dead, so losing the new
// one bricks the store's chain until the merchant re-auths. Both UPDATEs run in
// a single transaction and a persist failure is logged loudly with the raw
// expiry times so the token can be recovered from logs if it ever happens.

import axios from 'axios';
import { argosPool } from '../../../../../config/database';
import env from '../../../../../config/env';
import type {
  ShopifyTokenRefreshResult,
  ShopifyTokenRefreshSummary,
} from '@argos/types';

interface OfflineSessionRow {
  sessionId: string;
  shop: string;
  expires: Date | null;
  refreshToken: string | null;
  refreshTokenExpires: Date | null;
  needsRefresh: number;
  refreshTokenDead: number;
}

interface TokenExchangeResponse {
  access_token: string;
  scope: string;
  expires_in: number;
  refresh_token: string;
  refresh_token_expires_in: number;
}

export interface RefreshOptions {
  dryRun: boolean;
  force: boolean;
  thresholdMinutes: number;
  /** Restrict the run to a single shop domain (testing / targeted recovery). */
  shop?: string;
}

// Expiry math happens SQL-side on purpose: session rows are written by
// different machines (prod server, local dev instances) whose JS Dates get
// serialized in different timezones by mysql2 (no `timezone` on the pool), so
// comparing them against Date.now() in JS can be hours off. Comparing against
// the DB's own NOW() keeps read and write in the same clock domain.
async function fetchOfflineSessions(
  thresholdMinutes: number,
  shop?: string,
): Promise<OfflineSessionRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const params: (number | string)[] = [thresholdMinutes];
    let query = `SELECT s.id AS sessionId, s.shop, s.expires, s.refreshToken, s.refreshTokenExpires,
              (s.expires IS NULL OR s.expires <= DATE_ADD(NOW(), INTERVAL ? MINUTE)) AS needsRefresh,
              (s.refreshTokenExpires IS NOT NULL AND s.refreshTokenExpires <= NOW()) AS refreshTokenDead
       FROM shopify_sessions s
       JOIN shopify_store st ON st.shop = s.shop
       WHERE s.isOnline = 0
         AND st.uninstalledAt IS NULL`;
    if (shop) {
      query += ` AND s.shop = ?`;
      params.push(shop);
    }
    const [rows] = await connection.execute(query, params);
    return rows as OfflineSessionRow[];
  } finally {
    connection.release();
  }
}

// Body MUST be form-encoded: Shopify's token endpoint silently treats a JSON
// body as missing params and rejects with invalid_request (verified
// empirically against this endpoint in the catalog-copy work, July 2026).
//
// Credentials MUST be the StatBid Meta Manager app's — the app that minted
// the sessions. Any other app's (valid) credentials fail every exchange with
// "requires an active refresh_token" (verified live 2026-08-06).
async function exchangeRefreshToken(
  shop: string,
  refreshToken: string,
): Promise<TokenExchangeResponse> {
  const body = new URLSearchParams({
    client_id: env.STATBID_META_MANAGER_API_KEY!,
    client_secret: env.STATBID_META_MANAGER_API_SECRET!,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  const response = await axios.post<TokenExchangeResponse>(
    `https://${shop}/admin/oauth/access_token`,
    body.toString(),
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30_000 },
  );
  return response.data;
}

// Both writes in one transaction: a half-applied rotation would leave
// shopify_store serving a token whose session row disagrees with it.
// Deliberately NOT reusing saveShopifyAppClient here — its upsert also
// rewrites client_id (nulling it when no clientId is passed); this task
// must only ever touch the token columns.
async function persistRotatedTokens(
  session: OfflineSessionRow,
  exchange: TokenExchangeResponse,
): Promise<void> {
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    // Expiries stamped with the DB's NOW(), not a JS Date — see the timezone
    // note on fetchOfflineSessions.
    await connection.execute(
      `UPDATE shopify_sessions
       SET accessToken = ?,
           expires = DATE_ADD(NOW(), INTERVAL ? SECOND),
           refreshToken = ?,
           refreshTokenExpires = DATE_ADD(NOW(), INTERVAL ? SECOND)
       WHERE id = ?`,
      [
        exchange.access_token,
        exchange.expires_in,
        exchange.refresh_token,
        exchange.refresh_token_expires_in,
        session.sessionId,
      ],
    );
    await connection.execute(
      `UPDATE shopify_store
       SET access_token = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE shop = ?`,
      [exchange.access_token, session.shop],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

const MAX_DETAIL_LENGTH = 300;

function truncate(value: string): string {
  return value.length > MAX_DETAIL_LENGTH
    ? `${value.slice(0, MAX_DETAIL_LENGTH)}… (${value.length} chars)`
    : value;
}

export async function refreshAllStoreTokens(
  options: RefreshOptions,
): Promise<ShopifyTokenRefreshSummary> {
  const { dryRun, force, thresholdMinutes, shop } = options;
  const results: ShopifyTokenRefreshResult[] = [];

  // Dry runs never exchange, so they work without credentials; a live run
  // without them would fail every store — stop it before touching anything.
  if (!dryRun && (!env.STATBID_META_MANAGER_API_KEY || !env.STATBID_META_MANAGER_API_SECRET)) {
    throw new Error(
      'STATBID_META_MANAGER_API_KEY / STATBID_META_MANAGER_API_SECRET are not configured — ' +
        'add the StatBid Meta Manager app credentials to Secret Manager before running live.',
    );
  }

  const sessions = await fetchOfflineSessions(thresholdMinutes, shop);

  for (const session of sessions) {
    const accessExpiresAt = session.expires ? new Date(session.expires).toISOString() : null;
    const refreshExpiresAt = session.refreshTokenExpires
      ? new Date(session.refreshTokenExpires).toISOString()
      : null;

    // Legacy non-expiring token: nothing to refresh with, and nothing to do.
    if (!session.refreshToken) {
      results.push({
        shop: session.shop,
        action: 'skipped-no-refresh-token',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: null,
        detail: 'No refresh token stored — legacy non-expiring token or pre-rotation session',
      });
      continue;
    }

    // Dead chain: refresh token past its 90 days. Only a fresh OAuth grant
    // (merchant re-opening the app) can recover this — surface it, don't try.
    if (session.refreshTokenDead) {
      results.push({
        shop: session.shop,
        action: 'skipped-refresh-token-expired',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
        detail: 'Refresh token expired — store needs a fresh OAuth grant via the Shopify app',
      });
      continue;
    }

    // Still comfortably fresh (e.g. the app itself just rotated it) — leave it
    // alone unless forced. Every exchange rotates the refresh token, so
    // refreshing unnecessarily just widens the race window with the live app.
    if (!session.needsRefresh && !force) {
      results.push({
        shop: session.shop,
        action: 'skipped-fresh',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
      });
      continue;
    }

    if (dryRun) {
      results.push({
        shop: session.shop,
        action: 'would-refresh',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
      });
      continue;
    }

    let exchange: TokenExchangeResponse;
    try {
      exchange = await exchangeRefreshToken(session.shop, session.refreshToken);
    } catch (error: any) {
      const status = error?.response?.status;
      const body = error?.response?.data;

      // A 404 from the OAuth endpoint means the shop domain itself is gone —
      // Shopify serves its `shop-404` page for a deleted store. Retrying can
      // never succeed, so this is not a refresh failure: it is a row that
      // outlived its store. Shopify sends no app/uninstalled webhook when it
      // deletes a store (the app-review sandboxes it spins up and removes are
      // the usual source), so uninstalledAt stays NULL and the store keeps
      // being picked up. Reporting it as a failure paged us every 30 minutes
      // for days; report it as its own action and let the run stay green.
      if (status === 404) {
        console.warn(
          `[ShopifyTokenRefresh] Store gone (HTTP 404) for ${session.shop} — ` +
            `shop domain no longer exists; mark shopify_store.uninstalledAt to stop checking it`,
        );
        results.push({
          shop: session.shop,
          action: 'skipped-store-gone',
          accessTokenExpiresAt: accessExpiresAt,
          refreshTokenExpiresAt: refreshExpiresAt,
          detail:
            'Shop domain returns HTTP 404 — store no longer exists. Set shopify_store.uninstalledAt for this shop.',
        });
        continue;
      }

      console.error(
        `[ShopifyTokenRefresh] Exchange failed for ${session.shop}` +
          (status ? ` (HTTP ${status})` : ''),
        body ?? error?.message,
      );
      results.push({
        shop: session.shop,
        action: 'failed-exchange',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
        // Truncated: Shopify answers these with a full HTML error page, and the
        // whole body lands in job_execution_logs.summary_json. The first few
        // hundred characters carry the JSON error when there is one.
        detail: status
          ? `HTTP ${status}: ${truncate(typeof body === 'object' ? JSON.stringify(body) : String(body ?? ''))}`
          : error?.message || 'Unknown exchange error',
      });
      continue;
    }

    try {
      await persistRotatedTokens(session, exchange);
      results.push({
        shop: session.shop,
        action: 'refreshed',
        accessTokenExpiresAt: new Date(Date.now() + exchange.expires_in * 1000).toISOString(),
        refreshTokenExpiresAt: new Date(
          Date.now() + exchange.refresh_token_expires_in * 1000,
        ).toISOString(),
      });
    } catch (error: any) {
      // Old refresh token is already invalidated at this point — losing the
      // new one strands the store. Log everything needed to recover manually.
      console.error(
        `[ShopifyTokenRefresh] CRITICAL: exchange succeeded but DB persist failed for ${session.shop}. ` +
          `New tokens were NOT saved; the previous refresh token is now invalid. ` +
          `expires_in=${exchange.expires_in} refresh_token_expires_in=${exchange.refresh_token_expires_in}`,
        error?.message,
      );
      results.push({
        shop: session.shop,
        action: 'failed-persist',
        accessTokenExpiresAt: accessExpiresAt,
        refreshTokenExpiresAt: refreshExpiresAt,
        detail: `Persist failed after successful exchange: ${error?.message || 'unknown error'}`,
      });
    }
  }

  return {
    dryRun,
    force,
    thresholdMinutes,
    shopFilter: shop ?? null,
    checked: sessions.length,
    refreshed: results.filter((r) => r.action === 'refreshed').length,
    wouldRefresh: results.filter((r) => r.action === 'would-refresh').length,
    skippedFresh: results.filter((r) => r.action === 'skipped-fresh').length,
    skippedNoRefreshToken: results.filter((r) => r.action === 'skipped-no-refresh-token').length,
    skippedRefreshTokenExpired: results.filter((r) => r.action === 'skipped-refresh-token-expired')
      .length,
    skippedStoreGone: results.filter((r) => r.action === 'skipped-store-gone').length,
    failed: results.filter((r) => r.action === 'failed-exchange' || r.action === 'failed-persist')
      .length,
    results,
  };
}
