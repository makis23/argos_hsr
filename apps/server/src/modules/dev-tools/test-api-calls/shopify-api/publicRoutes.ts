// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/publicRoutes.ts

import { Router } from 'express';
import { shopifyApiController } from './controller';
import { shopifyCors } from './cors';
import { shopifyRequestLogger } from './debug-log';

const router = Router();

// Scoped CORS — allowlist driven by SHOPIFY_ALLOWED_ORIGINS env var. Mounted
// before any route so it handles both preflights and main requests for the
// entire /api/shopify/* surface. The global CORS in index.ts skips this path
// prefix and defers to this middleware.
router.use(shopifyCors);

// Dev-only request audit (no-op when NODE_ENV=production). This is the mount
// the Shopify app hits, so it's where the app-vs-backend timing question is
// actually answered — see debug-log.ts.
router.use(shopifyRequestLogger);

/**
 * Public endpoint for saving Shopify app client details.
 * Accessible at /api/shopify-app/client
 */
router.post(
  '/shopify-app/client',
  shopifyApiController.saveShopifyAppClient.bind(shopifyApiController),
);

router.post('/sync', shopifyApiController.sync.bind(shopifyApiController));

router.post('/uninstall', shopifyApiController.markAsUninstalled.bind(shopifyApiController));

router.get('/all', shopifyApiController.getAllShops.bind(shopifyApiController));

// --- Shopify Session Routes ---

router.post('/sessions/store', shopifyApiController.storeSession.bind(shopifyApiController));

router.get('/sessions/load/:id', shopifyApiController.loadSession.bind(shopifyApiController));

router.delete('/sessions/:id', shopifyApiController.deleteSession.bind(shopifyApiController));

router.post(
  '/sessions/delete-many',
  shopifyApiController.deleteManySessions.bind(shopifyApiController),
);

router.get(
  '/sessions/shop/:shop',
  shopifyApiController.findSessionsByShop.bind(shopifyApiController),
);

// --- SEO Scan Routes (consumed by statbid-meta-seo Shopify app) ---
// Usage:
//   GET /api/shopify/seo-scan?shop=<shop-domain>
//   GET /api/shopify/seo-scan?shop=<shop-domain>&publishedOnly=true
//   GET /api/shopify/seo-scan/published?shop=<shop-domain>
// Returns products, collections, and pages with their SEO title/description.
router.get('/seo-scan', shopifyApiController.seoScan.bind(shopifyApiController));

// Server-side paginated + aggregated scan for the redesigned dashboard.
//   GET /api/shopify/seo-scan/page?shop=<>&resourceType=product&page=1&pageSize=25&search=&severity=all&issueType=
router.get(
  '/seo-scan/page',
  shopifyApiController.seoScanPaginated.bind(shopifyApiController),
);

router.get(
  '/seo-scan/published',
  shopifyApiController.publishedSeoItems.bind(shopifyApiController),
);

// GET /api/shopify/seo-scan/cache-status?shop=<shop-domain>
// → { cached, stale, scannedAt }. Timestamp columns only — never the gzipped
// `data` blob. The app's dashboard loader branches on this: a cached store
// (fresh or stale) renders today's streamed dashboard, an uncached one gets
// the first-scan screen instead of blocking the SSR render on a cold scan.
router.get(
  '/seo-scan/cache-status',
  shopifyApiController.seoScanCacheStatus.bind(shopifyApiController),
);

// GET /api/shopify/seo-scan/stream?shop=<shop-domain>
// SSE — the dashboard's Rescan button. Forced live scan with real
// start/progress/done/error frames + 'full'-row bust at the end.
router.get(
  '/seo-scan/stream',
  shopifyApiController.seoScanStream.bind(shopifyApiController),
);

// POST /api/shopify/seo-scan/invalidate
// Drop every cached scan row for the shop. Called from the Shopify app's
// resource-changed webhook handler so the dashboard's next loader run hits
// a fresh scan instead of stale cache.
router.post(
  '/seo-scan/invalidate',
  shopifyApiController.invalidateSeoScan.bind(shopifyApiController),
);

