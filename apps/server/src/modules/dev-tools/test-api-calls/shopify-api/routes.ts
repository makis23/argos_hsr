// apps/server/src/modules/dev-tools/shopify-api/routes.ts

import { Router } from 'express';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { shopifyApiController } from './controller';
import { shopifyCors } from './cors';
import { shopifyRequestLogger } from './debug-log';

const router = Router();

// Scoped CORS — see ./cors.ts. Mirrors the policy on publicRoutes so both
// mounts behave identically regardless of which one a request hits.
router.use(shopifyCors);

// Dev-only request audit (no-op when NODE_ENV=production) — see debug-log.ts.
router.use(shopifyRequestLogger);

router.get(
  '/stores',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.getStores.bind(shopifyApiController),
);

router.get(
  '/products',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.getProducts.bind(shopifyApiController),
);

router.get(
  '/inventory',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.getInventory.bind(shopifyApiController),
);

router.get(
  '/product-feeds',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.getProductFeeds.bind(shopifyApiController),
);

// Stream product feeds
router.get(
  '/product-feeds/stream',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.streamProductFeeds(req, res),
);

// Prompt Management
router.get(
  '/prompts',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.getPrompt(req, res),
);
router.post(
  '/prompts',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.savePrompt(req, res),
);

// AI SEO Generation & Updates
router.post(
  '/generate-seo',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.generateSEO(req, res),
);
router.post(
  '/update-shopify-seo',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.updateSEO(req, res),
);
router.get(
  '/bulk-optimize/stream',
  // checkModulePermission('dev-tools', 'access'),
  (req, res) => shopifyApiController.bulkOptimizeSEO(req, res),
);

router.post(
  '/shopify-app/client',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.saveShopifyAppClient.bind(shopifyApiController),
);

// SEO scan (products + collections + pages with metaTitle/metaDescription)
// used by the statbid-meta-seo "Published activity log view" page.
router.get(
  '/seo-scan',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.seoScan.bind(shopifyApiController),
);

// Paginated + aggregated scan for the redesigned dashboard.
router.get(
  '/seo-scan/page',
  shopifyApiController.seoScanPaginated.bind(shopifyApiController),
);

router.get(
  '/seo-scan/published',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.publishedSeoItems.bind(shopifyApiController),
);

// Activity Log (Generate-drafts runs + publish events)
router.get(
  '/activity-log',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.listActivityLog.bind(shopifyApiController),
);
router.get(
  '/activity-log/:id',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.getActivityLog.bind(shopifyApiController),
);
router.post(
  '/activity-log',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.createActivityLog.bind(shopifyApiController),
);
router.patch(
  '/activity-log/:id',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.updateActivityLog.bind(shopifyApiController),
);
router.delete(
  '/activity-log/:id',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.deleteActivityLog.bind(shopifyApiController),
);

// Bulk draft generation (SSE) + publish
router.get(
  '/bulk-generate-drafts/stream',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.bulkGenerateDrafts.bind(shopifyApiController),
);
router.post(
  '/bulk-generate-drafts',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.bulkGenerateDrafts.bind(shopifyApiController),
);
router.post(
  '/activity-log/:id/publish',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.publishActivityLog.bind(shopifyApiController),
);
router.get(
  '/activity-log/:id/publish/stream',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.publishActivityLogStream.bind(shopifyApiController),
);

// SEO update (Shopify writes — GraphQL based, used by the frontend eye-icon
// Save and ad-hoc Publish button)
router.post(
  '/seo-update',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.seoUpdate.bind(shopifyApiController),
);
router.post(
  '/seo-update/bulk',
  // checkModulePermission('dev-tools', 'access'),
  shopifyApiController.seoUpdateBulk.bind(shopifyApiController),
);

// Single-resource, field-scoped generate (dashboard per-row / per-field).
router.post(
  '/generate-one',
  shopifyApiController.generateOne.bind(shopifyApiController),
);

export const shopifyApiRoutes = router;
