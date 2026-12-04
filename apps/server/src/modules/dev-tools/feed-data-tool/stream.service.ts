// apps/server/src/modules/dev-tools/feed-data-tool/stream.service.ts

import { Response } from 'express';
import axios, { AxiosResponse } from 'axios';
import env from '../../../config/env';
import type { MerchantApiProduct, SourceConfig } from '@argos/types';
import { listProducts } from '../../../services/merchant-api';
import { gmcProductToPayload } from './sources/gmc';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { feedImportsService, FeedImportRow } from './imports.service';
import { feedActivityService } from './activity.service';
import { parse } from 'csv-parse';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import { storageService } from '../../../services/storageService';
import { ShopifyGraphQLClient } from './shopify-graphql';
import {
  resolveShopifyPullOptions,
  buildBulkProductQuery,
  fetchCountryTaxRates,
  fetchShopifyCapabilities,
  missingScopesForDataTypes,
  describeMissingScopes,
} from './shopify-graphql';
import { runBulkQuery, streamBulkProducts } from './shopify-bulk';
import { flattenProductToVariantRows } from './shopify-flatten';
import { getSourceAdapter } from './sources/source-adapter';
// Ensure adapters self-register (mirrors pipelines/import-pipeline.service.ts).
import './sources/shopify';
import './sources/gmc';
import './sources/csv';
import './sources/google-sheets';
import './sources/url';
import './sources/sftp';
import { log } from '../../../utils/log';

const tempDir = path.join(os.tmpdir(), 'argos-feed-data-tool-stream');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

export class FeedStreamService {



  async streamAndPersistShopify(
    res: Response,
    importId: number,
    _dataTypesOverride?: string[],
    userId?: number
  ): Promise<void> {
    const startTime = Date.now();

    const importRecord = await feedImportsService.getImport(importId);
    if (!importRecord) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Import not found' })}\n\n`);
      res.end();
      return;
    }

    let sourceConfig: SourceConfig = {};
    try {
      if (importRecord.source_config) {
        sourceConfig = typeof importRecord.source_config === 'string'
          ? JSON.parse(importRecord.source_config)
          : (importRecord.source_config as unknown as SourceConfig);
      }
    } catch (parseError) {
      log.error('Shopify Import', 'Failed to parse source_config:', parseError);
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Failed to parse import configuration' })}\n\n`);
      res.end();
      return;
    }

    const shopName = sourceConfig.shopName || '';
    const accessToken = sourceConfig.accessToken || '';