// POST /api/shopify/seo-scan/refresh-item
// Surgically refresh ONE resource in the cache (re-fetch + patch its row, or
// drop it on delete) instead of wiping the whole scan. Called from the Shopify
// app's resource-changed webhook. Body: { shop, resourceId, deleted? }.
router.post(
  '/seo-scan/refresh-item',
  shopifyApiController.refreshSeoScanItem.bind(shopifyApiController),
);

// --- Activity Log Routes (Generate-drafts runs + publish events) ---
// Usage:
//   GET    /api/shopify/activity-log?shop=<shop>[&bucket=drafts|published]
//   GET    /api/shopify/activity-log/:id
//   POST   /api/shopify/activity-log         (body: shop, issueTypes, ...)
//   PATCH  /api/shopify/activity-log/:id     (body: status, publishedCount,
//                                             drafts, draftsCount)
//   DELETE /api/shopify/activity-log/:id     (used by the frontend when the
//                                             user discards every draft)
router.get('/activity-log', shopifyApiController.listActivityLog.bind(shopifyApiController));
// GET /api/shopify/activity-log/draft-type-counts?shop=<>&bucket=<>
// NOTE: registered BEFORE /activity-log/:id so the literal segment wins.
router.get(
  '/activity-log/draft-type-counts',
  shopifyApiController.listDraftTypeCounts.bind(shopifyApiController),
);
// Per-draft operations (row-native; replaces full-array PATCH for edits/discards):
//   PATCH /api/shopify/activity-log/:id/drafts          (body: { edits })
//   POST  /api/shopify/activity-log/:id/drafts/discard  (body: { resourceIds })
router.patch(
  '/activity-log/:id/drafts',
  shopifyApiController.editActivityLogDrafts.bind(shopifyApiController),
);
router.post(
  '/activity-log/:id/drafts/discard',
  shopifyApiController.discardActivityLogDrafts.bind(shopifyApiController),
);
router.get('/activity-log/:id', shopifyApiController.getActivityLog.bind(shopifyApiController));
router.post('/activity-log', shopifyApiController.createActivityLog.bind(shopifyApiController));
router.patch(
  '/activity-log/:id',
  shopifyApiController.updateActivityLog.bind(shopifyApiController),
);
router.delete(
  '/activity-log/:id',
  shopifyApiController.deleteActivityLog.bind(shopifyApiController),
);

// --- Bulk draft generation (SSE) + publish ---
// GET  /api/shopify/bulk-generate-drafts/stream?shop=...&issueTypes=...
//      &pageTypes=...&tone=...&keywords=...&limit=...
// POST /api/shopify/activity-log/:id/publish
//      body: { draftIds?: string[] }  // omit to publish every unpublished draft
router.get(
  '/bulk-generate-drafts/stream',
  shopifyApiController.bulkGenerateDrafts.bind(shopifyApiController),
);
router.post(
  '/bulk-generate-drafts',
  shopifyApiController.bulkGenerateDrafts.bind(shopifyApiController),
);
router.post(
  '/activity-log/:id/publish',
  shopifyApiController.publishActivityLog.bind(shopifyApiController),
);

// Streaming publish — SSE companion for large batches that would otherwise
// hit Cloudflare Tunnel's 100 s origin-silence timeout.
// GET /api/shopify/activity-log/:id/publish/stream?draftIds=<json-array>
router.get(
  '/activity-log/:id/publish/stream',
  shopifyApiController.publishActivityLogStream.bind(shopifyApiController),
);

// Streaming revert — inverse of the publish stream: restores each draft's
// pre-publish metadata on Shopify and moves the rows back to Drafts.
// GET /api/shopify/activity-log/:id/revert/stream?draftIds=<json-array>
router.get(
  '/activity-log/:id/revert/stream',
  shopifyApiController.revertActivityLogStream.bind(shopifyApiController),
);

// --- SEO update (Shopify writes for the eye-icon Save + ad-hoc Publish) ---
// POST /api/shopify/seo-update
// POST /api/shopify/seo-update/bulk
router.post('/seo-update', shopifyApiController.seoUpdate.bind(shopifyApiController));
router.post('/seo-update/bulk', shopifyApiController.seoUpdateBulk.bind(shopifyApiController));

// Single-resource, field-scoped generate (dashboard per-row / per-field buttons)
router.post(
  '/generate-one',
  shopifyApiController.generateOne.bind(shopifyApiController),
);

export const shopifyPublicRoutes = router;
