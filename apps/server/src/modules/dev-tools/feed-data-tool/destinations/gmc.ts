// apps/server/src/modules/dev-tools/feed-data-tool/destinations/gmc.ts

import { transformFieldValue } from './gmc-value-transform';
import { DestinationAdapter, DestinationError, DestinationPushInput, registerDestinationAdapter } from './destination-adapter';
import {
  MERCHANT_API_BASE,
  MAX_RETRIES,
  RETRY_BASE_DELAY_MS,
  GmcTokenManager,
} from './gmc-merchant-api';
import { streamLiveGmcProducts } from './gmc-live-reader';
import type { GMCDestinationConfig, AttributeMappingEntry, ProductDetailMappingEntry, DestinationPushResult, DestinationValidationResult, RenderedDestinationPayload, TransformedRow } from '@argos/types';
import { log } from '../../../../utils/log';

// Batch tuning, unchanged from before the token plumbing was extracted.
const BATCH_SIZE = 500;
const BATCH_CONCURRENCY = 8;
const MAX_ERROR_MESSAGES = 200;

function rowToProductInput(
  row: TransformedRow,
  config: GMCDestinationConfig,
  mapping: AttributeMappingEntry[],
  productDetails: ProductDetailMappingEntry[] = []
): RenderedDestinationPayload {
  if (mapping.length === 0 && productDetails.length === 0) {
    return { payload: null, skipReason: 'no_attribute_mapping' };
  }

  const attributes: Record<string, any> = {};

  for (const entry of mapping) {
    if (!entry.gmcField || !entry.internalField) continue;
    const rawValue = row.payload[entry.internalField];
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
        attributeValue: String(row.payload[d.internalField] ?? '').trim(),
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

  // Delta model: the unified row key IS the stable identifier — prefer the
  // explicit offerId mapping, fall back to the unified key, then row.id.
  if (!offerId) offerId = row.unifiedRowKey || row.payload.id;
  if (!offerId) return { payload: null, skipReason: 'no_offer_id' };

  return {
    payload: {
      offerId: String(offerId),
      contentLanguage: config.contentLanguage || 'en',
      feedLabel: config.feedLabel || config.targetCountry || 'US',
      productAttributes: attributes,
    },
  };
}

/** Merchant API product input name: accounts/<acct>/productInputs/<channel~lang~label~offerId> */
export function offerIdToProductInputName(
  offerId: string,
  accountId: string,
  config: GMCDestinationConfig
): string {
  const channel = config.channel || 'online';
  const contentLanguage = config.contentLanguage || 'en';
  const feedLabel = config.feedLabel || config.targetCountry || 'US';
  // The offer id is the only free-form segment here and it goes straight into a
  // URL path in the delete batch. Unencoded, an id like '#14' turns the rest of
  // the request line into a fragment — the required dataSource parameter
  // disappears and the sub-request is malformed. encodeURIComponent leaves the
  // '~' separators alone (they are unreserved) and escapes the rest.
  return `accounts/${accountId}/productInputs/${channel}~${contentLanguage}~${feedLabel}~${encodeURIComponent(offerId)}`;
}

// ─── Batch plumbing (unchanged mechanics from legacy executor) ───────────────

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

export function buildDeleteBatchBody(
  productInputNames: string[],
  dataSource: string,
  boundary: string
): string {
  const parts: string[] = [];

  for (let i = 0; i < productInputNames.length; i++) {
    const deletePath = `/products/v1/${productInputNames[i]}?dataSource=${encodeURIComponent(dataSource)}`;
    parts.push(
      `--${boundary}`,
      'Content-Type: application/http',
      `Content-ID: <item-${i}>`,
      '',
      `DELETE ${deletePath}`,
      '',
    );
  }

  parts.push(`--${boundary}--`);
  return parts.join('\r\n');
}

export function parseBatchResponse(responseText: string, contentType: string): BatchPartResult[] {
  const boundaryMatch = contentType.match(/boundary=(.+)/i);
  if (!boundaryMatch) return [];
  const boundary = boundaryMatch[1]!.trim().replace(/^"(.*)"$/, '$1');

  const parts = responseText
    .split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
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
      try { body = JSON.parse(jsonMatch[0]); } catch { body = null; }
    }

    if (statusCode > 0) {
      results.push({ contentId, statusCode, body });
    }
  }

  return results;
}

