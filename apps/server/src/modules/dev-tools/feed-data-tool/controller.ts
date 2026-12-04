// apps/server/src/modules/dev-tools/feed-data-tool/controller.ts

import { Request, Response, NextFunction } from 'express';
import { feedDataToolService, feedDataViewService, feedImportsService } from './service';
import env from '../../../config/env';
import fs from 'fs';
import { fieldMappingService } from './field-mapping.service';
import path from 'path';
import { argosPool } from '../../../config/database';
import { feedExportsService, parseDestinationConfig, GMC_PRODUCT_FIELDS, ExportBusyError } from './exports.service';
import { suggestAttributeMapping } from './attribute-mapping-suggest';
import {
  ShopifyGraphQLClient,
  fetchShopSummary,
  fetchShopifyCapabilities,
  resolveShopifyPullOptions,
  evaluateDataTypeScopes,
  missingScopesForDataTypes,
  describeMissingScopes,
} from './shopify-graphql';
import { projectShopifyColumns } from './shopify-flatten';
import { countShopifyConnections, describeConnectionCost } from './shopify-connections';
import { resolveLiveShopifyToken } from './sources/shopify-store-token';


import os from 'os';
import { manualTriggerService } from './manual-trigger.service';
import { feedRunsService } from './runs.service';
import { triggerExportComparison } from './comparison/comparison-trigger.service';
import { exportComparisonReadService } from './comparison/comparison-read.service';
import { readLatestPointer } from './comparison/comparison-artifact';
import { feedTransformersService } from './transformers.service';
import { collectionTransferService } from './collection-transfer.service';
import { storageService } from '../../../services/storageService';
import { v4 as uuidv4 } from 'uuid';
import { feedDataViewStatsService } from './dataview-stats.service';
import { DATA_VIEW_MAX_SORTS, AttributeMappingEntry } from '@argos/types';
import type { FieldMapping } from '@argos/types';
import type { DataViewColumnFilters, DataViewSort, ExportComparisonItemStatus } from '@argos/types';
import type { HostedImportFileStatus, SftpSourceConfig } from '@argos/types';
import {
  renderedFeedHeaders,
  flattenRenderedPayload,
} from './pipelines/export-render';
import { escapeDelimitedCell } from './pipelines/delimited-writer';
import { FEED_FILE_CONTENT_TYPES, FEED_DOWNLOAD_FORMATS, feedDownloadFormatProblem } from './pipelines/feed-file-writer';
import { testRunFeedFileLocalPath } from './test-run/test-run-feed-file';
import { normalizeFileConfig } from './destinations/file-config';
import { getDestinationAdapter } from './destinations/destination-adapter';
import {
  FILE_MAPPING_PRESETS,
  type FileMappingPreset,
  type FileConnectionTestRequest,
  type FileWrapText,
  type TestRunFeedFile,
  type FeedDownloadFormat,
} from '@argos/types';
import { seedFileColumns } from './destinations/file-presets';
import { testFileConnectionViaWorker } from './destinations/file-transport/test-connection';
import { assertHostedUsernameAvailable, HostedUsernameConflictError, IMPORT_USERNAME_RE } from './destinations/hosted-sftp.service';
import { isHostedSftpConfig, statHostedImportFile, validateHostedFileName } from './sources/hosted-sftp-source';
import { log } from '../../../utils/log';

/**
 * fallbackHeaders keeps a zero-row export from being a zero-BYTE file. A test
 * run that plans no changes is a legitimate outcome, but returning an empty body
 * made it indistinguishable from a broken download. With the export's mapped
 * columns passed in, the file still says what it is: a header row and no data.
 */
function serializeDelimited(
  rows: Record<string, any>[],
  delimiter: string,
  fallbackHeaders: string[] = [],
  wrap: FileWrapText = {}
): string {
  const headerSet = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) headerSet.add(k);
  if (headerSet.size === 0) {
    for (const h of fallbackHeaders) headerSet.add(h);
  }
  const headers = Array.from(headerSet);
  if (headers.length === 0) return '';

  const esc = (val: any): string => {
    if (val === null || val === undefined) return '';
    const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
    if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [headers.map(esc).join(delimiter)];
  for (const r of rows) lines.push(headers.map(h => esc(r[h])).join(delimiter));
  // File Header / Footer, placed exactly as delimitedLines places them.
  if (wrap.fileHeader) lines.unshift(wrap.fileHeader);
  if (wrap.fileFooter) lines.push(wrap.fileFooter);
  return lines.join('\n');
}

// Shape rows the way the export would push them: strip the import_<id>_ prefix
// (same as the export executor) and re-key by destination attribute name.
// productDetails (if any) is assembled into the same structured array GMC
// actually receives, so the "validate before it's pushed" preview matches
// the real push exactly rather than only showing the flat fields.
function applyAttributeMapping(
  rows: Record<string, any>[],
  attributeMapping: Array<{ internalField: string; gmcField?: string; [k: string]: any }>,
  productDetails: Array<{ sectionName?: string; attributeName: string; internalField: string }> = []
): Record<string, any>[] {
  if ((!attributeMapping || attributeMapping.length === 0) && productDetails.length === 0) return rows;
  return rows.map(row => {
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(row)) clean[k.replace(/^import_\d+_/, '')] = v;
    const out: Record<string, any> = {};
    for (const m of attributeMapping) {
      const dest = m.gmcField || m.internalField;
      out[dest] = clean[m.internalField] ?? '';
    }
    if (productDetails.length > 0) {
      const details = productDetails
        .map(d => ({
          sectionName: d.sectionName || undefined,
          attributeName: d.attributeName,
          attributeValue: String(clean[d.internalField] ?? '').trim(),
        }))
        .filter(d => d.attributeValue);
      if (details.length > 0) out.productDetails = details;
    }
    return out;
  });
}


// Per-row variant of applyAttributeMapping: strip the import_<id>_ prefix and
// re-key by destination attribute name. Used by the streaming download so rows
// are shaped one at a time instead of mapping a whole buffered array.
function shapeRowForExport(
  row: Record<string, any>,
  attributeMapping: Array<{ internalField: string; gmcField?: string; [k: string]: any }>
): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) clean[k.replace(/^import_\d+_/, '')] = v;
  const out: Record<string, any> = {};
  for (const m of attributeMapping) {
    const dest = m.gmcField || m.internalField;
    out[dest] = clean[m.internalField] ?? '';
  }
  return out;
}

class FeedDataToolController {

  // ─── Shopify Defaults ─────────────────────────────────────────────────────────

