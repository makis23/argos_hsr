// apps/server/src/modules/dev-tools/feed-data-tool/export-executor.service.ts

import { Response } from 'express';
import { feedExportsService, parseDestinationConfig, FeedExportRow } from './exports.service';
import { transformFieldValue } from './destinations/gmc-value-transform';
import { feedDataViewService } from './dataview.service';
import { feedActivityService } from './activity.service';
import {
  MERCHANT_API_BASE,
  MAX_RETRIES,
  RETRY_BASE_DELAY_MS,
  MerchantApiError,
  GmcTokenManager,
} from './destinations/gmc-merchant-api';
import { streamLiveGmcProducts } from './destinations/gmc-live-reader';
import type { GMCDestinationConfig, AttributeMappingEntry, ProductDetailMappingEntry } from '@argos/types';
import { log } from '../../../utils/log';

const BATCH_SIZE = 500;
const BATCH_CONCURRENCY = 8;

function rowToProductInput(
  row: Record<string, any>,
  config: GMCDestinationConfig,
  mapping: AttributeMappingEntry[],
  productDetails: ProductDetailMappingEntry[] = []
): Record<string, any> | null {
  if (mapping.length === 0 && productDetails.length === 0) return null;

  const attributes: Record<string, any> = {};

  for (const entry of mapping) {
    if (!entry.gmcField || !entry.internalField) continue;
    const rawValue = row[entry.internalField];
    if (rawValue === undefined || rawValue === null || rawValue === '') continue;

    const transformed = transformFieldValue(entry.gmcField, rawValue, config);
    if (transformed !== undefined) {
      attributes[entry.gmcField] = transformed;
    }
  }

  if (productDetails.length > 0) {
    const details = productDetails
      .map(d => ({
        sectionName: d.sectionName || undefined,
        attributeName: d.attributeName,
        attributeValue: String(row[d.internalField] ?? '').trim(),
      }))
      .filter(d => d.attributeValue);
    // A flat productDetails column may already have contributed entries —
    // combine rather than replace.
    if (details.length > 0) {
      attributes.productDetails = [
        ...(Array.isArray(attributes.productDetails) ? attributes.productDetails : []),
        ...details,
      ];
    }
  }

  let offerId = attributes.offerId;
  delete attributes.offerId;

  if (!offerId && row.id) {
    offerId = String(row.id);
  }
  if (!offerId) return null;

  return {
    offerId: String(offerId),
    contentLanguage: config.contentLanguage || 'en',
    feedLabel: config.feedLabel || config.targetCountry || 'US',
    productAttributes: attributes,
  };
}

// ─── SSE helper ──────────────────────────────────────────────────────────────

function sseWrite(res: Response, data: Record<string, any>): void {
  try {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Client may have disconnected
  }
}

// ─── Batch helpers ───────────────────────────────────────────────────────────

interface BatchPartResult {
  contentId: string;
  statusCode: number;
  body: any;
}

function buildInsertBatchBody(
  items: Record<string, any>[],
  accountId: string,
  dataSource: string,
  boundary: string
): string {
  const parts: string[] = [];

  for (let i = 0; i < items.length; i++) {
    const input = items[i];
    const path = `/products/v1/accounts/${accountId}/productInputs:insert?dataSource=${encodeURIComponent(dataSource)}`;
    parts.push(
      `--${boundary}`,
      'Content-Type: application/http',
      `Content-ID: <item-${i}>`,
      '',
      `POST ${path}`,
      'Content-Type: application/json',
      '',
      JSON.stringify(input),
    );
  }

  parts.push(`--${boundary}--`);
  return parts.join('\r\n');
}

function parseBatchResponse(responseText: string, contentType: string): BatchPartResult[] {
  const boundaryMatch = contentType.match(/boundary=(.+)/);
  if (!boundaryMatch) return [];
  const boundary = boundaryMatch[1]!.trim().replace(/^"(.*)"$/, '$1');

  const parts = responseText.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    .filter(p => p.trim() && p.trim() !== '--');
  const results: BatchPartResult[] = [];

  for (const part of parts) {
    const contentIdMatch = part.match(/Content-ID:\s*<response-(.+?)>/i);
    const contentId = contentIdMatch?.[1] || '';

    const httpLineMatch = part.match(/HTTP\/[\d.]+ (\d+)/);
    const statusCode = httpLineMatch ? parseInt(httpLineMatch[1]!, 10) : 0;

    let body: any = null;
    const jsonMatch = part.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        body = JSON.parse(jsonMatch[0]);
      } catch {
        body = null;
      }
    }

    if (statusCode > 0) {
      results.push({ contentId, statusCode, body });
    }
  }

  return results;
}