    if (!shopName) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Shop name is not configured' })}\n\n`);
      res.end();
      return;
    }
    if (!accessToken) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Access token is not configured' })}\n\n`);
      res.end();
      return;
    }

  
    try {
      const opts = resolveShopifyPullOptions(sourceConfig);
      const client = new ShopifyGraphQLClient({ shopName, accessToken });
 
      const capabilities = await fetchShopifyCapabilities(client);
      const missingScopes = missingScopesForDataTypes(opts.dataTypes, capabilities.grantedScopes);
      if (missingScopes.length > 0) {
        res.write(`data: ${JSON.stringify({
          type: 'error',
          message: describeMissingScopes(missingScopes),
        })}\n\n`);
        res.end();
        return;
      }
 
      const runStartedAt = await feedImportsService.getDbNow();
 
      res.write(`data: ${JSON.stringify({
        type: 'progress',
        message: 'Full import — requesting catalog export from Shopify...',
      })}\n\n`);
 
      const taxRates = opts.taxRates.length > 0
        ? await fetchCountryTaxRates(client, opts.taxRates)
        : {};
 
      // Progress already streams to the browser, so a queue wait behind another
      // import on the same shop narrates itself here.
      const { url: resultUrl } = await runBulkQuery(
        client,
        buildBulkProductQuery(opts, capabilities),
        (m) => {
          res.write(`data: ${JSON.stringify({ type: 'progress', message: m })}\n\n`);
        }
      );

      let totalFetched = 0;

      if (resultUrl) {
        const MAX_INFLIGHT_WRITES = 3;
        const WRITE_BATCH = 500;
        const inflight = new Set<Promise<void>>();
        let batch: { external_id: string; data: object }[] = [];

        const flush = async () => {
          if (batch.length === 0) return;
          const items = batch;
          batch = [];
          while (inflight.size >= MAX_INFLIGHT_WRITES) {
            await Promise.race(inflight);
          }
          const writeP = feedImportsService
            .upsertFeedItemsByExternalId(importId, items)
            .finally(() => { inflight.delete(writeP); });
          inflight.add(writeP);
        };

        for await (const product of streamBulkProducts(client, resultUrl)) {
          for (const row of flattenProductToVariantRows(product, opts, taxRates)) {
            batch.push({ external_id: row.externalRowKey, data: row.payload });
            totalFetched++;
          }

          if (batch.length >= WRITE_BATCH) {
            const count = batch.length;
            await flush();
            res.write(`data: ${JSON.stringify({
              type: 'chunk',
              dataType: 'variants',
              count,
              totalFetched,
            })}\n\n`);
          }
        }

        await flush();
        await Promise.all(inflight);
      }

      // Always a full pull, so anything not touched this run is gone from the
      // source. No delta reconciliation path to maintain any more.
      const removedStale = await feedImportsService.cleanupStaleItems(importId, runStartedAt);
      if (removedStale > 0) {
        res.write(`data: ${JSON.stringify({ type: 'progress', message: `Pruned ${removedStale} stale row(s)` })}\n\n`);
      }

      await feedImportsService.updateImportStats(importId, totalFetched);

      await feedActivityService.logActivity(
        importRecord.data_collection_id,
        'import_completed',
        `Import from Shopify · ${totalFetched.toLocaleString()} variant rows · ${Math.round((Date.now() - startTime) / 1000)}s`,
        { itemCount: totalFetched, status: 'completed', userId }
      );

      res.write(`data: ${JSON.stringify({
        type: 'done',
        totalFetched,
        timeInSeconds: (Date.now() - startTime) / 1000,
      })}\n\n`);
      res.end();
    } catch (error: any) {
      log.error('Shopify Import', 'Stream error:', error);
      let errorMessage = 'Unknown error';
      if (error.response?.data?.errors) {
        errorMessage = typeof error.response.data.errors === 'string'
          ? error.response.data.errors
          : JSON.stringify(error.response.data.errors);
      } else if (error.message) {
        errorMessage = error.message;
      }
      res.write(`data: ${JSON.stringify({ type: 'error', message: errorMessage })}\n\n`);
      res.end();
    }
  }



















  async streamAndPersistGMC(
    res: Response,
    importId: number,
    userId?: number
  ): Promise<void> {
    const startTime = Date.now();
    const importRecord = await feedImportsService.getImport(importId);
    if (!importRecord) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Import not found' })}\n\n`);
      res.end();
      return;
    }

    let sourceConfig: SourceConfig = {};
    
    try {
      if (importRecord.source_config) {
        if (typeof importRecord.source_config === 'string') {
          sourceConfig = JSON.parse(importRecord.source_config);
        } else if (typeof importRecord.source_config === 'object') {
          sourceConfig = importRecord.source_config as unknown as SourceConfig;
        }
      }
    } catch (parseError) {
      log.error('GMC Import', 'Failed to parse source_config:', parseError);
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Failed to parse import configuration' })}\n\n`);
      res.end();
      return;
    }

    const merchantId = sourceConfig.merchantId;
    if (!merchantId) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Merchant ID not configured for this import' })}\n\n`);
      res.end();
      return;
    }
 const importStart = Date.now();
    try {
      const allProducts: MerchantApiProduct[] = [];
      let pageNumber = 0;

      res.write(`data: ${JSON.stringify({ type: 'progress', message: `Fetching page 1...` })}\n\n`);
      for await (const products of listProducts(merchantId)) {
        pageNumber++;
        allProducts.push(...products);

        res.write(`data: ${JSON.stringify({
          type: 'chunk',
          dataType: 'products',
          count: products.length,
          totalFetched: allProducts.length
        })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'progress', message: `Fetching page ${pageNumber + 1}...` })}\n\n`);
      }

      // Same row shape as the pipeline GMC source (sources/gmc.ts), so either
      // path stages identical payloads.
      const items = allProducts.map(product => ({
        external_id: `gmc_${product.name}`,
        data: {
          ...gmcProductToPayload(product),
          _dataType: 'gmc_products',
          _source: 'gmc'
        }
      }));

      await feedImportsService.upsertFeedItems(importId, items);
      await feedImportsService.updateImportStats(importId, items.length);

      await feedActivityService.logActivity(
        importRecord.data_collection_id,
        'import_completed',
       `Import from Google Merchant Center completed · ${items.length.toLocaleString()} items · ${Math.round((Date.now() - importStart) / 1000)}s`,
        { itemCount: items.length, status: 'completed', userId }
      );

      res.write(`data: ${JSON.stringify({ type: 'done', totalFetched: items.length, timeInSeconds: (Date.now() - startTime) / 1000 })}\n\n`);
      res.end();
    } catch (error: any) {
      log.error('feed-data-tool', 'GMC Stream Error:', error);
      
      let errorMessage = 'Unknown GMC error';
      if (error.response?.data?.error?.message) {
        errorMessage = error.response.data.error.message;
      } else if (error.errors && Array.isArray(error.errors)) {
        errorMessage = error.errors.map((e: any) => e.message || String(e)).join(', ');
      } else if (error.message) {
        errorMessage = error.message;
      } else if (typeof error === 'object') {
        errorMessage = JSON.stringify(error);
      }
      
      const [importInfo] = await argosPool.query<FeedImportRow[]>(
        `SELECT data_collection_id, name FROM feed_import WHERE id = ?`,
        [importId]
      );
      if (importInfo.length > 0) {
        await feedActivityService.logActivity(
          importInfo[0]!.data_collection_id,
          'import_failed',
          `Import from Google Merchant Center failed: ${errorMessage}`,
          { status: 'failed', userId: undefined }
        );
      }

      res.write(`data: ${JSON.stringify({ type: 'error', message: `GMC fetch failed: ${errorMessage}` })}\n\n`);
      res.end();
    }
  }

  private async downloadFromGCS(generatedFileName: string): Promise<string> {
    const tempFileName = `${Date.now()}-${uuidv4()}-${path.basename(generatedFileName)}`;
    const tempFilePath = path.join(tempDir, tempFileName);

    log.info('CSV Import', `Downloading file from GCS: ${generatedFileName}`);
    await storageService.downloadFile(generatedFileName, tempFilePath);
    log.info('CSV Import', `Downloaded to temp: ${tempFilePath}`);

    return tempFilePath;
  }

  private cleanupTempFile(filePath: string): void {
    try {
      if (filePath && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        log.info('CSV Import', `Cleaned up temp file: ${filePath}`);
      }
    } catch (error) {
      log.error('CSV Import', `Failed to cleanup temp file ${filePath}:`, error);
    }
  }

  private async resolveFilePath(sourceConfig: any): Promise<{ filePath: string; needsCleanup: boolean }> {
    const { generatedFileName, filePath: legacyFilePath } = sourceConfig;

    if (env.NODE_ENV === 'production') {
      if (!generatedFileName) {
        throw new Error('generatedFileName is required for GCS storage');
      }

      const exists = await storageService.fileExists(generatedFileName);
      if (!exists) {
        throw new Error(`File not found in GCS: ${generatedFileName}`);
      }

      const tempPath = await this.downloadFromGCS(generatedFileName);
      return { filePath: tempPath, needsCleanup: true };
    }

    let localPath: string | null = null;

    if (generatedFileName) {
      localPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', generatedFileName);
    } else if (legacyFilePath) {
      localPath = legacyFilePath;
    }

    if (!localPath || !fs.existsSync(localPath)) {
      throw new Error(`File not found: ${localPath || 'No file path configured'}`);
    }

    return { filePath: localPath, needsCleanup: false };
  }

  async streamAndPersistCSV(
    res: Response,
    importId: number,
    userId?: number
  ): Promise<void> {
    const startTime = Date.now();
    log.info('CSV Import', 'Starting import for importId:', importId);

    let tempFilePath: string | null = null;
    let needsCleanup = false;

    try {
      const importStart = Date.now();
      const [importRows] = await argosPool.query<FeedImportRow[]>(
        'SELECT * FROM feed_import WHERE id = ?',
        [importId]
      );

      if (!importRows.length) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: 'Import not found' })}\n\n`);
        res.end();
        return;
      }

      const imp = importRows[0]!;

      let sourceConfig: any = {};
      try {
        if (imp.source_config) {
          sourceConfig = typeof imp.source_config === 'string'
            ? JSON.parse(imp.source_config)
            : imp.source_config;
        }
      } catch (e) {
        log.error('CSV Import', 'Failed to parse source_config:', e);
      }

      res.write(`data: ${JSON.stringify({ type: 'progress', message: 'Preparing file...' })}\n\n`);

      const resolved = await this.resolveFilePath(sourceConfig);
      tempFilePath = resolved.filePath;
      needsCleanup = resolved.needsCleanup;

      log.info('CSV Import', 'Using file:', tempFilePath);

      let delimiter = ',';
      const lowerPath = tempFilePath.toLowerCase();
      if (lowerPath.endsWith('.tsv') || lowerPath.endsWith('.txt')) {
        const sample = fs.readFileSync(tempFilePath, { encoding: 'utf8', flag: 'r' }).slice(0, 4000);
        const tabCount = (sample.match(/\t/g) || []).length;
        const commaCount = (sample.match(/,/g) || []).length;
        if (tabCount > commaCount) {
          delimiter = '\t';
        }
      }

      log.info('CSV Import', `Using delimiter: ${delimiter === '\t' ? 'TAB' : 'COMMA'}`);

      await argosPool.query('DELETE FROM feed_item WHERE feed_import_id = ?', [importId]);

      let totalFetched = 0;
      const batchSize = 500;
      const batch: string[] = [];

      const insertBatch = async (rows: string[]) => {
        if (rows.length === 0) return;
        const values = rows.map(() => '(?, ?, ?)').join(', ');
        const params = rows.flatMap((data, index) => [importId, `csv_${totalFetched - rows.length + index}`, data]);
        await argosPool.query(
          `INSERT INTO feed_item (feed_import_id, external_id, data) VALUES ${values}`,
          params
        );
      };

      res.write(`data: ${JSON.stringify({ type: 'progress', message: 'Parsing file...' })}\n\n`);

      const parser = fs
        .createReadStream(tempFilePath, { highWaterMark: 64 * 1024 })
        .pipe(parse({
          columns: true,
          skip_empty_lines: true,
          trim: true,
          delimiter,
          relax_column_count: true,
          relax_quotes: true,
          skip_records_with_error: true
        }));

      for await (const record of parser) {
        batch.push(JSON.stringify(record));
        totalFetched++;

        if (batch.length >= batchSize) {
          await insertBatch([...batch]);
          batch.length = 0;
          res.write(`data: ${JSON.stringify({ type: 'chunk', totalFetched })}\n\n`);
        }

        if (totalFetched % 5000 === 0) {
          log.info('CSV Import', `Processed ${totalFetched} records...`);
        }
      }

      if (batch.length > 0) {
        await insertBatch(batch);
      }

      await argosPool.query(
        'UPDATE feed_import SET item_count = ?, last_run_at = NOW() WHERE id = ?',
        [totalFetched, importId]
      );

      log.info('CSV Import', 'Complete! Total imported:', totalFetched);

      await feedActivityService.logActivity(
        imp.data_collection_id,
        'import_completed',
        `Import from CSV completed · ${totalFetched.toLocaleString()} items · ${Math.round((Date.now() - importStart) / 1000)}s`,
        { itemCount: totalFetched, status: 'completed', userId }
      );

      res.write(`data: ${JSON.stringify({ type: 'done', totalFetched, timeInSeconds: (Date.now() - startTime) / 1000 })}\n\n`);

    } catch (e) {
      log.error('CSV Import', 'Error:', e);
      const errorMessage = e instanceof Error ? e.message : 'CSV parse failed';

      try {
        const [importInfo] = await argosPool.query<FeedImportRow[]>(
          `SELECT data_collection_id, name FROM feed_import WHERE id = ?`,
          [importId]
        );
        if (importInfo.length > 0) {
          await feedActivityService.logActivity(
            importInfo[0]!.data_collection_id,
            'import_failed',
            `Import from CSV failed: ${errorMessage}`,
            { status: 'failed', userId }
          );
        }
      } catch (logError) {
        log.error('CSV Import', 'Failed to log activity:', logError);
      }

      res.write(`data: ${JSON.stringify({ type: 'error', message: errorMessage })}\n\n`);

    } finally {
      if (needsCleanup && tempFilePath) {
        this.cleanupTempFile(tempFilePath);
      }
      res.end();
    }
  }

  /**
   * Generic fallback for any source resolved from the adapter registry
   * (currently 'url' and 'google_sheets') that has no dedicated
   * streamAndPersist* method of its own — mirrors streamAndPersistCSV's
   * feed_item batch-insert pattern but sources rows from adapter.fetch().
   */
  async streamAndPersistViaAdapter(
    res: Response,
    importId: number,
    userId?: number
  ): Promise<void> {
    const startTime = Date.now();

    try {
      const [importRows] = await argosPool.query<FeedImportRow[]>(
        'SELECT * FROM feed_import WHERE id = ?',
        [importId]
      );

      if (!importRows.length) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: 'Import not found' })}\n\n`);
        res.end();
        return;
      }

      const imp = importRows[0]!;

      let sourceConfig: SourceConfig = {};
      try {
        if (imp.source_config) {
          sourceConfig = typeof imp.source_config === 'string'
            ? JSON.parse(imp.source_config)
            : imp.source_config;
        }
      } catch (e) {
        log.error('feed-data-tool', `[${imp.source} Import] Failed to parse source_config:`, e);
      }

      const adapter = getSourceAdapter(imp.source);

      res.write(`data: ${JSON.stringify({ type: 'progress', message: 'Fetching...' })}\n\n`);

      await argosPool.query('DELETE FROM feed_item WHERE feed_import_id = ?', [importId]);

      let totalFetched = 0;
      const batchSize = 500;
      const batch: Array<{ key: string; data: string }> = [];

      const insertBatch = async (rows: Array<{ key: string; data: string }>) => {
        if (rows.length === 0) return;
        const values = rows.map(() => '(?, ?, ?)').join(', ');
        const params = rows.flatMap((row) => [importId, row.key, row.data]);
        await argosPool.query(
          `INSERT INTO feed_item (feed_import_id, external_id, data) VALUES ${values}`,
          params
        );
      };

      for await (const row of adapter.fetch({
        importId,
        runId: uuidv4(),
        config: sourceConfig,
        onProgress: (message: string) => res.write(`data: ${JSON.stringify({ type: 'progress', message })}\n\n`),
      })) {
        batch.push({ key: row.externalRowKey, data: JSON.stringify(row.payload) });
        totalFetched++;

        if (batch.length >= batchSize) {
          await insertBatch([...batch]);
          batch.length = 0;
          res.write(`data: ${JSON.stringify({ type: 'chunk', totalFetched })}\n\n`);
        }
      }

      if (batch.length > 0) {
        await insertBatch(batch);
      }

      await argosPool.query(
        'UPDATE feed_import SET item_count = ?, last_run_at = NOW() WHERE id = ?',
        [totalFetched, importId]
      );

      await feedActivityService.logActivity(
        imp.data_collection_id,
        'import_completed',
        `Import from ${adapter.displayName} completed · ${totalFetched.toLocaleString()} items · ${Math.round((Date.now() - startTime) / 1000)}s`,
        { itemCount: totalFetched, status: 'completed', userId }
      );

      res.write(`data: ${JSON.stringify({ type: 'done', totalFetched, timeInSeconds: (Date.now() - startTime) / 1000 })}\n\n`);

    } catch (e) {
      log.error('Adapter Import', 'Error:', e);
      const errorMessage = e instanceof Error ? e.message : 'Import failed';

      try {
        const [importInfo] = await argosPool.query<FeedImportRow[]>(
          `SELECT data_collection_id FROM feed_import WHERE id = ?`,
          [importId]
        );
        if (importInfo.length > 0) {
          await feedActivityService.logActivity(
            importInfo[0]!.data_collection_id,
            'import_failed',
            `Import failed: ${errorMessage}`,
            { status: 'failed', userId }
          );
        }
      } catch (logError) {
        log.error('Adapter Import', 'Failed to log activity:', logError);
      }

      res.write(`data: ${JSON.stringify({ type: 'error', message: errorMessage })}\n\n`);

    } finally {
      res.end();
    }
  }
}

export const feedStreamService = new FeedStreamService();