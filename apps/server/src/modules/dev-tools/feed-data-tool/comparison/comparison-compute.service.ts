// apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-compute.service.ts
//
// Computes a full comparison of an export's rendered output against what
// Merchant Center is currently serving. Runs on the feed-data-tool worker
// (Cloud Run, 1800s) — never on App Engine, which is an F4 with max_instances 2
// and has no business holding a multi-minute job.
//
// Three passes, each memory-bounded:
//
//   A  page live GMC products to a local NDJSON file, keeping only a
//      byte-offset map in memory (~10-15 MB at 100k items, versus the hundreds
//      of MB the products themselves would cost)
//   B  stream our rendered rows, seek each match out of that file, diff, and
//      write one index line plus one detail record per item
//   C  whatever offsets were never consumed are products this export no longer
//      produces — the "will be removed" set
//
// Peak resident memory is the offset map plus one product, regardless of feed
// size.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { feedExportsService, parseDestinationConfig } from '../exports.service';
import { computeSourceFingerprint } from './comparison-fingerprint';
import { DestinationError } from '../destinations/destination-adapter';
import { GmcTokenManager } from '../destinations/gmc-merchant-api';
import { streamLiveGmcProducts } from '../destinations/gmc-live-reader';
import { buildExportRenderContext, streamRenderedExportRows } from '../pipelines/export-render';
import { compareGmcProduct } from './gmc-field-compare';
import { comparisonPaths, writeManifest, writeLatestPointer, uploadArtifactFile, statusToCode, NdjsonGzWriter, COMPARISON_SHARD_SIZE } from './comparison-artifact';
import type {
  ExportComparisonManifest,
  ExportComparisonCounts,
  ExportComparisonFieldSummary,
  ExportComparisonItemStatus,
  ExportComparisonFieldState,
  GMCDestinationConfig,
  LiveGmcSkipReason,
  ExportRenderStats,
  ComparisonIndexLine,
  ComparisonDetailLine,
  RunComparisonParams,
} from '@argos/types';

/**
 * Hard ceilings. Past these the run fails with a message naming the number,
 * rather than exhausting the worker — an OOM kill leaves no diagnosis at all.
 */
export const COMPARISON_MAX_LIVE_PRODUCTS = 500_000;
export const COMPARISON_MAX_ITEMS = 1_000_000;

const HEARTBEAT_INTERVAL_MS = 5000;


function emptyCounts(): ExportComparisonCounts {
  return {
    totalItems: 0,
    unchanged: 0,
    changed: 0,
    new: 0,
    missingInExport: 0,
    notSendable: 0,
    changedMinorOnly: 0,
    duplicateOfferIds: 0,
    liveScanned: 0,
    liveOutOfScope: 0,
    liveOtherDataSource: 0,
  };
}

/** The attributes this export actually writes — the comparable surface. */
function resolveManagedFields(
  mappings: Array<{ gmcField: string }>,
  productDetailCount: number
): string[] {
  const fields = new Set<string>();
  for (const m of mappings) {
    if (m.gmcField && m.gmcField !== 'offerId') fields.add(m.gmcField);
  }
  if (productDetailCount > 0) fields.add('productDetails');
  return Array.from(fields).sort();
}