async function sendBatchWithRetry(
  tokenManager: GmcTokenManager,
  batchBody: string,
  boundary: string,
  label: string
): Promise<{ responseText: string; contentType: string }> {
  let lastError: any;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const token = await tokenManager.getToken();
    try {
      const res = await fetch(`${MERCHANT_API_BASE}/batch/products/v1`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': `multipart/mixed; boundary=${boundary}`,
        },
        body: batchBody,
      });

      if (res.status === 401) {
        await tokenManager.forceRefresh();
        continue;
      }

      if (res.status === 429 || res.status >= 500) {
        if (attempt < MAX_RETRIES) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
          log.warn('GMC Export', `${label}: Batch retryable ${res.status}, waiting ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
      }

      const responseText = await res.text();
      const contentType = res.headers.get('content-type') || '';
      return { responseText, contentType };
    } catch (error: any) {
      lastError = error;
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
    }
  }

  throw lastError || new Error(`Batch request failed after ${MAX_RETRIES} retries: ${label}`);
}

// ─── Export Executor Service ─────────────────────────────────────────────────

export class ExportExecutorService {
  async executeGMCExport(
    res: Response,
    exportId: number,
    userId?: number
  ): Promise<void> {
    const exportRecord = await feedExportsService.getExport(exportId);
    if (!exportRecord) {
      sseWrite(res, { type: 'error', message: 'Export not found' });
      res.end();
      return;
    }

    const destConfig = parseDestinationConfig(exportRecord.destination_config) as
      | GMCDestinationConfig
      | null;
    // A populated column that would not decode is the old try/catch branch:
    // still reported separately from "never configured", which falls through
    // to the merchantId check below.
    if (exportRecord.destination_config && !destConfig) {
      sseWrite(res, { type: 'error', message: 'Invalid export destination config' });
      res.end();
      return;
    }

    if (!destConfig?.merchantId) {
      sseWrite(res, { type: 'error', message: 'Merchant ID not configured' });
      res.end();
      return;
    }

    if (!destConfig?.dataSourceId) {
      sseWrite(res, { type: 'error', message: 'Data Source ID not configured. Create an API data source in Merchant Center and add it to your export config.' });
      res.end();
      return;
    }

    const { mappings: attributeMapping, productDetails } = await feedExportsService.getAttributeMappingConfig(exportId);
    if (attributeMapping.length === 0 && productDetails.length === 0) {
      sseWrite(res, { type: 'error', message: 'No attribute mapping configured. Go to the export\'s Attribute Mapping tab and map your fields before running.' });
      res.end();
      return;
    }

    await feedExportsService.updateExportStatus(exportId, 'running');
    sseWrite(res, { type: 'progress', message: 'Loading materialized data view...' });

    const startTime = Date.now();

    try {
      // ── 1. Load and transform rows ────────────────────────────────────────

      const rawRows = await feedDataViewService.getDataViewForDownload(exportRecord.data_collection_id, 'transformed', exportId);

      const rows = rawRows.map(row => {
        const cleanRow: Record<string, any> = {};
        for (const [key, value] of Object.entries(row)) {
          const cleanKey = key.replace(/^import_\d+_/, '');
          cleanRow[cleanKey] = value;
        }
        return cleanRow;
      });

      if (rows.length === 0) {
        sseWrite(res, { type: 'error', message: 'No rows in materialized data view. Run imports and materialize first.' });
        await feedExportsService.updateExportStatus(exportId, 'failed', {
          lastError: 'No rows in data view',
          itemCount: 0,
          errorCount: 0,
        });
        res.end();
        return;
      }

      sseWrite(res, { type: 'progress', message: `Found ${rows.length} rows. Applying attribute mapping (${attributeMapping.length} fields, ${productDetails.length} product detail entries)...` });

      const productInputs: Record<string, any>[] = [];
      let skippedCount = 0;

      for (const row of rows) {
        const input = rowToProductInput(row, destConfig, attributeMapping, productDetails);
        if (input) {
          productInputs.push(input);
        } else {
          skippedCount++;
        }
      }

      if (skippedCount > 0) {
        sseWrite(res, { type: 'warning', message: `Skipped ${skippedCount} rows (empty after mapping)` });
      }

      if (productInputs.length === 0) {
        sseWrite(res, { type: 'error', message: 'All rows were empty after applying attribute mapping. Check your mapping configuration.' });
        await feedExportsService.updateExportStatus(exportId, 'failed', {
          lastError: 'All rows empty after attribute mapping',
          itemCount: 0,
          errorCount: 0,
        });
        res.end();
        return;
      }

      const pushedOfferIds = new Set(productInputs.map(p => String(p.offerId)));

      sseWrite(res, {
        type: 'progress',
        message: `${productInputs.length} products ready. Connecting to Google Merchant Center (Merchant API v1 batch)...`
      });

      // ── 2. Initialize token manager ───────────────────────────────────────

      const tokenManager = new GmcTokenManager();
      await tokenManager.getToken();

      const accountId = destConfig.merchantId;
      const dataSource = `accounts/${accountId}/dataSources/${destConfig.dataSourceId}`;

      // ── 3. Upsert products via multipart batch ────────────────────────────

      sseWrite(res, {
        type: 'progress',
        message: `Upserting via batch API (${BATCH_SIZE}/batch, ${BATCH_CONCURRENCY} parallel — ~${(BATCH_SIZE * BATCH_CONCURRENCY).toLocaleString()} products/wave)...`
      });

      let totalInserted = 0;
      let totalErrors = 0;
      let totalRetried = 0;
      const errorMessages: string[] = [];

      const allBatches: Record<string, any>[][] = [];
      for (let i = 0; i < productInputs.length; i += BATCH_SIZE) {
        allBatches.push(productInputs.slice(i, i + BATCH_SIZE));
      }

      for (let w = 0; w < allBatches.length; w += BATCH_CONCURRENCY) {
        const wave = allBatches.slice(w, w + BATCH_CONCURRENCY);
        const waveIndex = Math.floor(w / BATCH_CONCURRENCY) + 1;
        const totalWaves = Math.ceil(allBatches.length / BATCH_CONCURRENCY);
        const productsQueued = Math.min((w + BATCH_CONCURRENCY) * BATCH_SIZE, productInputs.length);

        const elapsed = Math.round((Date.now() - startTime) / 1000);
        const rate = totalInserted > 0 && elapsed > 0 ? (totalInserted / elapsed).toFixed(1) : '—';
        sseWrite(res, {
          type: 'progress',
          message: `Wave ${waveIndex}/${totalWaves} — ${productsQueued.toLocaleString()}/${productInputs.length.toLocaleString()} queued (${rate} products/sec)...`,
          inserted: totalInserted,
          errors: totalErrors,
          total: productInputs.length,
        });

        const waveResults = await Promise.allSettled(
          wave.map(async (batch, batchIdx) => {
            const boundary = `batch_export_${w + batchIdx}_${Date.now()}`;
            const batchBody = buildInsertBatchBody(batch, accountId, dataSource, boundary);

            const { responseText, contentType } = await sendBatchWithRetry(
              tokenManager,
              batchBody,
              boundary,
              `Batch ${w + batchIdx + 1}/${allBatches.length}`
            );

            return parseBatchResponse(responseText, contentType);
          })
        );

      for (let b = 0; b < waveResults.length; b++) {
          const waveResult = waveResults[b];
          const batchItems = wave[b];

          // ADD THIS: Safely check for undefined to satisfy strict indexing rules
          if (!waveResult || !batchItems) continue;

          if (waveResult.status === 'rejected') {
            const batchSize = batchItems.length;
            totalErrors += batchSize;
            if (errorMessages.length < 50) {
              errorMessages.push(`Batch ${w + b + 1} failed entirely: ${waveResult.reason?.message || 'Unknown error'}`);
            }
            continue;
          }

          // TypeScript now knows waveResult MUST be PromiseFulfilledResult here
          const partResults = waveResult.value;

          for (const part of partResults) {
            if (part.statusCode >= 200 && part.statusCode < 300) {
              totalInserted++;
            } else {
              totalErrors++;
              if (part.statusCode === 429 || part.statusCode >= 500) {
                totalRetried++;
              }
              if (errorMessages.length < 50) {
                const msg = part.body?.error?.message || `HTTP ${part.statusCode}`;
                const itemIdx = parseInt(part.contentId.replace('item-', ''), 10);
                const offerId = batchItems[itemIdx]?.offerId || 'unknown';
                errorMessages.push(`Product "${offerId}": [${part.statusCode}] ${msg}`);
              }
            }
          }
        }
      }

      // ── 4. Orphan cleanup ─────────────────────────────────────────────────

      sseWrite(res, {
        type: 'progress',
        message: 'Insert phase complete. Scanning for orphaned products to remove...'
      });

      let orphansDeleted = 0;
      let orphanErrors = 0;

      try {
        const orphanResult = await this.deleteOrphanProducts(
          tokenManager,
          accountId,
          dataSource,
          pushedOfferIds,
          res
        );
        orphansDeleted = orphanResult.deleted;
        orphanErrors = orphanResult.errors;
      } catch (error: any) {
        log.error('GMC Export', 'Orphan cleanup failed (non-fatal):', error.message);
        sseWrite(res, {
          type: 'warning',
          message: `Orphan cleanup encountered an error: ${error.message}. Inserted products are unaffected.`
        });
      }

      // ── 5. Finalize ───────────────────────────────────────────────────────

      const elapsed = Math.round((Date.now() - startTime) / 1000);
      const finalStatus = totalErrors > 0 && totalInserted === 0 ? 'failed' : 'completed';

      const lastError = errorMessages.length > 0
        ? errorMessages.slice(0, 5).join('\n')
        : null;

      await feedExportsService.updateExportStatus(exportId, finalStatus, {
        itemCount: totalInserted,
        errorCount: totalErrors,
        lastError,
      });

      const summaryParts = [
        `${totalInserted.toLocaleString()} products pushed`,
        totalErrors > 0 ? `${totalErrors.toLocaleString()} errors` : null,
        totalRetried > 0 ? `${totalRetried} required retries` : null,
        skippedCount > 0 ? `${skippedCount.toLocaleString()} skipped` : null,
        orphansDeleted > 0 ? `${orphansDeleted.toLocaleString()} orphans removed` : null,
        orphanErrors > 0 ? `${orphanErrors} orphan delete errors` : null,
      ].filter(Boolean).join(', ');

      await feedActivityService.logActivity(
        exportRecord.data_collection_id,
        totalInserted > 0 ? 'export_completed' : 'export_failed',
        `Export to GMC ${finalStatus} · ${summaryParts} · ${elapsed}s`,
        {
          itemCount: totalInserted,
          status: totalInserted > 0 ? 'completed' : 'failed',
          userId,
        }
      );

      log.info('GMC Export', `Finished export #${exportId}: ${summaryParts} in ${elapsed}s`);

      sseWrite(res, {
        type: 'done',
        totalInserted,
        totalErrors,
        totalSkipped: skippedCount,
        totalRetried,
        orphansDeleted,
        orphanErrors,
        elapsedSeconds: elapsed,
        errors: errorMessages.slice(0, 10),
      });
      res.end();
    } catch (error: any) {
      const elapsed = Math.round((Date.now() - startTime) / 1000);
      log.error('GMC Export', `Fatal error on export #${exportId} after ${elapsed}s:`, error);

      let errorMessage = 'Unknown export error';
      if (error instanceof MerchantApiError) {
        try {
          const parsed = JSON.parse(error.responseBody);
          errorMessage = `[${error.statusCode}] ${parsed?.error?.message || error.message}`;
        } catch {
          errorMessage = error.message;
        }
      } else if (error.response?.data?.error?.message) {
        errorMessage = error.response.data.error.message;
      } else if (error.message) {
        errorMessage = error.message;
      }

      await feedExportsService.updateExportStatus(exportId, 'failed', {
        lastError: errorMessage,
        itemCount: 0,
        errorCount: 0,
      });

      await feedActivityService.logActivity(
        exportRecord.data_collection_id,
        'export_failed',
        `Export to GMC failed after ${elapsed}s: ${errorMessage}`,
        { status: 'failed', userId }
      );

      sseWrite(res, { type: 'error', message: `GMC export failed: ${errorMessage}` });
      res.end();
    }
  }

  // ─── Orphan deletion via batch ──────────────────────────────────────────────

  private async deleteOrphanProducts(
    tokenManager: GmcTokenManager,
    accountId: string,
    dataSource: string,
    pushedOfferIds: Set<string>,
    res: Response
  ): Promise<{ deleted: number; errors: number }> {
    let totalDeleted = 0;
    let totalErrors = 0;
    let totalScanned = 0;

    // Orphans are collected into fixed-size batches across page boundaries
    // rather than one batch per page, so a run of small pages no longer sends a
    // string of tiny delete requests.
    let pending: Array<{ name: string }> = [];

    const flush = async (): Promise<void> => {
      if (pending.length === 0) return;
      const deleteChunk = pending;
      pending = [];

      const boundary = `batch_delete_${totalScanned}_${totalDeleted}_${Date.now()}`;
      const parts: string[] = [];
      for (let d = 0; d < deleteChunk.length; d++) {
        const productInputName = this.productNameToInputName(deleteChunk[d]!.name, accountId);
        if (!productInputName) continue;
        const deletePath = `/products/v1/${productInputName}?dataSource=${encodeURIComponent(dataSource)}`;
        parts.push(
          `--${boundary}`,
          'Content-Type: application/http',
          `Content-ID: <del-${d}>`,
          '',
          `DELETE ${deletePath}`,
          '',
        );
      }
      parts.push(`--${boundary}--`);

      try {
        const { responseText, contentType } = await sendBatchWithRetry(
          tokenManager,
          parts.join('\r\n'),
          boundary,
          `Delete orphans batch`
        );
        const results = parseBatchResponse(responseText, contentType);
        for (const r of results) {
          if (r.statusCode >= 200 && r.statusCode < 300) totalDeleted++;
          else totalErrors++;
        }
      } catch {
        totalErrors += deleteChunk.length;
      }
    };

    try {
      for await (const product of streamLiveGmcProducts(tokenManager, {
        accountId,
        onProgress: (scanned) => {
          totalScanned = scanned;
          sseWrite(res, {
            type: 'progress',
            message: `Orphan scan: checked ${totalScanned} existing products, removed ${totalDeleted} orphans...`,
          });
        },
      })) {
        if (pushedOfferIds.has(product.offerId)) continue;
        pending.push({ name: product.name });
        if (pending.length >= BATCH_SIZE) await flush();
      }
      await flush();
    } catch (e: any) {
      // A listing failure must not fail the export — the push already
      // succeeded; only the cleanup is incomplete.
      //
      // Orphans already identified are still deleted: each decision is made per
      // product against pushedOfferIds and does not depend on having seen the
      // rest of the account, and the previous per-page implementation deleted
      // them too. Dropping them here would silently leave stale products behind.
      await flush();
      log.error('GMC Export', 'Could not list products for orphan detection:', e.message);
      sseWrite(res, {
        type: 'warning',
        message: `Could not list GMC products for orphan cleanup: ${e.message}`,
      });
    }

    if (totalDeleted > 0 || totalScanned > 0) {
      log.info('GMC Export', `Orphan cleanup: scanned ${totalScanned}, deleted ${totalDeleted}, errors ${totalErrors}`);
      sseWrite(res, {
        type: 'progress',
        message: `Orphan cleanup complete: ${totalDeleted} removed out of ${totalScanned} scanned${totalErrors > 0 ? ` (${totalErrors} errors)` : ''}.`,
      });
    }

    return { deleted: totalDeleted, errors: totalErrors };
  }

  private productNameToInputName(productName: string, accountId: string): string | null {
    if (!productName) return null;
    const productId = productName.replace(`accounts/${accountId}/products/`, '');
    return `accounts/${accountId}/productInputs/${productId}`;
  }
}

export const exportExecutorService = new ExportExecutorService();