// apps/server/src/modules/jobs/tasks/shopify-token-refresh/handler.ts
//
// Scheduled task: proactively refresh every installed store's Shopify offline
// access token (and its expiry timestamps) so shopify_store.access_token stays
// valid even when the statbid-meta-seo app receives no traffic.
//
// Query params:
//   ?dryRun=true          — report what would be refreshed; no exchange, no writes
//   ?force=true           — refresh every store with a refresh token, ignoring expiry
//   ?thresholdMinutes=30  — refresh tokens expiring within this window (default 30)
//   ?shop=<x.myshopify.com> — restrict to one store (testing / targeted recovery)
//
// Scheduling guidance: access tokens live 60 min, so run this every 30 min with
// the default threshold — each token is refreshed once per cycle with headroom.

import { Request, Response } from 'express';
import { alertRunLogger } from '../../services/alertRunLogger';
import { refreshAllStoreTokens } from './services/token-refresh';

const TASK_ID = 'shopify_token_refresh';
const DEFAULT_THRESHOLD_MINUTES = 30;

export const shopifyTokenRefreshHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Shopify token refresh task...`);

  const dryRun = req.query.dryRun === 'true';
  const force = req.query.force === 'true';
  const shop = typeof req.query.shop === 'string' && req.query.shop.trim() ? req.query.shop.trim() : undefined;
  const parsedThreshold = parseInt(req.query.thresholdMinutes as string, 10);
  const thresholdMinutes =
    Number.isFinite(parsedThreshold) && parsedThreshold > 0
      ? parsedThreshold
      : DEFAULT_THRESHOLD_MINUTES;

  const { runId, startTime: logStart } = await alertRunLogger.start(
    TASK_ID,
    '/shopify-token-refresh',
    dryRun ? 'test' : 'live',
  );

  try {
    const summary = await refreshAllStoreTokens({ dryRun, force, thresholdMinutes, shop });

    const body = {
      success: true,
      message: dryRun
        ? `Dry run: ${summary.wouldRefresh} of ${summary.checked} store(s) would be refreshed`
        : `Refreshed ${summary.refreshed} of ${summary.checked} store(s)`,
      ...summary,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: summary.failed === 0,
      summary: body,
      accountsChecked: summary.checked,
      // Both need a human: a dead refresh chain needs a merchant re-auth, a gone
      // store needs its shopify_store row marked uninstalled. Neither fails the run.
      issuesFound: summary.skippedRefreshTokenExpired + summary.skippedStoreGone,
      errorsCount: summary.failed,
      errorMessage:
        summary.failed > 0 ? `${summary.failed} store(s) failed to refresh` : undefined,
    });

    console.log(
      `[ShopifyTokenRefresh] Complete. checked=${summary.checked} refreshed=${summary.refreshed} ` +
        `wouldRefresh=${summary.wouldRefresh} skippedFresh=${summary.skippedFresh} ` +
        `noRefreshToken=${summary.skippedNoRefreshToken} deadChain=${summary.skippedRefreshTokenExpired} ` +
        `storeGone=${summary.skippedStoreGone} failed=${summary.failed} dryRun=${dryRun}`,
    );
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Shopify token refresh task failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Shopify token refresh task failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Shopify token refresh task failed',
      timestamp: new Date().toISOString(),
    });
  }
};