export async function runExportGmcComparison(
  params: RunComparisonParams
): Promise<ExportComparisonManifest> {
  const { exportId, collectionId, comparisonId } = params;

  const exportRow = await feedExportsService.getExport(exportId);
  if (!exportRow) throw new DestinationError(`Export ${exportId} not found.`, 'permanent');
  if (exportRow.destination !== 'gmc') {
    throw new DestinationError(
      'Comparison is only available for Google Merchant Center exports.',
      'permanent'
    );
  }

  const destinationConfig = parseDestinationConfig(exportRow.destination_config) as
    | GMCDestinationConfig
    | null;

  if (!destinationConfig?.merchantId) {
    throw new DestinationError('This export has no Merchant Center account configured.', 'permanent');
  }

  const ctx = await buildExportRenderContext({
    collectionId,
    exportId,
    destination: exportRow.destination,
    destinationConfig,
  });

  const managedFields = resolveManagedFields(
    ctx.attributeMapping as Array<{ gmcField: string }>,
    ctx.productDetails.length
  );
  if (managedFields.length === 0) {
    throw new DestinationError(
      'This export has no attribute mapping, so there is nothing to compare.',
      'permanent'
    );
  }

  const channel = destinationConfig.channel || 'online';
  const contentLanguage = destinationConfig.contentLanguage || 'en';
  const feedLabel = destinationConfig.feedLabel || destinationConfig.targetCountry || 'US';

  const counts = emptyCounts();
  const fieldSummary = new Map<string, ExportComparisonFieldSummary>(
    managedFields.map(f => [f, { field: f, same: 0, changed: 0, added: 0, removed: 0, absent: 0 }])
  );

  const manifest: ExportComparisonManifest = {
    comparisonId,
    exportId,
    exportName: exportRow.name,
    dataCollectionId: collectionId,
    status: 'running',
    phase: 'fetching_live',
    startedAt: new Date().toISOString(),
    heartbeatAt: new Date().toISOString(),
    scope: {
      merchantId: destinationConfig.merchantId,
      dataSourceId: destinationConfig.dataSourceId ?? '',
      channel,
      contentLanguage,
      feedLabel,
      // products.list returns what Merchant Center serves, after supplemental
      // feeds and its own rules — so a difference is not automatically ours.
      processedProducts: true,
    },
    fields: managedFields,
    fieldSummary: Array.from(fieldSummary.values()),
    counts,
    shardCount: 0,
    shardSize: COMPARISON_SHARD_SIZE,
    sourceFingerprint: '',
    schemaVersion: 1,
  };

  let lastHeartbeat = 0;
  const heartbeat = async (force = false): Promise<void> => {
    const now = Date.now();
    if (!force && now - lastHeartbeat < HEARTBEAT_INTERVAL_MS) return;
    lastHeartbeat = now;
    manifest.heartbeatAt = new Date().toISOString();
    manifest.counts = counts;
    await writeManifest(exportId, manifest);
  };

  await heartbeat(true);
  // Publish the pointer now, not on success. Until this exists the read side
  // cannot find this run at all, so everything that happens from here on —
  // progress, and any failure below — would be written to a manifest nothing
  // ever looks up. Artifacts are immutable per comparisonId, so re-pointing
  // is safe: the previous run's files are untouched.
  await writeLatestPointer(exportId, comparisonId);

  const paths = comparisonPaths(exportId, comparisonId);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `fdt-cmp-${comparisonId}-`));
  const livePath = path.join(tmpDir, 'live.ndjson');
  const indexLocal = path.join(tmpDir, 'index.ndjson.gz');

  const shardWriters: NdjsonGzWriter[] = [];
  let indexWriter: NdjsonGzWriter | null = null;

  try {
    // ── Pass A — snapshot the live feed to disk, keep only offsets ──────────
    const tokenManager = new GmcTokenManager();
    const liveFd = fs.openSync(livePath, 'w');
    /** offerId (lower-cased) → where its JSON sits in livePath. */
    const liveOffsets = new Map<string, { offset: number; length: number; offerId: string }>();
    let liveCursor = 0;

    try {
      for await (const product of streamLiveGmcProducts(tokenManager, {
        accountId: destinationConfig.merchantId,
        scope: { channel, contentLanguage, feedLabel },
        dataSource: destinationConfig.dataSourceId || undefined,
        onProgress: scanned => { counts.liveScanned = scanned; },
        onSkipped: (reason: LiveGmcSkipReason) => {
          if (reason === 'out_of_scope') counts.liveOutOfScope++;
          else if (reason === 'other_data_source') counts.liveOtherDataSource++;
        },
      })) {
        if (liveOffsets.size >= COMPARISON_MAX_LIVE_PRODUCTS) {
          throw new DestinationError(
            `This Merchant Center account has more than ${COMPARISON_MAX_LIVE_PRODUCTS.toLocaleString()} ` +
            `products in scope, which is above the comparison limit.`,
            'permanent'
          );
        }
        const line = Buffer.from(JSON.stringify(product.productAttributes) + '\n', 'utf8');
        fs.writeSync(liveFd, line);
        liveOffsets.set(product.offerId.toLowerCase(), {
          offset: liveCursor,
          length: line.length - 1,
          offerId: product.offerId,
        });
        liveCursor += line.length;
        await heartbeat();
      }
    } finally {
      fs.closeSync(liveFd);
    }

    // ── Pass B — stream our rendered rows and join ──────────────────────────
    manifest.phase = 'rendering';
    await heartbeat(true);

    const liveRead = fs.openSync(livePath, 'r');
    indexWriter = new NdjsonGzWriter(indexLocal);

    const readLive = (entry: { offset: number; length: number }): Record<string, any> | null => {
      const buf = Buffer.allocUnsafe(entry.length);
      fs.readSync(liveRead, buf, 0, entry.length, entry.offset);
      try {
        return JSON.parse(buf.toString('utf8'));
      } catch {
        return null;
      }
    };

    const currentShard = (): NdjsonGzWriter => {
      const idx = Math.floor(counts.totalItems / COMPARISON_SHARD_SIZE);
      if (!shardWriters[idx]) {
        shardWriters[idx] = new NdjsonGzWriter(path.join(tmpDir, `details-${idx}.gz`));
      }
      return shardWriters[idx]!;
    };

    const seenOfferIds = new Set<string>();

    const emit = async (
      itemId: string,
      status: ExportComparisonItemStatus,
      fields: Array<{ field: string; state: string; reason?: string; liveValue: string | null; nextValue: string | null; truncated?: boolean }>,
      unmanagedLiveFields: Array<{ field: string; liveValue: string }>,
      extra: { skipReason?: string; caseMismatch?: boolean } = {}
    ): Promise<void> => {
      const shardIndex = Math.floor(counts.totalItems / COMPARISON_SHARD_SIZE);
      const shard = currentShard();

      let changedCount = 0;
      let minorCount = 0;
      let stateString = '';
      for (const field of managedFields) {
        const f = fields.find(x => x.field === field);
        const state = (f?.state ?? '.') as ExportComparisonFieldState;
        stateString += state;
        const summary = fieldSummary.get(field)!;
        if (state === '=') summary.same++;
        else if (state === '~') { summary.changed++; changedCount++; if (f?.reason) minorCount++; }
        else if (state === '+') { summary.added++; changedCount++; }
        else if (state === '-') { summary.removed++; changedCount++; }
        else summary.absent++;
      }

      const detail: ComparisonDetailLine = {
        itemId,
        status,
        fields,
        unmanagedLiveFields,
        ...(extra.skipReason ? { skipReason: extra.skipReason } : {}),
        ...(extra.caseMismatch ? { caseMismatch: true } : {}),
      };
      if (!shard.write(detail)) await shard.drain();

      const indexLine: ComparisonIndexLine = {
        i: itemId,
        s: statusToCode(status),
        c: changedCount,
        m: minorCount,
        f: stateString,
        d: shardIndex,
      };
      if (!indexWriter!.write(indexLine)) await indexWriter!.drain();

      counts.totalItems++;
      if (status === 'unchanged') counts.unchanged++;
      else if (status === 'changed') {
        counts.changed++;
        if (changedCount > 0 && minorCount === changedCount) counts.changedMinorOnly++;
      } else if (status === 'new') counts.new++;
      else if (status === 'missing_in_export') counts.missingInExport++;
      else if (status === 'not_sendable') counts.notSendable++;
    };

    try {
      const stats: ExportRenderStats = {
        rowsEvaluated: 0,
        rowsExcludedByTransformers: 0,
        rowsExcludedByFilter: 0,
        rowsGeneratedByExpansion: 0,
        transformerMatchCounts: new Map(),
      };

      for await (const row of streamRenderedExportRows(ctx, stats)) {
        if (counts.totalItems >= COMPARISON_MAX_ITEMS) {
          throw new DestinationError(
            `This export produces more than ${COMPARISON_MAX_ITEMS.toLocaleString()} items, ` +
            `which is above the comparison limit.`,
            'permanent'
          );
        }

        if (!row.rendered.payload) {
          await emit(row.unifiedRowKey, 'not_sendable', [], [], {
            skipReason: row.rendered.skipReason ?? 'unknown',
          });
          await heartbeat();
          continue;
        }

        const offerId = String(row.rendered.payload.offerId ?? row.unifiedRowKey);
        const key = offerId.toLowerCase();

        if (seenOfferIds.has(key)) counts.duplicateOfferIds++;
        seenOfferIds.add(key);

        const next = row.rendered.payload.productAttributes ?? {};
        const entry = liveOffsets.get(key);

        if (!entry) {
          const { fields, unmanagedLiveFields } = compareGmcProduct({
            live: null,
            next,
            managedFields,
            config: destinationConfig,
          });
          await emit(offerId, 'new', fields, unmanagedLiveFields);
        } else {
          const live = readLive(entry);
          const { fields, unmanagedLiveFields } = compareGmcProduct({
            live,
            next,
            managedFields,
            config: destinationConfig,
          });
          const differs = fields.some(f => f.state !== '=' && f.state !== '.');
          await emit(
            offerId,
            differs ? 'changed' : 'unchanged',
            fields,
            unmanagedLiveFields,
            entry.offerId !== offerId ? { caseMismatch: true } : {}
          );
          liveOffsets.delete(key);
        }

        await heartbeat();
      }

      // ── Pass C — anything still in the map is no longer produced ──────────
      for (const [, entry] of liveOffsets) {
        const live = readLive(entry);
        const { fields, unmanagedLiveFields } = compareGmcProduct({
          live,
          next: null,
          managedFields,
          config: destinationConfig,
        });
        await emit(entry.offerId, 'missing_in_export', fields, unmanagedLiveFields);
        await heartbeat();
      }
    } finally {
      fs.closeSync(liveRead);
    }

    // ── Finalize ───────────────────────────────────────────────────────────
    manifest.phase = 'writing';
    await heartbeat(true);

    await indexWriter.close();
    indexWriter = null;
    for (const w of shardWriters) {
      if (w) await w.close();
    }

    await uploadArtifactFile(indexLocal, paths.index);
    for (let i = 0; i < shardWriters.length; i++) {
      const w = shardWriters[i];
      if (w) await uploadArtifactFile(w.localPath, paths.shard(i));
    }

    manifest.shardCount = shardWriters.length;
    manifest.fieldSummary = Array.from(fieldSummary.values());
    manifest.counts = counts;
    manifest.sourceFingerprint = await computeSourceFingerprint(
      exportId,
      collectionId,
      destinationConfig
    );
    manifest.status = 'completed';
    manifest.phase = 'done';
    manifest.finishedAt = new Date().toISOString();
    await writeManifest(exportId, manifest);
    // The pointer already names this run — published at start so progress and
    // failures are visible — so completing needs only the manifest write.

    return manifest;
  } catch (error: any) {
    manifest.status = 'failed';
    manifest.error = error?.message ?? String(error);
    manifest.finishedAt = new Date().toISOString();
    manifest.counts = counts;
    // Recorded before rethrowing so the UI can show why rather than spinning.
    await writeManifest(exportId, manifest).catch(() => { /* best effort */ });
    throw error;
  } finally {
    if (indexWriter) await indexWriter.close().catch(() => { /* best effort */ });
    for (const w of shardWriters) {
      if (w) await w.close().catch(() => { /* best effort */ });
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