export async function sendBatchWithRetry(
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

      if (res.status === 403) {
        // Account disconnected / permission revoked — user must fix (§5.5).
        const text = await res.text();
        throw new DestinationError(`GMC permission denied (403): ${text.slice(0, 500)}`, 'permanent');
      }

      if (res.status === 429 || res.status >= 500) {
        if (attempt < MAX_RETRIES) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
          log.warn('GMC Adapter', `${label}: Batch retryable ${res.status}, waiting ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        // Exhausted in-process retries — let Cloud Tasks retry the run.
        throw new DestinationError(`GMC batch API returned ${res.status} after ${MAX_RETRIES} attempts.`, 'retryable');
      }

      const responseText = await res.text();
      const contentType = res.headers.get('content-type') || '';

      if (res.status < 200 || res.status >= 300) {
        // 4xx other than the cases handled above (a malformed batch, a bad
        // dataSource, a missing endpoint). Retrying identical bytes cannot fix
        // any of these. This used to fall through and be returned as if it were
        // a batch response: it has no MIME boundary, so it parsed to zero parts
        // and every row in the batch was reported as 'No response part
        // returned' — with Google's actual message discarded.
        throw new DestinationError(
          `GMC batch API returned ${res.status} (${label}): ${responseText.slice(0, 500)}`,
          'permanent'
        );
      }

      if (!/boundary=/i.test(contentType)) {
        // A 2xx that is not multipart is not a batch response either. Same
        // failure mode as above, so fail loudly with what was actually received.
        throw new DestinationError(
          `GMC batch API returned a non-multipart ${res.status} response (${label}, ` +
          `content-type '${contentType}'): ${responseText.slice(0, 500)}`,
          'permanent'
        );
      }

      return { responseText, contentType };
    } catch (error: any) {
      if (error instanceof DestinationError) throw error;
      lastError = error;
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
    }
  }

  // Network-level failure after all attempts — retryable (§5.5).
  throw new DestinationError(
    `GMC batch request failed after ${MAX_RETRIES} retries (${label}): ${lastError?.message || 'network error'}`,
    'retryable'
  );
}

// ─── Chunked consumption of async iterables ──────────────────────────────────

async function* chunked<T>(source: AsyncIterable<T>, size: number): AsyncGenerator<T[], void, undefined> {
  let buffer: T[] = [];
  for await (const item of source) {
    buffer.push(item);
    if (buffer.length >= size) {
      yield buffer;
      buffer = [];
    }
  }
  if (buffer.length > 0) yield buffer;
}

// ─── Delete reconciliation ───────────────────────────────────────────────────

interface ReconcileResult {
  /** Why reconciliation did not run, when it did not. */
  skippedReason?: string;
  scanned: number;
  kept: number;
  deleted: number;
  errors: number;
}

/**
 * Deletes every product in this export's data source (and feed label /
 * language) whose offerId is not in the current feed. Opt-in per export: it
 * treats the data source as wholly owned by this export, so it must stay off
 * wherever a data source is shared.
 *
 * Deletes go out under the product's live offerId, so they land whatever field
 * the export maps offerId from. Matching is case-insensitive, which errs toward
 * keeping a product rather than deleting one.
 */
async function reconcileDeletes(opts: {
  tokenManager: GmcTokenManager;
  accountId: string;
  dataSource: string;
  config: GMCDestinationConfig;
  currentRows: Iterable<{ unifiedRowKey: string; renderedPayload: Record<string, any> }>;
  unsendableCount: number;
  runId: string;
  recordError: (key: string, error: string) => void;
  onProgress?: (message: string) => void;
}): Promise<ReconcileResult> {
  const result: ReconcileResult = { scanned: 0, kept: 0, deleted: 0, errors: 0 };

  const current = new Set<string>();
  for (const row of opts.currentRows) {
    const offerId = row.renderedPayload.offerId;
    if (offerId !== undefined && offerId !== null && offerId !== '') {
      current.add(String(offerId).toLowerCase());
    }
  }

  // Either would make every live product look removed.
  if (opts.unsendableCount > 0) {
    result.skippedReason = `${opts.unsendableCount} row(s) could not be rendered, so their offerIds are unknown`;
  } else if (current.size === 0) {
    result.skippedReason = 'the feed rendered no rows';
  }
  if (result.skippedReason) {
    log.warn('GMC Adapter', `Delete reconciliation skipped: ${result.skippedReason}`);
    opts.onProgress?.(`Delete reconciliation skipped: ${result.skippedReason}`);
    return result;
  }

  opts.onProgress?.('Reconciling deletes against Merchant Center...');

  let pending: string[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    const offerIds = pending;
    pending = [];

    const names = offerIds.map(id => offerIdToProductInputName(id, opts.accountId, opts.config));
    const boundary = `batch_reconcile_${opts.runId}_${Date.now()}`;
    const batchBody = buildDeleteBatchBody(names, opts.dataSource, boundary);

    try {
      const { responseText, contentType } = await sendBatchWithRetry(
        opts.tokenManager, batchBody, boundary, 'Reconcile delete batch'
      );
      const unaccounted = new Set(offerIds);
      for (const part of parseBatchResponse(responseText, contentType)) {
        const itemIdx = parseInt(part.contentId.replace('item-', ''), 10);
        const offerId = Number.isInteger(itemIdx) ? offerIds[itemIdx] : undefined;
        if (offerId === undefined) continue;
        unaccounted.delete(offerId);
        if ((part.statusCode >= 200 && part.statusCode < 300) || part.statusCode === 404) {
          result.deleted++;
        } else {
          result.errors++;
          const msg = part.body?.error?.message || `HTTP ${part.statusCode}`;
          opts.recordError(`gmc:${offerId}`, `[reconcile delete ${part.statusCode}] ${msg}`);
        }
      }
      for (const offerId of unaccounted) {
        result.errors++;
        opts.recordError(`gmc:${offerId}`, 'No response part returned for reconcile delete by the GMC batch API');
      }
    } catch (error: any) {
      if (error instanceof DestinationError && error.category === 'permanent') throw error;
      result.errors += offerIds.length;
      for (const offerId of offerIds) {
        opts.recordError(`gmc:${offerId}`, error?.message || 'Reconcile delete batch failed');
      }
    }
  };

  try {
    for await (const product of streamLiveGmcProducts(opts.tokenManager, {
      accountId: opts.accountId,
      scope: {
        channel: opts.config.channel || 'online',
        contentLanguage: opts.config.contentLanguage || 'en',
        feedLabel: opts.config.feedLabel || opts.config.targetCountry || 'US',
      },
    })) {
      // The reader lets a product with no data source through; for deleting,
      // only a product positively in this export's data source qualifies.
      if (product.dataSource !== opts.dataSource) continue;
      result.scanned++;
      if (current.has(product.offerId.toLowerCase())) {
        result.kept++;
        continue;
      }
      pending.push(product.offerId);
      if (pending.length >= BATCH_SIZE) await flush();
    }
    await flush();
  } catch (error: any) {
    // Each decision stands on its own, so products already identified are
    // still deleted; the rest are picked up by the next run.
    await flush();
    if (error instanceof DestinationError && error.category === 'permanent') throw error;
    result.errors++;
    opts.recordError('gmc:listing', `Could not list Merchant Center products: ${error?.message || error}`);
  }

  log.info('GMC Adapter', `Delete reconciliation: scanned ${result.scanned}, kept ${result.kept}, ` +
    `deleted ${result.deleted}, errors ${result.errors}`);
  opts.onProgress?.(`Reconciliation removed ${result.deleted.toLocaleString()} products no longer in the feed`);
  return result;
}

// ─── Adapter ─────────────────────────────────────────────────────────────────

export const gmcDestinationAdapter: DestinationAdapter = {
  key: 'gmc',
  displayName: 'Google Merchant Center',
  configFields: [
    { key: 'merchantId', label: 'Merchant ID', required: true },
    { key: 'dataSourceId', label: 'API Data Source ID', required: true },
    { key: 'contentLanguage', label: 'Content language', required: false },
    { key: 'feedLabel', label: 'Feed label', required: false },
    { key: 'targetCountry', label: 'Target country', required: false },
    { key: 'currency', label: 'Currency', required: false },
    { key: 'channel', label: 'Channel', required: false },
  ],

  pushWithoutChanges(config: unknown): boolean {
    return (config as GMCDestinationConfig | null)?.reconcileDeletes === true;
  },

  validateConfig(config: unknown): DestinationValidationResult {
    const c = config as GMCDestinationConfig | null;
    const errors: string[] = [];
    if (!c?.merchantId) errors.push('Merchant ID not configured');
    if (!c?.dataSourceId) {
      errors.push('Data Source ID not configured. Create an API data source in Merchant Center and add it to your export config.');
    }
    return { valid: errors.length === 0, errors };
  },

  renderRow(
    row: TransformedRow,
    config: unknown,
    attributeMapping: DestinationPushInput['attributeMapping'],
    productDetails?: DestinationPushInput['productDetails'],
  ): RenderedDestinationPayload {
    return rowToProductInput(
      row,
      (config ?? {}) as GMCDestinationConfig,
      (attributeMapping ?? []) as AttributeMappingEntry[],
      (productDetails ?? []) as ProductDetailMappingEntry[],
    );
  },

  async push(input: DestinationPushInput): Promise<DestinationPushResult> {
    const validation = this.validateConfig(input.exportConfig);
    if (!validation.valid) {
      throw new DestinationError(validation.errors.join('; '), 'permanent');
    }

    const config = input.exportConfig as GMCDestinationConfig;
    const mapping = input.attributeMapping as AttributeMappingEntry[];
    const productDetails = (input.productDetails as ProductDetailMappingEntry[] | undefined) ?? [];
    if ((!mapping || mapping.length === 0) && productDetails.length === 0) {
      throw new DestinationError(
        "No attribute mapping configured. Map fields in the export's Attribute Mapping tab before running.",
        'permanent'
      );
    }

    const tokenManager = new GmcTokenManager();
    await tokenManager.getToken();

    const accountId = config.merchantId!;
    const dataSource = `accounts/${accountId}/dataSources/${config.dataSourceId}`;

    let upserted = 0;
    let skippedEmpty = 0;
    let totalRetriedParts = 0;
    const perRowErrors: Array<{ unifiedRowKey: string; error: string }> = [];
    const confirmedKeys: string[] = [];
    const confirmedDeleteKeys: string[] = [];
    const skipped: Array<{ unifiedRowKey: string; reason: string }> = [];

    const recordError = (unifiedRowKey: string, error: string) => {
      if (perRowErrors.length < MAX_ERROR_MESSAGES) {
        perRowErrors.push({ unifiedRowKey, error });
      }
    };

    // ── Upserts: consume the delta stream in waves of concurrent batches ────

    input.onProgress?.(`Pushing upserts (${BATCH_SIZE}/batch, ${BATCH_CONCURRENCY} parallel)...`);

    let wave: Array<{ inputs: Record<string, any>[]; keys: string[] }> = [];

    const flushWave = async () => {
      if (wave.length === 0) return;
      const currentWave = wave;
      wave = [];

      const waveResults = await Promise.allSettled(
        currentWave.map(async (batch, batchIdx) => {
          const boundary = `batch_export_${input.runId}_${batchIdx}_${Date.now()}`;
          const batchBody = buildInsertBatchBody(batch.inputs, accountId, dataSource, boundary);
          const { responseText, contentType } = await sendBatchWithRetry(
            tokenManager, batchBody, boundary, `Upsert batch`
          );
          return parseBatchResponse(responseText, contentType);
        })
      );

      for (let b = 0; b < waveResults.length; b++) {
        const waveResult = waveResults[b];
        const batch = currentWave[b];
        if (!waveResult || !batch) continue;

        if (waveResult.status === 'rejected') {
          // A permanent classification sinks the run; anything else is
          // captured per-row and the run continues.
          if (waveResult.reason instanceof DestinationError && waveResult.reason.category === 'permanent') {
            throw waveResult.reason;
          }
          for (const key of batch.keys) {
            recordError(key, waveResult.reason?.message || 'Batch failed');
          }
          continue;
        }

        // Every key sent must come back accounted for. A part whose Content-ID
        // doesn't parse, or a response we couldn't parse at all (no MIME
        // boundary → zero parts), used to leave its rows silently unmentioned:
        // absent from perRowErrors, so the pipeline recorded a pushed hash they
        // never earned and skipped them on every later run. Track what was
        // acknowledged and fail the remainder loudly.
        const unaccounted = new Set(batch.keys);

        for (const part of waveResult.value) {
          const itemIdx = parseInt(part.contentId.replace('item-', ''), 10);
          const rowKey = Number.isInteger(itemIdx) ? batch.keys[itemIdx] : undefined;

          if (rowKey === undefined) {
            // Unattributable part — can't credit or blame a specific row. Leave
            // every key in this batch unaccounted for so all of them get retried.
            log.warn('GMC Adapter', `Unattributable batch part (Content-ID '${part.contentId}', ` +
              `status ${part.statusCode}) — ${batch.keys.length} rows will be retried next run`);
            continue;
          }
          unaccounted.delete(rowKey);

          if (part.statusCode >= 200 && part.statusCode < 300) {
            upserted++;
            confirmedKeys.push(rowKey);
          } else {
            if (part.statusCode === 429 || part.statusCode >= 500) totalRetriedParts++;
            const msg = part.body?.error?.message || `HTTP ${part.statusCode}`;
            recordError(rowKey, `[${part.statusCode}] ${msg}`);
          }
        }

        for (const key of unaccounted) {
          recordError(key, 'No response part returned by the GMC batch API');
        }
      }

      input.onProgress?.(`Upserted ${upserted.toLocaleString()} products so far...`);
    };

    for await (const rows of chunked(input.upserts, BATCH_SIZE)) {
      const inputs: Record<string, any>[] = [];
      const keys: string[] = [];

      for (const row of rows) {
        // The pipeline already rendered every row to compute the delta — reuse
        // it so the bytes hashed are provably the bytes sent.
        const rendered: RenderedDestinationPayload = row.renderedPayload
          ? { payload: row.renderedPayload }
          : rowToProductInput(row, config, mapping, productDetails);
        if (rendered.payload) {
          inputs.push(rendered.payload);
          keys.push(row.unifiedRowKey);
        } else {
          skippedEmpty++;
          skipped.push({
            unifiedRowKey: row.unifiedRowKey,
            reason: rendered.skipReason ?? 'not_renderable',
          });
        }
      }

      if (inputs.length > 0) {
        wave.push({ inputs, keys });
      }
      if (wave.length >= BATCH_CONCURRENCY) {
        await flushWave();
      }
    }
    await flushWave();

    // ── Deletes: rows the delta computation marked as removed ───────────────

    let deleted = 0;
    let deleteBuffer: string[] = [];

    const flushDeletes = async () => {
      if (deleteBuffer.length === 0) return;
      const keys = deleteBuffer;
      deleteBuffer = [];

      const names = keys.map(k => offerIdToProductInputName(k, accountId, config));
      const boundary = `batch_delete_${input.runId}_${Date.now()}`;
      const batchBody = buildDeleteBatchBody(names, dataSource, boundary);

      try {
        const { responseText, contentType } = await sendBatchWithRetry(
          tokenManager, batchBody, boundary, 'Delete batch'
        );
        const results = parseBatchResponse(responseText, contentType);
        const unaccounted = new Set(keys);
        for (const part of results) {
          const itemIdx = parseInt(part.contentId.replace('item-', ''), 10);
          const rowKey = Number.isInteger(itemIdx) ? keys[itemIdx] : undefined;
          if (rowKey === undefined) {
            log.warn('GMC Adapter', `Unattributable delete part (Content-ID '${part.contentId}', ` +
              `status ${part.statusCode}) — ${keys.length} deletes will be retried next run`);
            continue;
          }
          unaccounted.delete(rowKey);
          // 404 = already gone at destination — treat as deleted.
          if ((part.statusCode >= 200 && part.statusCode < 300) || part.statusCode === 404) {
            deleted++;
            confirmedDeleteKeys.push(rowKey);
          } else {
            const msg = part.body?.error?.message || `HTTP ${part.statusCode}`;
            recordError(rowKey, `[delete ${part.statusCode}] ${msg}`);
          }
        }
        for (const key of unaccounted) {
          recordError(key, 'No response part returned for delete by the GMC batch API');
        }
      } catch (error: any) {
        if (error instanceof DestinationError && error.category === 'permanent') throw error;
        for (const key of keys) {
          recordError(key, error?.message || 'Delete batch failed');
        }
      }

      input.onProgress?.(`Deleted ${deleted.toLocaleString()} products so far...`);
    };

    // A delete addressed by row key only reaches the product when the offerId
    // IS the row key. With a mapped offerId (SKU, variant_id, ...) it 404s, the
    // 404 reads as "already gone", and the product stays live for good. With
    // reconciliation on, the live account decides what to delete instead, so
    // these are released from pushed state without being sent.
    let reconciliation: ReconcileResult | null = null;
    if (config.reconcileDeletes) {
      for await (const del of input.deletes) confirmedDeleteKeys.push(del.unifiedRowKey);
      reconciliation = await reconcileDeletes({
        tokenManager, accountId, dataSource, config,
        currentRows: input.currentRows ?? [],
        unsendableCount: input.unsendableCount ?? 0,
        runId: input.runId,
        recordError,
        onProgress: input.onProgress,
      });
      deleted = reconciliation.deleted;
    } else {
      for await (const del of input.deletes) {
        deleteBuffer.push(del.unifiedRowKey);
        if (deleteBuffer.length >= BATCH_SIZE) {
          await flushDeletes();
        }
      }
      await flushDeletes();
    }

    return {
      upserted,
      deleted,
      perRowErrors,
      confirmedKeys,
      confirmedDeleteKeys,
      skipped,
      externalResponseSummary: {
        destination: 'gmc',
        accountId,
        dataSource,
        skippedEmptyAfterMapping: skippedEmpty,
        partsRetried: totalRetriedParts,
        ...(reconciliation ? { reconciliation } : {}),
      },
    };
  },
};

registerDestinationAdapter(gmcDestinationAdapter);