  getShopifyDefaults(_req: Request, res: Response): void {
    try {
      const storeUrl = env.SHOPIFY_STORE_URL || '';
      const shopName = storeUrl
        .replace(/^https?:\/\//, '')
        .replace(/\.myshopify\.com\/?$/, '');

      res.json({
        success: true,
        data: {
          shopName: shopName || '',
          accessToken: env.SHOPIFY_ACCESS_TOKEN || '',
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getShopifyStoreCredentials(req: Request, res: Response): Promise<void> {
    try {
      const storeId = parseInt(req.params.storeId as string);
      if (isNaN(storeId)) {
        res.status(400).json({ success: false, error: 'Valid storeId required' });
        return;
      }
      const [rows]: any = await argosPool.query(
        'SELECT id, shop, access_token FROM shopify_store WHERE id = ? AND uninstalledAt IS NULL LIMIT 1',
        [storeId]
      );
      if (!rows || rows.length === 0) {
        res.status(404).json({ success: false, error: 'Store not found' });
        return;
      }
      const store = rows[0];
      const shopName = store.shop
        .replace(/^https?:\/\//, '')
        .replace(/\.myshopify\.com\/?$/, '');
      res.json({
        success: true,
        data: {
          id: store.id,
          shop: store.shop,
          shopName,
          accessToken: store.access_token,
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }




  async getShopifySummary(req: Request, res: Response): Promise<void> {
    try {
      const sourceConfig = req.body?.sourceConfig ?? {};
      const shopName = String(sourceConfig.shopName || '').trim();
      const accessToken = String(sourceConfig.accessToken || '').trim();
 
      if (!shopName || !accessToken) {
        res.status(400).json({ success: false, error: 'shopName and accessToken are required' });
        return;
      }
 
      // Prefer the rotated token from `shopify_store` over the frozen
      // `source_config.accessToken` snapshot — offline tokens expire hourly, so
      // the snapshot 401s on any import older than an hour and the panel shows
      // "Request failed with status code 401" the moment the tab is opened,
      // with no change made. Mirrors `shopifySourceAdapter.fetch`.
      const liveToken = await resolveLiveShopifyToken(shopName);
      const client = new ShopifyGraphQLClient({
        shopName,
        accessToken: liveToken?.accessToken ?? accessToken,
        refreshAccessToken: liveToken
          ? async () => (await resolveLiveShopifyToken(shopName))?.accessToken ?? null
          : undefined,
      });
      const capabilities = await fetchShopifyCapabilities(client);
      const summary = await fetchShopSummary(client, capabilities);
 
      const opts = resolveShopifyPullOptions(sourceConfig);
      const columns = projectShopifyColumns({
        opts,
        locations: summary.locations,
        metafieldDefinitions: summary.metafieldDefinitions,
        optionNames: summary.productOptionNames,
        presentmentCurrencies: summary.enabledPresentmentCurrencies,
      });
 
      const dataTypeScopes = evaluateDataTypeScopes(capabilities.grantedScopes);
      const missing = missingScopesForDataTypes(opts.dataTypes, capabilities.grantedScopes);

      // Counted against this store's real scopes: a shop without read_inventory
      // never gets the inventoryLevels connection, so counting it would raise a
      // limit warning the store could not actually hit.
      const connections = countShopifyConnections(opts, capabilities);
      const connectionCosts = {
        meta: describeConnectionCost('meta', capabilities),
        collections: describeConnectionCost('collections', capabilities),
        collections_meta: describeConnectionCost('collections_meta', capabilities),
        inventory_level: describeConnectionCost('inventory_level', capabilities),
        inventory_item: describeConnectionCost('inventory_item', capabilities),
        includePresentmentPrices: describeConnectionCost('includePresentmentPrices', capabilities),
      };
 
      res.json({
        success: true,
        data: {
          shopName: summary.shopName,
          shopDomain: summary.shopDomain,
          currencyCode: summary.currencyCode,
          enabledPresentmentCurrencies: summary.enabledPresentmentCurrencies,
          productCount: summary.productCount,
          locations: summary.locations,
          metafieldDefinitions: summary.metafieldDefinitions,
          productOptionNames: summary.productOptionNames,
          grantedScopes: summary.grantedScopes,
          canReadProducts: summary.canReadProducts,
          canReadInventory: summary.canReadInventory,
          canReadLocations: summary.canReadLocations,
          deniedFields: summary.deniedFields,
          dataTypeScopes,
          missingScopes: Array.from(new Set(missing.flatMap(m => m.missingScopes))).sort(),
          scopeError: missing.length > 0 ? describeMissingScopes(missing) : null,
          columns,
          connections,
          connectionCosts,
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to reach Shopify';
      // 200 with success:false — a bad token or a missing scope is a normal
      // panel state, not a server fault, and the client renders it inline.
      res.json({ success: false, error: message });
    }
  }
 


  async getExportFilter(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const filter = await feedExportsService.getExportFilter(exportId);
      res.json({ success: true, data: { filter } });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }
 
  async saveExportFilter(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const { filter } = req.body;
      await feedExportsService.saveExportFilter(exportId, filter ?? null);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }






  // ─── Per-row schedules (§9.1 / §9.3) ─────────────────────────────────────────

  async upsertImportSchedule(req: Request, res: Response): Promise<void> {
    try {
      const importId = Number(req.params.importId);
      await feedImportsService.upsertImportSchedule(importId, req.body, (req as any).user?.id);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async setImportEnabled(req: Request, res: Response): Promise<void> {
    try {
      const importId = Number(req.params.importId);
      await feedImportsService.setImportEnabled(importId, !!req.body.isEnabled, (req as any).user?.id);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async upsertExportSchedule(req: Request, res: Response): Promise<void> {
    try {
      const exportId = Number(req.params.exportId);
      await feedExportsService.upsertExportSchedule(exportId, req.body, (req as any).user?.id);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async setExportEnabled(req: Request, res: Response): Promise<void> {
    try {
      const exportId = Number(req.params.exportId);
      await feedExportsService.setExportEnabled(exportId, !!req.body.isEnabled, (req as any).user?.id);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportFreshness(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedExportsService.getExportFreshness(Number(req.params.exportId));
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Manual triggers (§6) — enqueue, never execute inline ────────────────────




  /**
   * Queue a rebuild of the data view. Returns as soon as the run row exists —
   * the merge itself happens on the worker under Cloud Tasks.
   *
   * This used to run the merge inline and hold the HTTP connection open for its
   * duration, which meant a large collection either blew the 60s lock wait or
   * timed out in the browser, and a rebuild that actually succeeded could still
   * look failed. The run id returned here is what the Runs tab polls.
   */
  async materializeDataView(req: Request, res: Response): Promise<void> {
    const collectionId = Number(req.params.collectionId);
    if (isNaN(collectionId)) {
      res.status(400).json({ success: false, error: 'Valid collectionId required' });
      return;
    }

    try {
      const result = await manualTriggerService.triggerMaterialize(collectionId, (req as any).user?.id);
      res.status(202).json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Materialize runs (read side) ─────────────────────────────────────────

  async getMaterializeRuns(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = Number(req.params.collectionId);
      const runs = await feedRunsService.getMaterializeRuns(collectionId, {
        status: req.query.status as string | undefined,
        triggeredBy: req.query.triggeredBy as string | undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json({ success: true, data: runs });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getMaterializeRunDetail(req: Request, res: Response): Promise<void> {
    try {
      const run = await feedRunsService.getMaterializeRunDetail(String(req.params.runId));
      if (!run) {
        res.status(404).json({ success: false, error: 'Run not found' });
        return;
      }
      res.json({ success: true, data: run });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async triggerImportRun(req: Request, res: Response): Promise<void> {
    try {
      const importId = Number(req.params.importId);
      const triggeredBy = req.body?.forceFull ? 'manual_force_full' : 'manual';
      const result = await manualTriggerService.triggerImport(importId, triggeredBy, (req as any).user?.id);
      if (!result.enqueued) {
        res.status(result.reason === 'not_found' ? 404 : 409).json({ success: false, error: result.reason, data: result });
        return;
      }
      res.json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async triggerExportRun(req: Request, res: Response): Promise<void> {
    try {
      const exportId = Number(req.params.exportId);
      const mode = req.body?.mode as 'run' | 'test' | 'test_full' | 'force_full' | undefined;
      // 'test_full' is still a manual_test run (nothing is pushed); it differs
      // only in previewing the whole feed instead of the delta, which rides on
      // push_mode so no triggered_by enum value has to be added.
      const triggeredBy = mode === 'test' || mode === 'test_full' ? 'manual_test'
        : mode === 'force_full' ? 'manual_force_full'
        : 'manual';

      // "Download feed" picks the file's format; absent = the export's own.
      let feedFormat: FeedDownloadFormat | undefined;
      if (mode === 'test_full' && req.body?.format !== undefined) {
        feedFormat = req.body.format as FeedDownloadFormat;
        if (!FEED_DOWNLOAD_FORMATS.includes(feedFormat)) {
          res.status(400).json({ success: false, error: `Unknown feed format: ${req.body.format}` });
          return;
        }
        const exportRow = await feedExportsService.getExport(exportId);
        const problem = exportRow && feedDownloadFormatProblem(
          exportRow.destination, parseDestinationConfig(exportRow.destination_config), feedFormat
        );
        if (problem) {
          res.status(400).json({ success: false, error: problem });
          return;
        }
      }

      const result = await manualTriggerService.triggerExport(
        exportId,
        triggeredBy,
        (req as any).user?.id,
        mode === 'test_full',
        feedFormat
      );
      if (!result.enqueued) {
        res.status(result.reason === 'not_found' ? 404 : 409).json({ success: false, error: result.reason, data: result });
        return;
      }
      res.json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async triggerAllImports(req: Request, res: Response): Promise<void> {
    try {
      const data = await manualTriggerService.triggerAllImports(Number(req.params.collectionId), (req as any).user?.id);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async triggerAllExports(req: Request, res: Response): Promise<void> {
    try {
      const data = await manualTriggerService.triggerAllExports(Number(req.params.collectionId), (req as any).user?.id);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Runs tab (§9.5) ─────────────────────────────────────────────────────────

  async getImportRuns(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedRunsService.getImportRuns(Number(req.params.collectionId), {
        status: req.query.status as string | undefined,
        triggeredBy: req.query.triggeredBy as string | undefined,
        rowId: req.query.importId ? Number(req.query.importId) : undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportRuns(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedRunsService.getExportRuns(Number(req.params.collectionId), {
        status: req.query.status as string | undefined,
        triggeredBy: req.query.triggeredBy as string | undefined,
        rowId: req.query.exportId ? Number(req.query.exportId) : undefined,
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getImportRunDetail(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedRunsService.getImportRunDetail(String(req.params.runId));
      if (!data) { res.status(404).json({ success: false, error: 'Run not found' }); return; }
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportRunDetail(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedRunsService.getExportRunDetail(String(req.params.runId));
      if (!data) { res.status(404).json({ success: false, error: 'Run not found' }); return; }
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** Test-run preview download (§6 manual_test): proxies the stored JSON. */
  async downloadTestRunPreview(req: Request, res: Response): Promise<void> {
  try {
    const runId = String(req.params.runId);
    const format = (req.query.format as 'json' | 'csv' | 'tsv') || 'json';
    const previewPath = await feedRunsService.getTestRunPreviewPath(runId);
    if (!previewPath) {
      res.status(404).json({ success: false, error: 'No preview for this run' });
      return;
    }

    // Resolve the stored JSON to a readable local path.
    let jsonPath: string;
    let cleanupTemp = false;
    if (env.NODE_ENV === 'production') {
      jsonPath = path.join(os.tmpdir(), `feed-preview-${runId}.json`);
      await storageService.downloadFile(previewPath, jsonPath);
      cleanupTemp = true;
    } else {
      jsonPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', previewPath);
      if (!fs.existsSync(jsonPath)) {
        res.status(404).json({ success: false, error: 'Preview file not found' });
        return;
      }
    }

    if (format === 'json') {
      res.download(jsonPath, `test-run-${runId}.json`, () => {
        if (cleanupTemp) { try { fs.unlinkSync(jsonPath); } catch { /* best-effort */ } }
      });
      return;
    }

    try {
      const payload = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const upserts: Array<{
        unifiedRowKey: string;
        payload: Record<string, any>;
        renderedPayload?: Record<string, any>;
      }> = payload.upserts || [];

      const attributeMappingConfig = await feedExportsService.getAttributeMappingConfig(Number(payload.exportId));

      // Prefer the payload the run actually rendered — it IS what the
      // destination would receive, coercions, offerId and feed label included.
      // Previews written before rendering moved into the pipeline have no
      // renderedPayload, so fall back to re-deriving it from the mapping.
      let rows: Record<string, any>[];
      if (upserts.some(u => u.renderedPayload)) {
        rows = upserts
          .filter(u => u.renderedPayload)
          .map(u => flattenRenderedPayload(u.renderedPayload!));
      } else {
        rows = applyAttributeMapping(
          upserts.map(u => u.payload),
          attributeMappingConfig.mappings,
          attributeMappingConfig.productDetails
        );
      }

      // Derived from config rather than from the rows, so it holds for either
      // branch above — including a run that planned nothing, where `upserts` is
      // empty, `.some()` is false, and the legacy branch is taken regardless.
      // renderedFeedHeaders always seeds offerId/contentLanguage/feedLabel, so
      // a zero-row preview downloads as the real wire header set instead of the
      // bare gmcField list, and can no longer be a 0-byte file when the export
      // maps productDetails only.
      const previewExport = await feedExportsService.getExport(Number(payload.exportId));
      const previewAdapter = previewExport ? getDestinationAdapter(previewExport.destination) : null;
      const fallbackHeaders = previewAdapter?.delimitedHeaders
        ? previewAdapter.delimitedHeaders(parseDestinationConfig(previewExport!.destination_config))
        : renderedFeedHeaders(attributeMappingConfig.mappings, attributeMappingConfig.productDetails);

      const delimiter = format === 'tsv' ? '\t' : ',';
      const contentType = format === 'tsv' ? 'text/tab-separated-values' : 'text/csv';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="test-run-${runId}.${format}"`);
      const wrap = previewExport?.destination === 'file'
        ? normalizeFileConfig(parseDestinationConfig(previewExport.destination_config))
        : {};
      res.send(serializeDelimited(rows, delimiter, fallbackHeaders, wrap));
    } finally {
      if (cleanupTemp) { try { fs.unlinkSync(jsonPath); } catch { /* best-effort */ } }
    }
  } catch (e) {
    res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
  }
}

  /**
   * A full test run's feed file — what "Download feed" hands the user. The run
   * rendered it on the worker, so this only points the browser at storage
   * (production) or sends the local copy (dev).
   */
  async downloadTestRunFeedFile(req: Request, res: Response): Promise<void> {
    try {
      const run = await feedRunsService.getExportRunDetail(String(req.params.runId));
      const file = run?.metrics?.testRunFeedFile as TestRunFeedFile | undefined;
      if (!run || !file) {
        res.status(404).json({ success: false, error: 'No feed file for this run — start a new download.' });
        return;
      }
      const safeName = String(run.export_name || `export-${run.export_id}`).replace(/[^a-zA-Z0-9._-]+/g, '-');
      const filename = `${safeName}-feed.${file.format}`;

      if (env.NODE_ENV === 'production') {
        const url = await storageService.getSignedUrlForDownload(file.path, 30, {
          downloadFilename: filename,
          contentType: FEED_FILE_CONTENT_TYPES[file.format],
        });
        res.json({ success: true, url, filename });
        return;
      }
      const localPath = testRunFeedFileLocalPath(file.path);
      if (!fs.existsSync(localPath)) {
        res.status(404).json({ success: false, error: 'Feed file not found' });
        return;
      }
      res.download(localPath, filename);
    } catch (e) {
      log.error('FeedDataTool', 'Feed file download failed:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getCollectionHealth(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedRunsService.getCollectionHealth(Number(req.params.collectionId));
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Groups ───────────────────────────────────────────────────────────────────

  async getGroups(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedDataToolService.getGroups();
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async createGroup(req: Request, res: Response): Promise<void> {
    try {
      const { name } = req.body;
      if (!name) {
        res.status(400).json({ success: false, error: 'name required' });
        return;
      }
      const data = await feedDataToolService.createGroup(name);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async updateGroup(req: Request, res: Response): Promise<void> {
    try {
      const groupId = parseInt(req.params.groupId as string);
      if (isNaN(groupId)) {
        res.status(400).json({ success: false, error: 'Valid groupId required' });
        return;
      }
      const { name } = req.body;
      if (!name) {
        res.status(400).json({ success: false, error: 'name required' });
        return;
      }
      const data = await feedDataToolService.updateGroup(groupId, name);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async deleteGroup(req: Request, res: Response): Promise<void> {
    try {
      const groupId = parseInt(req.params.groupId as string);
      if (isNaN(groupId)) {
        res.status(400).json({ success: false, error: 'Valid groupId required' });
        return;
      }
      await feedDataToolService.deleteGroup(groupId);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Data Collections ─────────────────────────────────────────────────────────

  async getDataCollections(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedDataToolService.getDataCollections();
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getDataCollection(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getDataCollection(collectionId);
      if (!data) {
        res.status(404).json({ success: false, error: 'Data collection not found' });
        return;
      }
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async createDataCollection(req: Request, res: Response): Promise<void> {
    try {
      const { name, groupId } = req.body;
      if (!name) {
        res.status(400).json({ success: false, error: 'name required' });
        return;
      }
      const data = await feedDataToolService.createDataCollection(name, groupId ?? null);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async updateDataCollection(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { name, groupId } = req.body;
      if (!name) {
        res.status(400).json({ success: false, error: 'name required' });
        return;
      }
      const data = await feedDataToolService.updateDataCollection(collectionId, name, groupId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async deleteDataCollection(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      await feedDataToolService.deleteDataCollection(collectionId);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Activity Log & Stats ─────────────────────────────────────────────────────

  async getActivities(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const limit = parseInt(req.query.limit as string) || 20;
      const data = await feedDataToolService.getActivities(collectionId, limit);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getCollectionStats(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getCollectionStats(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async hasMainFeed(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const hasMain = await feedDataToolService.hasMainFeed(collectionId);
      res.json({ success: true, data: { hasMainFeed: hasMain } });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Imports ──────────────────────────────────────────────────────────────────

  async getImports(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getImportsWithRunHealth(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }


  


  async createImport(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }

      const userId = (req as any).user?.id;
      const { name, source, type, schedule, sourceConfig, rowHandling, concatDelimiter } = req.body;

      if (!name?.trim()) {
        res.status(400).json({ success: false, error: 'name required' });
        return;
      }

      const validSources = ['shopify', 'gmc', 'csv', 'sftp', 'google_sheets', 'url'];
      if (!validSources.includes(source)) {
        res.status(400).json({ success: false, error: `Invalid source. Must be one of: ${validSources.join(', ')}` });
        return;
      }

      const validTypes = ['data_feed', 'left_join', 'full_join', 'main', 'join'];
      if (!validTypes.includes(type)) {
        res.status(400).json({ success: false, error: `Invalid type. Must be one of: data_feed, left_join, full_join` });
        return;
      }
      const normalizedType = type === 'main' ? 'data_feed' : type === 'join' ? 'left_join' : type;

       const normalizedRowHandling = ['concatenate', 'expand'].includes(rowHandling) ? rowHandling : 'none';
      const normalizedDelimiter =
        typeof concatDelimiter === 'string' && concatDelimiter.length > 0 && concatDelimiter.length <= 8
          ? concatDelimiter
          : ',';

      let parsedSourceConfig: Record<string, any> | undefined;

      if (source === 'csv') {
        // For CSV imports, expect sourceConfig with generatedFileName and originalName
        // File was already uploaded via /file-upload endpoints
        if (!sourceConfig?.generatedFileName) {
          res.status(400).json({ success: false, error: 'File reference (generatedFileName) is required for CSV imports' });
          return;
        }

        // Store the file reference - stream.service will handle GCS/local resolution
        parsedSourceConfig = {
          generatedFileName: sourceConfig.generatedFileName,
          originalName: sourceConfig.originalName || sourceConfig.generatedFileName,
          fileType: sourceConfig.fileType || 'csv',
          // For backward compatibility, also store filePath for local dev
          filePath: env.NODE_ENV === 'development'
            ? path.join(env.UPLOADS_DIR, 'feed-data-tool', sourceConfig.generatedFileName)
            : null,
          rowSplit: sourceConfig.rowSplit,
        };
      } else if (sourceConfig) {
        // For other sources (shopify, gmc, sftp), parse sourceConfig normally
        if (typeof sourceConfig === 'string') {
          try {
            parsedSourceConfig = JSON.parse(sourceConfig);
          } catch (e) {
            res.status(400).json({ success: false, error: 'Invalid sourceConfig JSON' });
            return;
          }
        } else if (typeof sourceConfig === 'object' && sourceConfig !== null) {
          parsedSourceConfig = sourceConfig;
        }
      }

      const data = await feedDataToolService.createImport(
        collectionId,
        name,
        source,
        normalizedType,
        schedule || 'Manual',
        parsedSourceConfig,
        userId,
        normalizedRowHandling,
        normalizedDelimiter
      );

      res.json({ success: true, data });
    } catch (e) {
      if (e instanceof HostedUsernameConflictError) {
        res.status(409).json({ success: false, error: e.message });
        return;
      }
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async updateImport(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const { name, schedule, sourceConfig, type, rowHandling, concatDelimiter } = req.body;

      let normalizedType: string | undefined;
      if (type !== undefined) {
        const validTypes = ['data_feed', 'left_join', 'full_join', 'main', 'join'];
        if (!validTypes.includes(type)) {
          res.status(400).json({ success: false, error: `Invalid type. Must be one of: data_feed, left_join, full_join` });
          return;
        }
        normalizedType = type === 'main' ? 'data_feed' : type === 'join' ? 'left_join' : type;
      }

      let normalizedRowHandling: string | undefined;
      if (rowHandling !== undefined) {
        normalizedRowHandling = ['concatenate', 'expand'].includes(rowHandling) ? rowHandling : 'none';
      }

      let normalizedDelimiter: string | undefined;
      if (concatDelimiter !== undefined) {
        normalizedDelimiter =
          typeof concatDelimiter === 'string' && concatDelimiter.length > 0 && concatDelimiter.length <= 8
            ? concatDelimiter
            : ',';
      }

      const data = await feedDataToolService.updateImport(importId, {
        name,
        schedule,
        sourceConfig,
        type: normalizedType,
        rowHandling: normalizedRowHandling,
        concatDelimiter: normalizedDelimiter,
      });
      res.json({ success: true, data });
    } catch (e) {
      if (e instanceof HostedUsernameConflictError) {
        res.status(409).json({ success: false, error: e.message });
        return;
      }
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** Whether the client's file has arrived in a StatBid SFTP import's folder ("Check for file"). */
  async getHostedImportFile(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const row = await feedImportsService.getImport(importId);
      if (!row) {
        res.status(404).json({ success: false, error: 'Import not found' });
        return;
      }
      const cfg = (
        typeof row.source_config === 'string' ? JSON.parse(row.source_config) : row.source_config ?? {}
      ) as SftpSourceConfig;
      if (row.source !== 'sftp' || !isHostedSftpConfig(cfg)) {
        res.status(400).json({ success: false, error: 'This import does not read from StatBid SFTP' });
        return;
      }
      if (!env.HOSTED_SFTP_BUCKET) {
        res.status(503).json({ success: false, error: 'Hosted SFTP is not configured' });
        return;
      }
      // A copied import has its login cleared until it is saved.
      if (!IMPORT_USERNAME_RE.test(cfg.sftpUser ?? '') || validateHostedFileName(cfg.sftpPath)) {
        res.status(400).json({ success: false, error: 'Save the import to activate its StatBid SFTP login first.' });
        return;
      }
      const stat = await statHostedImportFile(cfg);
      const data: HostedImportFileStatus = {
        objectPath: stat.objectPath,
        exists: stat.exists,
        size: stat.exists ? stat.size : null,
        updatedAt: stat.exists ? stat.updatedAt || null : null,
      };
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }






  async deleteImport(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const userId = (req as any).user?.id;
      const { dataCollectionId, name } = await feedDataToolService.deleteImport(importId, userId);
      
      await feedDataToolService.logActivity(
        dataCollectionId,
        'import_deleted',
        `Import "${name}" deleted`,
        { userId }
      );
      
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Feed Items ───────────────────────────────────────────────────────────────

  async getFeedItems(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const data = await feedDataToolService.getFeedItems(importId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getFeedItemsPreview(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const limit = parseInt(req.query.limit as string) || 50;
      const data = await feedDataToolService.getFeedItemsPreview(importId, limit);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /**
   * Download every staged row for an import as a JSON array.
   *
   * Written to the response page by page as the service yields them, so a
   * large feed never has to be held whole in memory or buffered into a single
   * JSON.stringify. The array brackets and separating commas are emitted here
   * because the service yields pages, not a document.
   */
  async downloadImportRows(req: Request, res: Response): Promise<void> {
    const importId = parseInt(req.params.importId as string);
    if (isNaN(importId)) {
      res.status(400).json({ success: false, error: 'Valid importId required' });
      return;
    }

    try {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="import-${importId}-rows.json"`
      );

      res.write('[');
      let wroteAny = false;
      for await (const page of feedImportsService.streamStagedRows(importId)) {
        for (const row of page) {
          res.write(wroteAny ? ',\n' : '\n');
          res.write(JSON.stringify(row));
          wroteAny = true;
        }
      }
      res.end(wroteAny ? '\n]\n' : ']\n');
    } catch (e) {
      log.error('feed-data-tool', 'Failed to stream staged rows:', e);
      // Headers are already out by the time rows start flowing, so a mid-stream
      // failure can only be signalled by tearing the connection down — a
      // truncated file the browser reports as failed, rather than a silently
      // short one that looks complete.
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.status(500).json({
        success: false,
        error: e instanceof Error ? e.message : 'Error',
      });
    }
  }

  /**
   * Download the file an import was created from.
   *
   * Where signing is available the response is JSON carrying a signed GCS URL,
   * so the bytes never round-trip through the server. Otherwise the file is
   * sent directly — from local disk, or pulled from the bucket to a temp file
   * first, the same way the CSV source reads an import's input. The client
   * branches on the response content type.
   */
  async downloadImportSourceFile(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }

      const ref = await feedImportsService.getSourceFileRef(importId);

      if (ref.kind === 'unsupported') {
        res.status(400).json({ success: false, error: ref.reason });
        return;
      }
      if (ref.kind === 'missing') {
        res.status(404).json({ success: false, error: ref.reason });
        return;
      }
      if (ref.kind === 'gcs-url') {
        res.json({ success: true, data: { signedUrl: ref.signedUrl, fileName: ref.downloadName } });
        return;
      }

      if (ref.kind === 'local') {
        res.download(ref.filePath, ref.downloadName, err => {
          if (err && !res.headersSent) {
            log.error('feed-data-tool', 'Failed to send source file:', err);
            res.status(500).json({ success: false, error: 'Failed to read source file' });
          }
        });
        return;
      }

      // Pulled to a temp file rather than buffered, since an upload can be
      // large; removed once the response is done either way.
      const tempPath = path.join(
        os.tmpdir(),
        'argos-feed-data-tool',
        `${Date.now()}-${path.basename(ref.objectName)}`
      );
      fs.mkdirSync(path.dirname(tempPath), { recursive: true });
      await storageService.downloadFile(ref.objectName, tempPath);

      res.download(tempPath, ref.downloadName, err => {
        try {
          fs.unlinkSync(tempPath);
        } catch (cleanupError) {
          log.error('feed-data-tool', 'Failed to clean up temp source file:', cleanupError);
        }
        if (err && !res.headersSent) {
          log.error('feed-data-tool', 'Failed to send source file:', err);
          res.status(500).json({ success: false, error: 'Failed to read source file' });
        }
      });
    } catch (e) {
      log.error('feed-data-tool', 'Failed to resolve source file:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getImportColumns(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const data = await feedDataToolService.getImportColumns(importId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async retryDiscovery(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
      const result = await feedDataToolService.retryDiscovery(importId);
      res.json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Data View ────────────────────────────────────────────────────────────────

  async getDataViewConfig(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getDataViewConfig(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async saveDataViewConfig(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { config } = req.body;
      if (!config) {
        res.status(400).json({ success: false, error: 'config required' });
        return;
      }
      await feedDataToolService.saveDataViewConfig(collectionId, config);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getMergedDataView(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const limit = parseInt(req.query.limit as string) || 100;
      const data = await feedDataToolService.getMergedDataView(collectionId, limit);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }



  // ─── Transformers ─────────────────────────────────────────────────────────────

  async getTransformers(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getTransformers(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getTransformer(req: Request, res: Response): Promise<void> {
    try {
      const transformerId = parseInt(req.params.transformerId as string);
      if (isNaN(transformerId)) {
        res.status(400).json({ success: false, error: 'Valid transformerId required' });
        return;
      }
      const data = await feedDataToolService.getTransformer(transformerId);
      if (!data) {
        res.status(404).json({ success: false, error: 'Transformer not found' });
        return;
      }
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }


  async createTransformer(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { name, condition, actionConfig, actionConfigs, exportScope, exportIds, isEnabled, sortOrder } = req.body;
      if (!condition || !actionConfig) {
        res.status(400).json({ success: false, error: 'condition and actionConfig required' });
        return;
      }
      // exportScope: 'all' | number[]. Legacy clients send exportIds where
      // [] meant "all exports" — map that here until the frontend is updated.
      const scope =
        exportScope ??
        (Array.isArray(exportIds) && exportIds.length > 0 ? exportIds : 'all');

      const userId = (req as any).user?.id;
      const data = await feedDataToolService.createTransformer(collectionId, {
        name,
        condition,
        actionConfig,
        actionConfigs,
        exportScope: scope,
        isEnabled,
        sortOrder,
      }, userId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }
 
  async updateTransformer(req: Request, res: Response): Promise<void> {
    try {
      const transformerId = parseInt(req.params.transformerId as string);
      if (isNaN(transformerId)) {
        res.status(400).json({ success: false, error: 'Valid transformerId required' });
        return;
      }
      const { name, condition, actionConfig, actionConfigs, exportScope, exportIds, isEnabled, sortOrder } = req.body;
      const userId = (req as any).user?.id;

      // On update, undefined means "leave the scope unchanged". Only map the
      // legacy exportIds field when the client actually sent it.
      let scope = exportScope;
      if (scope === undefined && exportIds !== undefined) {
        scope = Array.isArray(exportIds) && exportIds.length > 0 ? exportIds : 'all';
      }

      const data = await feedDataToolService.updateTransformer(transformerId, {
        name,
        condition,
        actionConfig,
        actionConfigs,
        exportScope: scope,
        isEnabled,
        sortOrder,
      }, userId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }



  
  async deleteTransformer(req: Request, res: Response): Promise<void> {
    try {
      const transformerId = parseInt(req.params.transformerId as string);
      if (isNaN(transformerId)) {
        res.status(400).json({ success: false, error: 'Valid transformerId required' });
        return;
      }
      const userId = (req as any).user?.id;
      const result = await feedDataToolService.deleteTransformer(transformerId, userId);
      res.json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async toggleTransformer(req: Request, res: Response): Promise<void> {
    try {
      const transformerId = parseInt(req.params.transformerId as string);
      if (isNaN(transformerId)) {
        res.status(400).json({ success: false, error: 'Valid transformerId required' });
        return;
      }
      const { isEnabled } = req.body;
      if (typeof isEnabled !== 'boolean') {
        res.status(400).json({ success: false, error: 'isEnabled boolean required' });
        return;
      }
      const userId = (req as any).user?.id;
      const data = await feedDataToolService.toggleTransformer(transformerId, isEnabled, userId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async reorderTransformers(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { transformerIds } = req.body;
      if (!Array.isArray(transformerIds)) {
        res.status(400).json({ success: false, error: 'transformerIds array required' });
        return;
      }
      await feedDataToolService.reorderTransformers(collectionId, transformerIds);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Bulk transformer operations (spreadsheet import, multi-select) ─────────

  /** POST body { transformers: BulkTransformerInput[] } — create-or-update by id. */
  async bulkUpsertTransformers(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { transformers } = req.body;
      if (!Array.isArray(transformers)) {
        res.status(400).json({ success: false, error: 'transformers array required' });
        return;
      }
      if (transformers.length === 0) {
        res.json({ success: true, data: { created: 0, updated: 0, errors: [] } });
        return;
      }

      const userId = (req as any).user?.id;
      const result = await feedTransformersService.bulkUpsertTransformers(
        collectionId,
        transformers,
        userId
      );

      // Validation failures are the file's problem, not the server's — 400 so
      // the client renders them against the offending rows.
      if (result.errors.length > 0) {
        res.status(400).json({ success: false, error: 'Some rows are invalid', data: result });
        return;
      }
      res.json({ success: true, data: result });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** PUT body { transformerIds: number[], isEnabled: boolean }. */
  async bulkToggleTransformers(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { transformerIds, isEnabled } = req.body;
      if (!Array.isArray(transformerIds)) {
        res.status(400).json({ success: false, error: 'transformerIds array required' });
        return;
      }
      if (typeof isEnabled !== 'boolean') {
        res.status(400).json({ success: false, error: 'isEnabled boolean required' });
        return;
      }

      const userId = (req as any).user?.id;
      const affected = await feedTransformersService.bulkToggleTransformers(
        collectionId,
        transformerIds,
        isEnabled,
        userId
      );
      res.json({ success: true, data: { affected } });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** POST body { transformerIds: number[] } — hard-deletes the selected rules. */
  async bulkDeleteTransformers(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { transformerIds } = req.body;
      if (!Array.isArray(transformerIds)) {
        res.status(400).json({ success: false, error: 'transformerIds array required' });
        return;
      }
      if (transformerIds.length === 0) {
        res.json({ success: true, data: { affected: 0 } });
        return;
      }

      const userId = (req as any).user?.id;
      const affected = await feedTransformersService.bulkDeleteTransformers(
        collectionId,
        transformerIds,
        userId
      );
      res.json({ success: true, data: { affected } });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getAvailableFields(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getAvailableFieldsForCollection(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getFieldExecutionOrder(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getFieldExecutionOrder(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /**
   * Field references in this collection's rules that cannot resolve to a
   * value. Read-only and advisory — nothing here blocks a save or a run.
   */
  async getTransformerReferenceIssues(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedDataToolService.getTransformerReferenceIssues(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async saveFieldExecutionOrder(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { fieldOrder } = req.body;
      if (!Array.isArray(fieldOrder)) {
        res.status(400).json({ success: false, error: 'fieldOrder array required' });
        return;
      }

      const malformed = fieldOrder.some(
        (f) =>
          !f ||
          typeof f.fieldName !== 'string' ||
          f.fieldName.trim() === '' ||
          !Number.isFinite(Number(f.executionOrder))
      );
      if (malformed) {
        res.status(400).json({
          success: false,
          error: 'Each fieldOrder entry needs a non-empty fieldName and a numeric executionOrder',
        });
        return;
      }

      await feedDataToolService.saveFieldExecutionOrder(collectionId, fieldOrder);
      res.json({ success: true });
    } catch (e) {
      // The driver's own text (e.g. "Duplicate entry '67-sku' for key ...") used
      // to reach the modal verbatim, which nobody outside the team could act on.
      log.error('FeedDataTool', 'Failed to save field execution order:', e);
      res.status(500).json({ success: false, error: 'Could not save the field execution order' });
    }
  }


  // ─── Transformer scope (§9.2) ────────────────────────────────────────────────

  async updateTransformerExportScope(req: Request, res: Response): Promise<void> {
    try {
      const transformerId = Number(req.params.transformerId);
      await feedTransformersService.updateExportScope(transformerId, req.body.scope, (req as any).user?.id);
      res.json({ success: true });
    } catch (e) {
      res.status(400).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }



 
async downloadDataView(req: Request, res: Response) {
  const collectionId = parseInt(req.params.collectionId as string, 10);
  const type = (req.query.type as 'original' | 'transformed') || 'transformed';
  const format = (req.query.format as 'json' | 'csv' | 'tsv') || 'csv';
  const exportId = req.query.exportId ? Number(req.query.exportId) : undefined;
 
  const base = `data-view-${type}-${collectionId}`;
  const tmpPath = path.join(os.tmpdir(), `${base}-${uuidv4()}.${format}`);
 
  const contentTypeFor = (fmt: 'json' | 'csv' | 'tsv'): string =>
    fmt === 'tsv' ? 'text/tab-separated-values'
    : fmt === 'csv' ? 'text/csv'
    : 'application/json';
 
  // Strip the internal import_<id>_ prefix so output columns read like the table
  // (e.g. custom_label_0). Mirrors the client's formatColumnHeader.
  const cleanRow = (row: Record<string, any>): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(row)) {
      if (k === '__excluded_by_transformer') continue;
      out[k.replace(/^import_\d+_/, '')] = v;
    }
    return out;
  };
 
  try {
    const delimiter = format === 'tsv' ? '\t' : ',';
 
    const it = feedDataViewService
      .streamDataViewForDownload(collectionId, type, exportId)[Symbol.asyncIterator]();
 
    const ws = fs.createWriteStream(tmpPath, { encoding: 'utf8' });
    // Backpressure-aware write so a huge file never balloons the write buffer.
    const writeChunk = async (chunk: string): Promise<void> => {
      if (!ws.write(chunk)) {
        await new Promise<void>(resolve => ws.once('drain', () => resolve()));
      }
    };
 
    if (format === 'json') {
      await writeChunk('[');
      let first = true;
      let step = await it.next();
      while (!step.done) {
        await writeChunk((first ? '' : ',') + JSON.stringify(cleanRow(step.value)));
        first = false;
        step = await it.next();
      }
      await writeChunk(']');
    } else {
      // Header = union of column keys, sampled from the first batch (bounded;
      // materialized rows share a mapping so the first batch is the full set in
      // practice). Rows and header both use the clean table names.
      const SAMPLE = 2000;
      const keySet = new Set<string>();
      const buffered: Record<string, any>[] = [];
      let step = await it.next();
      while (!step.done && buffered.length < SAMPLE) {
        const cleaned = cleanRow(step.value);
        for (const k of Object.keys(cleaned)) keySet.add(k);
        buffered.push(cleaned);
        step = await it.next();
      }
      const header = Array.from(keySet);
 
      await writeChunk(header.map(h => escapeDelimitedCell(h, delimiter)).join(delimiter));
 
      const writeRow = async (row: Record<string, any>): Promise<void> => {
        await writeChunk('\n' + header.map(h => escapeDelimitedCell(row[h], delimiter)).join(delimiter));
      };
 
      for (const b of buffered) await writeRow(b);
      while (!step.done) {
        await writeRow(cleanRow(step.value));
        step = await it.next();
      }
    }
 
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.end(() => resolve());
    });
 
    const downloadName = `${base}.${format}`;
 
    // ── Deliver ──────────────────────────────────────────────────────────────
    if (env.NODE_ENV === 'production') {
      const gcsPath = `feed-data-tool/downloads/${base}-${uuidv4()}.${format}`;
      await storageService.uploadFile(tmpPath, gcsPath);
      try { fs.unlinkSync(tmpPath); } catch { /* best-effort cleanup */ }
 
      const url = await storageService.getSignedUrlForDownload(gcsPath, 30, {
        downloadFilename: downloadName,
        contentType: contentTypeFor(format),
      });
 
      res.json({ success: true, url, filename: downloadName });
      return;
    }
 
    res.download(tmpPath, downloadName, () => {
      try { fs.unlinkSync(tmpPath); } catch { /* best-effort cleanup */ }
    });
  } catch (error) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* best-effort */ }
    log.error('feed-data-tool', 'Error downloading data view:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to download data view',
    });
  }
  return;
}
 






  async checkTransformations(req: Request, res: Response) {
    try {
      const collectionId = parseInt(req.params.collectionId as string, 10);
      const hasTransformations = await feedDataToolService.hasTransformations(collectionId);
  
      res.json({
        success: true,
        data: { hasTransformations }
      });
    } catch (error) {
      log.error('feed-data-tool', 'Error checking transformations:', error);
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to check transformations'
      });
    }
  }

  async getFieldMapping(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }

      const data = await fieldMappingService.getFieldMappingResponse(importId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async saveFieldMapping(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }

      const { mappings } = req.body;
      if (!Array.isArray(mappings)) {
        res.status(400).json({ success: false, error: 'mappings array required' });
        return;
      }

      // Normalize before persisting: this goes straight into the field_mapping
      // JSON blob, and `excluded` now decides whether a field reaches the
      // collection at all, so only the known keys are kept.
      const sanitized: FieldMapping[] = [];
      for (const entry of mappings) {
        if (!entry || typeof entry !== 'object') continue;
        if (typeof entry.sourceField !== 'string' || entry.sourceField.length === 0) continue;

        sanitized.push({
          sourceField: entry.sourceField,
          internalField: typeof entry.internalField === 'string' ? entry.internalField.trim() : '',
          excluded: entry.excluded === true,
        });
      }

      await fieldMappingService.saveFieldMapping(importId, sanitized);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }



/**
 * Get paginated data view rows
 * GET /api/dev-tools/feed-data-tool/collections/:collectionId/data-view/paginated
 */

async getPaginatedDataView(req: Request, res: Response): Promise<void> {
  try {
    const collectionIdParam = req.params.collectionId;
    if (!collectionIdParam) {
      res.status(400).json({ success: false, error: 'Collection ID is required' });
      return;
    }
    
    const collectionId = parseInt(collectionIdParam, 10);
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = Math.min(parseInt(req.query.pageSize as string) || 100, 1000);
    const previewExportId = req.query.exportId ? Number(req.query.exportId) : undefined;
    const globalSearch = typeof req.query.search === 'string' ? req.query.search : '';

    // Sorts arrive as a JSON array so the table can hold more than one key.
    let sorts: DataViewSort[] = [];
    if (req.query.sorts) {
      try {
        const parsed = JSON.parse(req.query.sorts as string);
        if (Array.isArray(parsed)) {
          sorts = parsed
            .filter((s): s is DataViewSort => !!s && typeof s.column === 'string')
            .slice(0, DATA_VIEW_MAX_SORTS)
            .map(s => ({ column: s.column, direction: s.direction === 'desc' ? 'desc' : 'asc' }));
        }
      } catch {
        sorts = [];
      }
    }

    let filters: DataViewColumnFilters | undefined;
    if (req.query.filters) {
      try {
        filters = JSON.parse(req.query.filters as string);
      } catch {
        filters = undefined;
      }
    }
    
    if (isNaN(collectionId)) {
      res.status(400).json({ success: false, error: 'Invalid collection ID' });
      return;
    }
    
    const result = await feedDataViewService.getDataViewRowsPaginated(
      collectionId,
      page,
      pageSize,
      sorts,
      filters,
      globalSearch,
      previewExportId
    );
    
    res.json({
      success: true,
      data: result.rows,
      pagination: {
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        totalPages: result.totalPages,
      },
      mergeReport: result.mergeReport,
      excludedOnPage: result.excludedOnPage,
      previewExportId: previewExportId ?? null,
    });
  } catch (error) {
    log.error('feed-data-tool', 'Error fetching paginated data view:', error);
    res.status(500).json({ 
      success: false, 
      error: error instanceof Error ? error.message : 'Failed to fetch data view' 
    });
  }
}

  /**
   * GET /collections/:collectionId/data-view/column-stats
   *
   * Fill rate, cardinality and numeric range per column, over the whole
   * collection rather than the current page — the point is to answer "which
   * fields are empty?" without paging through the feed.
   */
async getDataViewColumnStats(req: Request, res: Response): Promise<void> {
  try {
    const collectionId = parseInt(req.params.collectionId as string, 10);
    if (isNaN(collectionId)) {
      res.status(400).json({ success: false, error: 'Valid collectionId required' });
      return;
    }
    const previewExportId = req.query.exportId ? Number(req.query.exportId) : undefined;

    const data = await feedDataViewStatsService.getColumnStats(collectionId, previewExportId);
    res.json({ success: true, data });
  } catch (error) {
    log.error('FeedDataTool', 'Column stats failed:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to compute column stats',
    });
  }
}

  /**
   * GET /collections/:collectionId/data-view/column-values
   *
   * Distinct values of one column with row counts, most frequent first — the
   * list behind the column values panel, where clicking a value filters to it.
   */
async getDataViewColumnValues(req: Request, res: Response): Promise<void> {
  try {
    const collectionId = parseInt(req.params.collectionId as string, 10);
    if (isNaN(collectionId)) {
      res.status(400).json({ success: false, error: 'Valid collectionId required' });
      return;
    }
    const column = typeof req.query.column === 'string' ? req.query.column : '';
    if (!column) {
      res.status(400).json({ success: false, error: 'column is required' });
      return;
    }

    const data = await feedDataViewStatsService.getColumnValues(collectionId, column, {
      search: typeof req.query.search === 'string' ? req.query.search : '',
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      previewExportId: req.query.exportId ? Number(req.query.exportId) : undefined,
    });
    res.json({ success: true, data });
  } catch (error) {
    log.error('FeedDataTool', 'Column values failed:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to load column values',
    });
  }
}

  /**
   * Get a single row with both original + transformed for side-by-side comparison
   
   */

async getRowComparison(req: Request, res: Response): Promise<void> {
  try {
    const collectionId = parseInt(req.params.collectionId as string);
    if (isNaN(collectionId)) {
      res.status(400).json({ success: false, error: 'Valid collectionId required' });
      return;
    }
    // The table sends the row's materialized id; rowIndex remains accepted so
    // the endpoint keeps working without one, but it only identifies the right
    // row while the table is unsorted and unfiltered.
    const materializedId = req.query.materializedId ? Number(req.query.materializedId) : undefined;
    const rowIndex = parseInt(req.query.rowIndex as string);
    if (materializedId === undefined && (isNaN(rowIndex) || rowIndex < 0)) {
      res.status(400).json({ success: false, error: 'materializedId or a 0-based rowIndex is required' });
      return;
    }
    if (materializedId !== undefined && !Number.isInteger(materializedId)) {
      res.status(400).json({ success: false, error: 'materializedId must be an integer' });
      return;
    }
    const exportId = req.query.exportId ? Number(req.query.exportId) : undefined;

    const data = await feedDataViewService.getRowComparison(
      collectionId,
      Number.isNaN(rowIndex) ? 0 : rowIndex,
      exportId,
      materializedId
    );
    if (!data) {
      res.status(404).json({ success: false, error: 'Row not found' });
      return;
    }
 
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
  }
}
 






  async getImport(req: Request, res: Response): Promise<void> {
    try {
      const importId = parseInt(req.params.importId as string);
      if (isNaN(importId)) {
        res.status(400).json({ success: false, error: 'Valid importId required' });
        return;
      }
  
      const data = await feedImportsService.getImport(importId);
      if (!data) {
        res.status(404).json({ success: false, error: 'Import not found' });
        return;
      }
  
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Google Sheets wizard support (§9.1) ─────────────────────────────────────

  async inspectGoogleSheet(req: Request, res: Response): Promise<void> {
    try {
      const data = await feedImportsService.inspectGoogleSheet(String(req.body?.sheetUrl ?? ''));
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async inspectUrl(req: Request, res: Response): Promise<void> {
    try {
      const { url, username, password } = req.body ?? {};
      const data = await feedImportsService.inspectUrl(String(url ?? ''), username, password);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async inspectSftp(req: Request, res: Response): Promise<void> {
    try {
      const { host, port, username, path, password } = req.body ?? {};
      const data = await feedImportsService.inspectSftp(
        String(host ?? ''),
        port ? Number(port) : undefined,
        String(username ?? ''),
        String(path ?? ''),
        String(password ?? '')
      );
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** Starting columns for a file export's mapping preset. */
  async getFileColumnPreset(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      const preset = String(req.query.preset ?? '') as FileMappingPreset;
      if (isNaN(collectionId) || !FILE_MAPPING_PRESETS.some(p => p.key === preset)) {
        res.status(400).json({ success: false, error: 'Valid collectionId and preset required' });
        return;
      }
      const availableFields = await feedDataToolService.getAvailableFieldsForCollection(collectionId);
      res.json({ success: true, data: seedFileColumns(preset, availableFields) });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** Connect to a file export destination and prove the folder is writable. */
  async testFileDestination(req: Request, res: Response): Promise<void> {
    try {
      const data = await testFileConnectionViaWorker(req.body as FileConnectionTestRequest);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Exports ────────────────────────────────────────────────────────────────

  async getExports(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await feedExportsService.getExports(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async createExport(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const { name, destination, destinationConfig } = req.body;
      if (!name || !destination || !destinationConfig) {
        res.status(400).json({ success: false, error: 'name, destination, and destinationConfig required' });
        return;
      }

      if (destination === 'file' && destinationConfig?.protocol === 'statbid_sftp') {
        try {
          await assertHostedUsernameAvailable(destinationConfig.username);
        } catch (e) {
          if (e instanceof HostedUsernameConflictError) {
            res.status(409).json({ success: false, error: e.message });
            return;
          }
          throw e;
        }
      }

      const userId = (req as any).user?.id;
      const data = await feedExportsService.createExport(collectionId, name, destination, destinationConfig, userId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  /** Duplicate an export (mapping, exclusions, schedule) into the same collection. */
  async copyExport(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const { name, destinationConfig } = req.body;
      if (!name || !destinationConfig) {
        res.status(400).json({ success: false, error: 'name and destinationConfig required' });
        return;
      }

      if (destinationConfig?.protocol === 'statbid_sftp') {
        try {
          await assertHostedUsernameAvailable(destinationConfig.username);
        } catch (e) {
          if (e instanceof HostedUsernameConflictError) {
            res.status(409).json({ success: false, error: e.message });
            return;
          }
          throw e;
        }
      }

      const userId = (req as any).user?.id;
      const data = await feedExportsService.copyExport(exportId, name, destinationConfig, userId);
      res.json({ success: true, data });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Error';
      res.status(message === 'Export not found' ? 404 : 500).json({ success: false, error: message });
    }
  }

  async updateExport(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const { name, destinationConfig } = req.body;

      if (destinationConfig?.protocol === 'statbid_sftp') {
        try {
          await assertHostedUsernameAvailable(destinationConfig.username, exportId);
        } catch (e) {
          if (e instanceof HostedUsernameConflictError) {
            res.status(409).json({ success: false, error: e.message });
            return;
          }
          throw e;
        }
      }

      const userId = (req as any).user?.id;
      const data = await feedExportsService.updateExport(exportId, { name, destinationConfig, updatedBy: userId });
      res.json({ success: true, data });
    } catch (e) {
      if (e instanceof ExportBusyError) {
        res.status(409).json({ success: false, error: e.message });
        return;
      }
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async deleteExport(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const userId = (req as any).user?.id;
      const { dataCollectionId, name } = await feedExportsService.deleteExport(exportId);

      await feedDataToolService.logActivity(
        dataCollectionId,
        'export_completed',
        `Export "${name}" deleted`,
        { userId }
      );

      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getAttributeMapping(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const { mappings, productDetails } = await feedExportsService.getAttributeMappingConfig(exportId);

      // Best-guess mapping derived from the collection's field names. Always
      // computed for a GMC export so the modal's Auto-Map button applies the
      // same engine, and used as the starting rows when nothing is mapped yet
      // — the user verifies assignments instead of building the whole table by
      // hand. Nothing is written here: `suggested` tells the UI the rows it is
      // showing are unsaved until the user saves.
      const exportRow = await feedExportsService.getExport(exportId);
      let suggestedMapping: AttributeMappingEntry[] = [];
      if (exportRow?.destination === 'gmc') {
        const availableFields = await feedDataToolService.getAvailableFieldsForCollection(
          exportRow.data_collection_id
        );
        suggestedMapping = suggestAttributeMapping(availableFields);
      }

      const suggested = mappings.length === 0 && productDetails.length === 0 && suggestedMapping.length > 0;
      const mapping = suggested ? suggestedMapping : mappings;

      res.json({
        success: true,
        data: {
          mapping,
          suggested,
          suggestedMapping,
          productDetails,
          gmcFields: GMC_PRODUCT_FIELDS,
          // Mappings already saved with a colliding destination field. The UI
          // blocks new ones, but existing rows and the free-text field can
          // still hold them, and only one of each collision is ever sent.
          duplicateGmcFields: feedExportsService.findDuplicateGmcFields(mapping),
        },
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async saveAttributeMapping(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId as string);
      if (isNaN(exportId)) {
        res.status(400).json({ success: false, error: 'Valid exportId required' });
        return;
      }
      const { mapping, productDetails } = req.body;
      if (!Array.isArray(mapping)) {
        res.status(400).json({ success: false, error: 'mapping array required' });
        return;
      }
      if (productDetails !== undefined && !Array.isArray(productDetails)) {
        res.status(400).json({ success: false, error: 'productDetails must be an array' });
        return;
      }
      await feedExportsService.saveAttributeMappingConfig(exportId, {
        mappings: mapping,
        productDetails: productDetails ?? [],
      });
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── Collection export / import ───────────────────────────────────────────────

  async exportCollection(req: Request, res: Response): Promise<void> {
    try {
      const collectionId = parseInt(req.params.collectionId as string);
      if (isNaN(collectionId)) {
        res.status(400).json({ success: false, error: 'Valid collectionId required' });
        return;
      }
      const data = await collectionTransferService.exportCollection(collectionId);
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async importCollection(req: Request, res: Response): Promise<void> {
    try {
      const { bundle, name, groupId } = req.body;
      if (!bundle || typeof bundle !== 'object') {
        res.status(400).json({ success: false, error: 'bundle required' });
        return;
      }
      const userId = (req as any).user?.id;
      const data = await collectionTransferService.importCollection(
        bundle,
        { name, groupId: groupId ?? null },
        userId
      );
      res.json({ success: true, data });
    } catch (e) {
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  // ─── GMC comparison ─────────────────────────────────────────────────────────
  //
  // Compares an export's rendered output against what Merchant Center is
  // currently serving. The export pipeline's own change detection compares
  // against a hash Argos stored at last push, which says nothing about drift in
  // GMC itself — this is the check against reality.

  async startExportComparison(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId ?? '', 10);
      if (!Number.isInteger(exportId)) {
        res.status(400).json({ success: false, error: 'Export ID is required' });
        return;
      }
      const userId = (req.user as { id?: number } | undefined)?.id;
      const result = await triggerExportComparison(exportId, userId);
      if (!result.ok) {
        res.status(400).json({ success: false, error: result.message, reason: result.reason });
        return;
      }
      res.json({
        success: true,
        data: { comparisonId: result.comparisonId, alreadyRunning: result.alreadyRunning ?? false },
      });
    } catch (e) {
      log.error('FeedDataTool', 'startExportComparison failed:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportComparisonStatus(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId ?? '', 10);
      if (!Number.isInteger(exportId)) {
        res.status(400).json({ success: false, error: 'Export ID is required' });
        return;
      }
      const data = await exportComparisonReadService.getStatus(exportId);
      res.json({ success: true, data });
    } catch (e) {
      log.error('FeedDataTool', 'getExportComparisonStatus failed:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportComparisonRows(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId ?? '', 10);
      if (!Number.isInteger(exportId)) {
        res.status(400).json({ success: false, error: 'Export ID is required' });
        return;
      }

      const comparisonId =
        (typeof req.query.comparisonId === 'string' && req.query.comparisonId) ||
        (await readLatestPointer(exportId));
      if (!comparisonId) {
        res.status(404).json({ success: false, error: 'No comparison has been run for this export yet.' });
        return;
      }

      const page = parseInt(req.query.page as string) || 1;
      const pageSize = Math.min(parseInt(req.query.pageSize as string) || 100, 1000);
      const search = typeof req.query.search === 'string' ? req.query.search : '';

      // Sorts and filters arrive as JSON, matching the data view's contract.
      let sorts: DataViewSort[] = [];
      if (req.query.sorts) {
        try {
          const parsed = JSON.parse(req.query.sorts as string);
          if (Array.isArray(parsed)) {
            sorts = parsed
              .filter((s): s is DataViewSort => !!s && typeof s.column === 'string')
              .slice(0, DATA_VIEW_MAX_SORTS);
          }
        } catch { /* a malformed sort is not worth failing the page over */ }
      }

      let filters: DataViewColumnFilters | undefined;
      if (req.query.filters) {
        try {
          const parsed = JSON.parse(req.query.filters as string);
          if (parsed && typeof parsed === 'object') filters = parsed as DataViewColumnFilters;
        } catch { /* same */ }
      }

      let statuses: ExportComparisonItemStatus[] | undefined;
      if (typeof req.query.statuses === 'string' && req.query.statuses.trim() !== '') {
        statuses = req.query.statuses.split(',').map(s => s.trim()) as ExportComparisonItemStatus[];
      }

      const data = await exportComparisonReadService.getPage(exportId, comparisonId, {
        page,
        pageSize,
        sorts,
        filters,
        search,
        statuses,
        excludeMinorOnly: req.query.excludeMinorOnly === 'true',
      });
      res.json({ success: true, data: { ...data, comparisonId } });
    } catch (e) {
      log.error('FeedDataTool', 'getExportComparisonRows failed:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async getExportComparisonItem(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId ?? '', 10);
      const itemId = req.params.itemId;
      if (!Number.isInteger(exportId) || !itemId) {
        res.status(400).json({ success: false, error: 'Export ID and item ID are required' });
        return;
      }
      const comparisonId =
        (typeof req.query.comparisonId === 'string' && req.query.comparisonId) ||
        (await readLatestPointer(exportId));
      if (!comparisonId) {
        res.status(404).json({ success: false, error: 'No comparison has been run for this export yet.' });
        return;
      }
      const data = await exportComparisonReadService.getItemDetail(
        exportId,
        comparisonId,
        decodeURIComponent(itemId)
      );
      if (!data) {
        res.status(404).json({ success: false, error: 'Item not found in this comparison.' });
        return;
      }
      res.json({ success: true, data });
    } catch (e) {
      log.error('FeedDataTool', 'getExportComparisonItem failed:', e);
      res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
    }
  }

  async downloadExportComparison(req: Request, res: Response): Promise<void> {
    try {
      const exportId = parseInt(req.params.exportId ?? '', 10);
      if (!Number.isInteger(exportId)) {
        res.status(400).json({ success: false, error: 'Export ID is required' });
        return;
      }
      const comparisonId =
        (typeof req.query.comparisonId === 'string' && req.query.comparisonId) ||
        (await readLatestPointer(exportId));
      if (!comparisonId) {
        res.status(404).json({ success: false, error: 'No comparison has been run for this export yet.' });
        return;
      }

      const format = req.query.format === 'tsv' ? 'tsv' : 'csv';
      const delimiter = format === 'tsv' ? '\t' : ',';
      res.setHeader('Content-Type', format === 'tsv' ? 'text/tab-separated-values' : 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="comparison-${exportId}-${comparisonId}.${format}"`
      );

      // Honour backpressure so a large diff cannot balloon in memory.
      const write = (chunk: string): Promise<void> =>
        res.write(chunk) ? Promise.resolve() : new Promise(resolve => res.once('drain', () => resolve()));

      await exportComparisonReadService.streamDelimited(exportId, comparisonId, delimiter, write);
      res.end();
    } catch (e) {
      log.error('FeedDataTool', 'downloadExportComparison failed:', e);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: e instanceof Error ? e.message : 'Error' });
      } else {
        res.end();
      }
    }
  }

}

export const feedDataToolController = new FeedDataToolController();