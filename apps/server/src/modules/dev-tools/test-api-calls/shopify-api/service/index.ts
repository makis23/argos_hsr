// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/index.ts
//
// Facade for the Shopify SEO service. `shopifyApiService` keeps exactly the
// public surface the old single-file class exposed, so controller.ts /
// routes.ts / publicRoutes.ts are unchanged — the split is internal.
//
// Layering (imports only ever point downwards, no cycles):
//
//   types  support
//     └─ core
//         ├─ sessions            shop records + session store
//         ├─ products            REST reads + NDJSON streams
//         ├─ activity-log        one row per "Generate drafts" run
//         ├─ scanners            light SeoRow GraphQL scans
//         ├─ scanners-full       SeoRowFull scans + nodes(ids:) lookup
//         │   ├─ cache           single-resource writes (publish/edit/webhook)
//         │   └─ bulk-scan       Bulk Operations path for large catalogs
//         │       └─ scan        orchestration, SWR warmers, rescan SSE
//         │           ├─ scan-query      published list + paginated table
//         │           ├─ generate        single-resource LLM generation
//         │           │   ├─ bulk-generate   fan-out over SSE
//         │           │   └─ legacy-seo      older dev-tools endpoints
//         │           └─ seo-update        write metafields back to Shopify
//         │               └─ publish       publish an entry (sync + SSE)
//         └─ prompts             generation context + obsolete DB prompts
//
// Prefer importing the specific module when you need an internal helper;
// this file is for the route layer.

import * as activityLog from './activity-log';
import * as bulkGenerate from './bulk-generate';
import * as cache from './cache';
import * as core from './core';
import * as generate from './generate';
import * as legacySeo from './legacy-seo';
import * as products from './products';
import * as prompts from './prompts';
import * as publish from './publish';
import * as scan from './scan';
import * as scanners from './scanners';
import * as scanQuery from './scan-query';
import * as seoUpdate from './seo-update';
import * as sessions from './sessions';


export const shopifyApiService = {
  // stores
  getStores: core.getStores,
  getStoreById: core.getStoreById,
  getStoreByShop: core.getStoreByShop,

  // shops + sessions
  sync: sessions.sync,
  saveShopifyAppClient: sessions.saveShopifyAppClient,
  markAsUninstalled: sessions.markAsUninstalled,
  refreshShopMetaInBackground: scanners.refreshShopMetaInBackground,
  getAllShops: sessions.getAllShops,
  storeSession: sessions.storeSession,
  loadSession: sessions.loadSession,
  deleteSession: sessions.deleteSession,
  deleteManySessions: sessions.deleteManySessions,
  findSessionsByShop: sessions.findSessionsByShop,

  // products / REST + streaming
  getProducts: products.getProducts,
  getInventoryLevels: products.getInventoryLevels,
  getProductFeeds: products.getProductFeeds,
  streamProductsToResponse: products.streamProductsToResponse,

  // scan
  scanSeoData: scan.scanSeoData,
  rescanAllStreaming: scan.rescanAllStreaming,
  getPublishedSeoItems: scanQuery.getPublishedSeoItems,
  scanSeoDataPaginated: scanQuery.scanSeoDataPaginated,

  // scan cache
  seoScanCacheStatus: scan.seoScanCacheStatus,
  invalidateScanCacheForShop: cache.invalidateScanCacheForShop,
  refreshCachedItem: cache.refreshCachedItem,

  // generation
  generateSEO: generate.generateSEO,
  generateOne: generate.generateOne,
  getCollectionSEO: generate.getCollectionSEO,
  bulkGenerateDrafts: bulkGenerate.bulkGenerateDrafts,

  // prompts (DB path kept but not operational — see prompts.ts)
  getStorePrompt: prompts.getStorePrompt,
  saveStorePrompt: prompts.saveStorePrompt,

  // writes back to Shopify
  seoUpdate: seoUpdate.seoUpdate,
  seoUpdateBulk: seoUpdate.seoUpdateBulk,
  updateShopifySEO: legacySeo.updateShopifySEO,
  bulkOptimizeSEO: legacySeo.bulkOptimizeSEO,

  // activity log
  createActivityLogEntry: activityLog.createActivityLogEntry,
  listActivityLogEntries: activityLog.listActivityLogEntries,
  getActivityLogEntry: activityLog.getActivityLogEntry,
  getActivityLogEntries: activityLog.getActivityLogEntries,
  updateActivityLogEntry: activityLog.updateActivityLogEntry,
  editActivityLogDrafts: activityLog.editActivityLogDrafts,
  listDraftTypeCounts: activityLog.listDraftTypeCounts,
  discardActivityLogDrafts: activityLog.discardActivityLogDrafts,
  appendActivityLogDraft: activityLog.appendActivityLogDraft,
  deleteActivityLogEntry: activityLog.deleteActivityLogEntry,
  publishActivityLogEntry: publish.publishActivityLogEntry,
  publishActivityLogEntryStreaming: publish.publishActivityLogEntryStreaming,
  revertActivityLogEntryStreaming: publish.revertActivityLogEntryStreaming,
};
