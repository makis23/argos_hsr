// apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize.service.ts

import crypto from 'crypto';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { fieldMappingService } from '../field-mapping.service';
import { feedDataViewService } from '../dataview.service';
import { feedImportsService } from '../imports.service';
import { feedTransformersService, getTransformerTargetFields } from '../transformers.service';
import {
  computeCollectionFingerprint,
  getLastCollectionFingerprint,
} from './staging-fingerprint';
import {
  buildPayloadProjection,
  buildRowKeyExpression,
  chooseBucketCount,
} from './staging-projection';
import type { DataViewConfig, MaterializeErrorCategory, MaterializeResult, MaterializeOptions } from '@argos/types';
import { log } from '../../../../utils/log';
import { bumpCollectionContentVersion } from '../../../../services/feed-data-tool-worker/lib/lock';

// Locking is NOT handled here — the import pipeline (phase 5) claims
// feed_collection_lock before calling materializeCollection and releases it
// after. This service is the pure merge+map operation of §5.1 Phase B (b–h).


export class MaterializeError extends Error {
  readonly category: MaterializeErrorCategory;

  constructor(message: string, category: MaterializeErrorCategory) {
    super(message);
    this.name = 'MaterializeError';
    this.category = category;
  }
}




interface StagingRow extends RowDataPacket {
  staging_id: number;
  row_key: string;
  imported_by_run_id: string;
  payload: string | Record<string, any>;
}

interface ImportMetaRow extends RowDataPacket {
  id: number;
  name: string;
  is_enabled: number;
  type: string;
  row_handling: string;
  concat_delimiter: string;
  item_count: number | null;
}

const READ_BATCH_SIZE = 2000;
const WRITE_BATCH_SIZE = 500;
const UNMATCHED_KEYS_CAP = 200;

// ─── Canonical hashing ───────────────────────────────────────────────────────
// Key-order-independent so semantically identical payloads always produce
// the same mapped_hash (delta detection depends on it).

function canonicalStringify(value: any): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeMappedHash(payload: Record<string, any>): string {
  return crypto.createHash('sha256').update(canonicalStringify(payload)).digest('hex');
}

// ─── Service ─────────────────────────────────────────────────────────────────

export class MaterializeService {









  async materializeCollection(
    dataCollectionId: number,
    runId: string,
    onProgress?: (message: string) => void,
    options: MaterializeOptions = {}
  ): Promise<MaterializeResult> {
    // Drop mappings for source columns that no longer exist before resolving
    // the merge config, so a scheduled run self-cleans without anyone having to
    // open the Field Mapping screen.
    await this.pruneRemovedFieldsForCollection(dataCollectionId, onProgress);

    const config = await this.resolveMergeConfig(dataCollectionId);

    const primaryImportId = config.primaryImportId!;
    const primaryKeyField = config.primaryKeyField ?? null;
 
    const importIds = config.selectedColumns.map(s => s.importId);
    const [importRows] = await argosPool.query<ImportMetaRow[]>(
      `SELECT id, name, is_enabled, type, row_handling, concat_delimiter, item_count
         FROM feed_import WHERE id IN (?)`,
      [importIds]
    );
    const importMeta = new Map<number, ImportMetaRow>(importRows.map(r => [r.id, r]));
 
    const normalizeType = (t: string | null | undefined): 'data_feed' | 'left_join' | 'full_join' => {
      if (t === 'main' || t === 'data_feed') return 'data_feed';
      if (t === 'full_join') return 'full_join';
      return 'left_join';
    };
 
    const isEmpty = (v: any): boolean => v === undefined || v === null || v === '';
 
    const dataFeedSelections = config.selectedColumns
      .filter(s => normalizeType(importMeta.get(s.importId)?.type) === 'data_feed')
      .sort((a, b) =>
        a.importId === primaryImportId ? -1 :
        b.importId === primaryImportId ? 1 :
        a.importId - b.importId
      );
    const joinSelections = config.selectedColumns
      .filter(s => normalizeType(importMeta.get(s.importId)?.type) !== 'data_feed');
 
    if (dataFeedSelections.length === 0) {
      const primarySelection = config.selectedColumns.find(s => s.importId === primaryImportId);
      if (!primarySelection) {
        throw new MaterializeError(
          'Collection has no data feed import in the data view. Set at least one import to type "Data Feed".',
          'permanent'
        );
      }
      dataFeedSelections.push(primarySelection);
      const idx = joinSelections.findIndex(s => s.importId === primaryImportId);
      if (idx >= 0) joinSelections.splice(idx, 1);
    }
 
    let rowsRead = 0;
    let rowsAddedByFullJoin = 0;
    let rowsAddedByExpansion = 0;

    // Per-data-feed tallies, checked after the merge — see the guard below.
    const dataFeedRowsRead = new Map<number, number>();
 
    type UnifiedEntry = {
      payload: Record<string, any>;
      contributing: Array<{ importId: number; stagingId: number; importedByRunId: string }>;
    };
 
    // unified_row_key → { payload, contributing }
    let unified = new Map<string, UnifiedEntry>();

    // importId → raw staging keys seen this run — used after the merge to
    // keep the cached source-column schema and Field Execution Order in
    // sync with what actually materialized (local var: materializeService
    // is a singleton and must stay concurrency-safe across collections).
    const rawKeysByImport = new Map<number, string[]>();

    // Field mappings drive both the SQL projection and the row-key expression,
    // so they are resolved once here rather than per staging read.
    const internalToSource = new Map<number, Map<string, string>>();
    for (const selection of config.selectedColumns) {
      internalToSource.set(
        selection.importId,
        await fieldMappingService.buildInternalToSourceMap(selection.importId)
      );
    }

    // ── Skip check: is every input identical to the last completed run? ──────
    // The merge is dominated by reading and parsing staging payloads, and that
    // cost is paid whether or not the result changes. Imports on an hourly
    // schedule whose source is updated daily re-derive a byte-identical view
    // most of the time.
    const collectionFingerprint = await computeCollectionFingerprint(
      config.selectedColumns.map(s => {
        const meta = importMeta.get(s.importId);
        return {
          importId: s.importId,
          type: meta?.type ?? null,
          rowHandling: meta?.row_handling ?? null,
          concatDelimiter: meta?.concat_delimiter ?? null,
          isEnabled: meta?.is_enabled ?? 0,
          selectedColumns: s.columns,
          internalToSource: internalToSource.get(s.importId) ?? new Map(),
        };
      }),
      config
    );

    if (!options.force && collectionFingerprint) {
      const previous = await getLastCollectionFingerprint(dataCollectionId);
      if (previous && previous === collectionFingerprint) {
        const [viewCount] = await argosPool.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM feed_materialized_row WHERE data_collection_id = ?`,
          [dataCollectionId]
        );
        const totalUnifiedRows = Number(viewCount[0]?.n ?? 0);
        onProgress?.(`Inputs unchanged since the last materialize — skipped (${totalUnifiedRows.toLocaleString()} rows already current).`);
        return {
          rowsRead: 0,
          totalUnifiedRows,
          rowsUpserted: 0,
          rowsUnchangedByHash: totalUnifiedRows,
          rowsDeleted: 0,
          rowsAddedByFullJoin: 0,
          rowsAddedByExpansion: 0,
          unmatchedSupplementary: [],
          skipped: true,
          collectionFingerprint,
          buckets: 0,
        };
      }
    }

    // ── Torn-staging guard ──────────────────────────────────────────────────
    // The delete pass below removes every view row whose key is absent from the
    // merge, so a data feed that reads back empty silently erases everything it
    // contributes. Phase A no longer empties live staging — it fills a shadow
    // table that is swapped live, with item_count, under the collection lock —
    // so a live table that reads empty while item_count says otherwise is an
    // anomaly (a manual truncate, a restore), not a refresh in progress. Kept
    // as the last line of defence for the view.
    //
    // Checked up front on COUNT(*) alone — cheap, and it aborts before any
    // bucket has written rather than partway through.
    for (const selection of dataFeedSelections) {
      const meta = importMeta.get(selection.importId);
      if (!meta || meta.is_enabled === 0) continue;
      const lastKnownCount = Number(meta.item_count ?? 0);
      if (lastKnownCount <= 0) continue;

      const staged = await this.countStagingRows(selection.importId);
      if (staged > 0) continue;

      throw new MaterializeError(
        `Data feed "${meta.name ?? selection.importId}" staged 0 rows but last imported ` +
        `${lastKnownCount.toLocaleString()}. Its staging table is mid-refresh or was left ` +
        `truncated by a failed run — materializing now would delete every row it ` +
        `contributes to the view.`,
        'retryable'
      );
    }

    // ── Bucketing ───────────────────────────────────────────────────────────
    // The merge holds every unified row of the collection in memory at once, so
    // peak heap tracks collection size, not batch size: Mojo's 91,677 rows
    // measured ~3.3 GB against a 3,584 MB cap. Splitting the key space into
    // buckets bounds that to roughly one bucket's worth, at the cost of
    // re-scanning staging once per bucket — which is cheap, because the scan
    // only evaluates the key expression and ships the matching rows.
    //
    // Rows that must merge share a unified key, and the bucket is derived from
    // that key, so they always land in the same pass.
    const bucketCount = chooseBucketCount(await this.totalStagingMb(importIds));
    if (bucketCount > 1) {
      onProgress?.(`Merging in ${bucketCount} passes to bound peak memory...`);
    }

    // Key → hash for the whole collection. Only keys and hashes, never payloads,
    // so this stays small (~10 MB at 100k rows) and is loaded once rather than
    // per bucket. Entries are removed as buckets claim them; whatever remains
    // after the last pass is what no longer exists in staging.
    const existingHashes = await this.loadExistingHashes(dataCollectionId);

    let rowsUpserted = 0;
    let rowsUnchangedByHash = 0;
    let totalUnifiedRows = 0;
    const now = new Date();
    let upsertBatch: any[][] = [];

    // The content version moves before the first write and again after the
    // last. An export that reads the view mid-write records the first value,
    // so the second makes its next scheduled run do the work; and a run that
    // dies part-way has still moved the version past anything an export
    // recorded before it started.
    let viewChanging = false;
    const markViewChanging = async () => {
      if (viewChanging) return;
      viewChanging = true;
      await bumpCollectionContentVersion(dataCollectionId);
    };

    const flushUpserts = async () => {
      if (upsertBatch.length === 0) return;
      await markViewChanging();
      const placeholders = upsertBatch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
      await argosPool.query(
        `INSERT INTO feed_materialized_row
           (data_collection_id, unified_row_key, mapped_payload, mapped_hash,
            contributing_imports, materialized_at, materialized_by_run_id)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE
           mapped_payload = VALUES(mapped_payload),
           mapped_hash = VALUES(mapped_hash),
           contributing_imports = VALUES(contributing_imports),
           materialized_at = VALUES(materialized_at),
           materialized_by_run_id = VALUES(materialized_by_run_id)`,
        upsertBatch.flat()
      );
      upsertBatch = [];
    };

    // Unmatched tallies span every bucket, so they accumulate here and the
    // merge report is written once after the last pass.
    const unmatchedByImport = new Map<number, { importName: string; count: number; keys: string[] }>();

    for (let bucket = 0; bucket < bucketCount; bucket++) {
      if (bucketCount > 1) {
        onProgress?.(`Pass ${bucket + 1} of ${bucketCount}...`);
      }
      unified = new Map<string, UnifiedEntry>();

      // ── b + c + d: read staging per data feed, apply field mappings ─────────

      for (const selection of dataFeedSelections) {
        const feedImportId = selection.importId;
        const meta = importMeta.get(feedImportId);
        if (!meta || meta.is_enabled === 0) continue;

        onProgress?.(`Loading data feed "${meta.name}"...`);
        dataFeedRowsRead.set(feedImportId, 0);

        const feedJoin = config.joins?.find(
          j => j.sourceImportId === feedImportId || j.targetImportId === feedImportId
        );
        const feedKeyField = feedJoin
          ? (feedJoin.sourceImportId === feedImportId ? feedJoin.sourceColumn : feedJoin.targetColumn)
          : null;

        for await (const mapped of this.readStagingRows({
          importId: feedImportId,
          wanted: selection.columns,
          internalToSource: internalToSource.get(feedImportId) ?? new Map(),
          primaryKeyField,
          joinKeyField: feedKeyField,
          bucketCount,
          bucket,
        })) {
          rowsRead++;
          dataFeedRowsRead.set(feedImportId, (dataFeedRowsRead.get(feedImportId) ?? 0) + 1);
          const key = mapped.rowKey;
          const existing = unified.get(key);
 
          if (!existing) {
            unified.set(key, {
              payload: mapped.payload,
              contributing: [{
                importId: feedImportId,
                stagingId: mapped.stagingId,
                importedByRunId: mapped.importedByRunId,
              }],
            });
          } else {
            for (const [field, value] of Object.entries(mapped.payload)) {
              if (isEmpty(existing.payload[field])) {
                existing.payload[field] = value;
              }
            }
            existing.contributing.push({
              importId: feedImportId,
              stagingId: mapped.stagingId,
              importedByRunId: mapped.importedByRunId,
            });
          }
        }
      }
 
      // ── e: merge join imports according to their join type and row handling ─

      for (const selection of joinSelections) {
        const suppImportId = selection.importId;
        const meta = importMeta.get(suppImportId);
        if (!meta || meta.is_enabled === 0) continue;
 
        const joinType = normalizeType(meta.type);
        const rowHandling = meta.row_handling === 'concatenate' || meta.row_handling === 'expand'
          ? meta.row_handling
          : 'none';
        const delimiter = meta.concat_delimiter && meta.concat_delimiter.length > 0
          ? meta.concat_delimiter
          : ',';
 
        const joinConfig = config.joins?.find(
          j => j.sourceImportId === suppImportId || j.targetImportId === suppImportId
        );
        if (!joinConfig) {
          // Supplementary import with no join — cannot be merged; a config
          // problem the user must fix (§5.5 permanent).
          throw new MaterializeError(
            `Import "${meta.name}" has no join configured in the data view. Configure a join or remove it from the view.`,
            'permanent'
          );
        }
        const suppKeyField = joinConfig.sourceImportId === suppImportId
          ? joinConfig.sourceColumn
          : joinConfig.targetColumn;
        const baseKeyField = joinConfig.sourceImportId === suppImportId
          ? joinConfig.targetColumn
          : joinConfig.sourceColumn;
 
        onProgress?.(`Merging "${meta.name}"...`);
 
        const unmatchedKeys: string[] = [];
        let unmatchedCount = 0;
 
        // Match-value index: unified keys may be suffixed by a previous
        // expansion pass, so matching goes through the join value, never the
        // map key directly.
        const index = new Map<string, string[]>();
        for (const [ukey, entry] of unified) {
          const matchKey = this.resolveRowKey(entry.payload, primaryKeyField, baseKeyField, ukey);
          const list = index.get(matchKey);
          if (list) list.push(ukey); else index.set(matchKey, [ukey]);
        }
 
        if (rowHandling === 'expand') {
          const groups = new Map<string, Array<{
            payload: Record<string, any>;
            stagingId: number;
            importedByRunId: string;
            externalRowKey: string;
          }>>();
 
          for await (const mapped of this.readStagingRows({
            importId: suppImportId,
            wanted: selection.columns,
            internalToSource: internalToSource.get(suppImportId) ?? new Map(),
            primaryKeyField,
            joinKeyField: suppKeyField,
            bucketCount,
            bucket,
          })) {
            rowsRead++;
            const key = mapped.rowKey;
            const list = groups.get(key);
            if (list) list.push(mapped); else groups.set(key, [mapped]);
          }
 
          const mergeOverwrite = (base: UnifiedEntry, supp: { payload: Record<string, any> }): Record<string, any> => {
            const payload = { ...base.payload };
            for (const [field, value] of Object.entries(supp.payload)) {
              if (field === suppKeyField) continue;
              if (primaryKeyField && field === primaryKeyField) continue;
              if (!isEmpty(value)) {
                payload[field] = value;
              } else if (payload[field] === undefined) {
                payload[field] = null;
              }
            }
            return payload;
          };
 
          const consumed = new Set<string>();
          const expanded = new Map<string, UnifiedEntry>();
 
          for (const [ukey, entry] of unified) {
            const matchKey = this.resolveRowKey(entry.payload, primaryKeyField, baseKeyField, ukey);
            const matches = groups.get(matchKey);
 
            if (!matches) {
              expanded.set(ukey, entry);
              continue;
            }
            consumed.add(matchKey);
 
            if (matches.length === 1) {
              const m = matches[0]!;
              entry.payload = mergeOverwrite(entry, m);
              entry.contributing.push({
                importId: suppImportId,
                stagingId: m.stagingId,
                importedByRunId: m.importedByRunId,
              });
              expanded.set(ukey, entry);
            } else {
              for (const m of matches) {
                expanded.set(`${ukey}::${m.externalRowKey}`, {
                  payload: mergeOverwrite(entry, m),
                  contributing: [
                    ...entry.contributing,
                    { importId: suppImportId, stagingId: m.stagingId, importedByRunId: m.importedByRunId },
                  ],
                });
              }
              rowsAddedByExpansion += matches.length - 1;
            }
          }
 
          for (const [gKey, matches] of groups) {
            if (consumed.has(gKey)) continue;
 
            if (joinType === 'full_join') {
              const multi = matches.length > 1;
              for (const m of matches) {
                const payload = { ...m.payload };
                if (primaryKeyField && isEmpty(payload[primaryKeyField])) payload[primaryKeyField] = gKey;
                if (baseKeyField && isEmpty(payload[baseKeyField])) payload[baseKeyField] = gKey;
                expanded.set(multi ? `${gKey}::${m.externalRowKey}` : gKey, {
                  payload,
                  contributing: [
                    { importId: suppImportId, stagingId: m.stagingId, importedByRunId: m.importedByRunId },
                  ],
                });
                rowsAddedByFullJoin++;
              }
            } else {
              unmatchedCount += matches.length;
              if (unmatchedKeys.length < UNMATCHED_KEYS_CAP) unmatchedKeys.push(gKey);
            }
          }
 
          unified = expanded;
        } else {
          const seenKeys = new Set<string>();
 
          for await (const mapped of this.readStagingRows({
            importId: suppImportId,
            wanted: selection.columns,
            internalToSource: internalToSource.get(suppImportId) ?? new Map(),
            primaryKeyField,
            joinKeyField: suppKeyField,
            bucketCount,
            bucket,
          })) {
            rowsRead++;
            const key = mapped.rowKey;
            const targetKeys = index.get(key);
 
            if (!targetKeys || targetKeys.length === 0) {
              if (joinType === 'full_join') {
                const payload = { ...mapped.payload };
                if (primaryKeyField && isEmpty(payload[primaryKeyField])) payload[primaryKeyField] = key;
                if (baseKeyField && isEmpty(payload[baseKeyField])) payload[baseKeyField] = key;
                unified.set(key, {
                  payload,
                  contributing: [{
                    importId: suppImportId,
                    stagingId: mapped.stagingId,
                    importedByRunId: mapped.importedByRunId,
                  }],
                });
                index.set(key, [key]);
                seenKeys.add(key);
                rowsAddedByFullJoin++;
              } else {
                unmatchedCount++;
                if (unmatchedKeys.length < UNMATCHED_KEYS_CAP) unmatchedKeys.push(key);
              }
              continue;
            }
 
            const isRepeatMatch = seenKeys.has(key);
            seenKeys.add(key);
 
            for (const targetKey of targetKeys) {
              const target = unified.get(targetKey);
              if (!target) continue;
 
              for (const [field, value] of Object.entries(mapped.payload)) {
                const existing = target.payload[field];
                if (isEmpty(existing)) {
                  target.payload[field] = value;
                } else if (
                  rowHandling === 'concatenate' &&
                  isRepeatMatch &&
                  field !== suppKeyField &&
                  !isEmpty(value)
                ) {
                  target.payload[field] = `${existing}${delimiter}${value}`;
                }
              }
              target.contributing.push({
                importId: suppImportId,
                stagingId: mapped.stagingId,
                importedByRunId: mapped.importedByRunId,
              });
            }
          }
        }
 
        // Accumulated across buckets; the merge report is written once, after the
        // last pass, so it reflects the whole collection rather than one slice.
        const tally = unmatchedByImport.get(suppImportId)
          ?? { importName: meta.name, count: 0, keys: [] };
        tally.count += unmatchedCount;
        for (const k of unmatchedKeys) {
          if (tally.keys.length >= UNMATCHED_KEYS_CAP) break;
          tally.keys.push(k);
        }
        unmatchedByImport.set(suppImportId, tally);
      }
 
      totalUnifiedRows += unified.size;

      // ── f + g: hash, diff against existing view, upsert changed rows ────────

      for (const [key, entry] of unified) {
        const hash = computeMappedHash(entry.payload);
        // Claimed: whatever is left in existingHashes after the final pass is a
        // key no staging table produces any more, and is deleted below.
        const previousHash = existingHashes.get(key);
        existingHashes.delete(key);

        if (previousHash === hash) {
          rowsUnchangedByHash++;
          continue;
        }
        rowsUpserted++;
        upsertBatch.push([
          dataCollectionId,
          key,
          JSON.stringify(entry.payload),
          hash,
          JSON.stringify(entry.contributing),
          now,
          runId,
        ]);
        if (upsertBatch.length >= WRITE_BATCH_SIZE) await flushUpserts();
      }
      await flushUpserts();

      // Let the pass's working set go before the next one starts reading.
      unified = new Map<string, UnifiedEntry>();
    }

    // ── h: delete rows no longer present in any staging table ───────────────

    let rowsDeleted = 0;
    const keysToDelete = Array.from(existingHashes.keys());
    if (keysToDelete.length > 0) await markViewChanging();
    for (let i = 0; i < keysToDelete.length; i += WRITE_BATCH_SIZE) {
      const chunk = keysToDelete.slice(i, i + WRITE_BATCH_SIZE);
      await argosPool.query(
        `DELETE FROM feed_materialized_row
          WHERE data_collection_id = ? AND unified_row_key IN (?)`,
        [dataCollectionId, chunk]
      );
      rowsDeleted += chunk.length;
    }
    if (viewChanging) await bumpCollectionContentVersion(dataCollectionId);

    // Written once, from the tallies every pass contributed to.
    const unmatchedSupplementary: MaterializeResult['unmatchedSupplementary'] = [];
    for (const [importId, tally] of unmatchedByImport) {
      unmatchedSupplementary.push({
        importId,
        importName: tally.importName,
        unmatchedCount: tally.count,
      });
      await argosPool.query(
        `INSERT INTO feed_data_view_merge_report (data_collection_id, import_id, import_name, unmatched_keys)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE unmatched_keys = VALUES(unmatched_keys), created_at = NOW()`,
        [dataCollectionId, importId, tally.importName, JSON.stringify(tally.keys)]
      );
    }

    onProgress?.(
      `Materialize complete: ${rowsUpserted} upserted, ${rowsUnchangedByHash} unchanged, ${rowsDeleted} deleted.`
    );

    // ── Post-run hygiene: keep the column cache and Field Execution Order
    // in sync with what this run actually saw, so a schema change (e.g.
    // toggling Shopify "split metafields into columns") doesn't leave a
    // permanently stale field list behind. Never allowed to fail an
    // otherwise-successful materialize.
    try {
      // The projected read never sees a whole payload, so the raw key list is
      // fetched directly — one row per import rather than one per staging row.
      for (const selection of config.selectedColumns) {
        const keys = await this.readFirstRowRawKeys(selection.importId);
        if (keys) rawKeysByImport.set(selection.importId, keys);
      }
      for (const [importId, keys] of rawKeysByImport) {
        await feedImportsService.refreshCachedColumnsFromRawKeys(importId, keys);
      }

      const authoritativeFields = new Set<string>();
      for (const selection of config.selectedColumns) {
        selection.columns.forEach(c => authoritativeFields.add(c));
      }
      const transformers = await feedTransformersService.getTransformers(dataCollectionId);
      for (const transformer of transformers) {
        getTransformerTargetFields(transformer).forEach(f => authoritativeFields.add(f));
      }
      await feedTransformersService.pruneFieldExecutionOrder(
        dataCollectionId,
        Array.from(authoritativeFields)
      );
    } catch (err) {
      log.error('Materialize', `Post-run column/field-order hygiene failed for collection ${dataCollectionId}:`, err);
    }

    return {
      rowsRead,
      totalUnifiedRows,
      rowsUpserted,
      rowsUnchangedByHash,
      rowsDeleted,
      rowsAddedByFullJoin,
      rowsAddedByExpansion,
      unmatchedSupplementary,
      skipped: false,
      collectionFingerprint,
      buckets: bucketCount,
    };
  }















































  /**
   * Prune fields removed from the source for every enabled import in the
   * collection. Never throws — a cleanup failure must not fail the run.
   */
  private async pruneRemovedFieldsForCollection(
    dataCollectionId: number,
    onProgress?: (message: string) => void
  ): Promise<void> {
    try {
      const [imports] = await argosPool.query<ImportMetaRow[]>(
        `SELECT id, name, is_enabled FROM feed_import
          WHERE data_collection_id = ? AND is_enabled = 1`,
        [dataCollectionId]
      );

      for (const imp of imports) {
        const pruned = await fieldMappingService.pruneRemovedSourceFields(imp.id);
        if (pruned.length > 0) {
          onProgress?.(
            `Removed ${pruned.length} field(s) no longer in "${imp.name}": ${pruned.join(', ')}`
          );
        }
      }
    } catch (error: any) {
      log.error('materialize', `Field prune failed for collection ${dataCollectionId}:`, error?.message ?? error);
    }
  }

  private async resolveMergeConfig(dataCollectionId: number): Promise<DataViewConfig> {
    const config = await feedDataViewService.getDataViewConfig(dataCollectionId);
 
    const [enabledImports] = await argosPool.query<ImportMetaRow[]>(
      `SELECT id, name, is_enabled FROM feed_import
        WHERE data_collection_id = ? AND is_enabled = 1`,
      [dataCollectionId]
    );
 
    if (enabledImports.length === 0) {
      throw new MaterializeError('Collection has no enabled imports to materialize.', 'permanent');
    }
 
    const hasUsableConfig =
      config &&
      config.selectedColumns &&
      config.selectedColumns.some(s => s.columns.length > 0);
 
    if (!hasUsableConfig) {
      if (enabledImports.length === 1) {
        // Identity config: all mapped fields of the single import.
        // Excluded fields are skipped, and so are blank internal names — those
        // would otherwise materialize under an empty "" key on every row.
        const importId = enabledImports[0]!.id;
        const mappingResponse = await fieldMappingService.getFieldMappingResponse(importId);
        const columns = mappingResponse.mappings
          .filter(m => !m.excluded && m.internalField)
          .map(m => m.internalField);
        return {
          primaryImportId: importId,
          primaryKeyField: config?.primaryKeyField ?? null,
          selectedColumns: [{ importId, columns }],
          joins: [],
        };
      }
      throw new MaterializeError(
        'Collection has multiple imports but no data view configured. Define the primary import and joins in the Data View builder.',
        'permanent'
      );
    }
 
    const filtered: DataViewConfig = {
      primaryImportId: config!.primaryImportId,
      primaryKeyField: config!.primaryKeyField ?? null,
      selectedColumns: config!.selectedColumns.filter(s => s.columns.length > 0),
      joins: config!.joins ?? [],
    };
 
    if (!filtered.primaryImportId) {
      if (filtered.selectedColumns.length === 1) {
        filtered.primaryImportId = filtered.selectedColumns[0]!.importId;
      } else {
        throw new MaterializeError(
          'Data view has no primary import declared. Set a primary import in the Data View builder.',
          'permanent'
        );
      }
    }
 
    if (!filtered.selectedColumns.some(s => s.importId === filtered.primaryImportId)) {
      throw new MaterializeError(
        'The primary import has no selected columns in the data view.',
        'permanent'
      );
    }
 
    if (filtered.selectedColumns.length > 1 && !filtered.primaryKeyField) {
      throw new MaterializeError(
        'Data view has no primary key field declared. Set the primary key field in the Data View builder.',
        'permanent'
      );
    }

    await this.validateFieldReferences(filtered);

    return filtered;
  }

  /**
   * Checks that the primary key field and every join column still exist
   * among their import's current fields. Without this, a schema change
   * (e.g. toggling Shopify "split metafields into columns") that removes a
   * field referenced by the Data View surfaced only as a generic "no
   * primary key field declared" error, or — worse — silently resolved to
   * null in readMappedStagingRows with no error at all.
   */
  private async validateFieldReferences(config: DataViewConfig): Promise<void> {
    const importIds = new Set<number>();
    if (config.primaryImportId) importIds.add(config.primaryImportId);
    for (const j of config.joins ?? []) {
      importIds.add(j.sourceImportId);
      importIds.add(j.targetImportId);
    }
    if (importIds.size === 0) return;

    const [importRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id, name FROM feed_import WHERE id IN (?)`,
      [Array.from(importIds)]
    );
    const nameById = new Map<number, string>(importRows.map((r: any) => [r.id, r.name]));
    const importLabel = (importId: number) => `"${nameById.get(importId) ?? importId}"`;

    const fieldsByImport = new Map<number, Set<string>>();
    for (const importId of importIds) {
      const columns = await feedImportsService.getImportColumnsDetailed(importId);
      fieldsByImport.set(importId, new Set(columns.map(c => c.internalField)));
    }

    if (config.primaryKeyField && config.primaryImportId) {
      const fields = fieldsByImport.get(config.primaryImportId);
      if (fields && !fields.has(config.primaryKeyField)) {
        throw new MaterializeError(
          `Primary key field "${config.primaryKeyField}" is configured for import ${importLabel(config.primaryImportId)} but no longer exists among its current fields. This commonly follows a source schema change (e.g. toggling Shopify "split metafields into columns"). Re-select the primary key field in the Data View builder.`,
          'permanent'
        );
      }
    }

    for (const j of config.joins ?? []) {
      const sourceFields = fieldsByImport.get(j.sourceImportId);
      if (sourceFields && !sourceFields.has(j.sourceColumn)) {
        throw new MaterializeError(
          `Join field "${j.sourceColumn}" is configured for import ${importLabel(j.sourceImportId)} but no longer exists among its current fields. Re-select the join columns in the Data View builder.`,
          'permanent'
        );
      }
      const targetFields = fieldsByImport.get(j.targetImportId);
      if (targetFields && !targetFields.has(j.targetColumn)) {
        throw new MaterializeError(
          `Join field "${j.targetColumn}" is configured for import ${importLabel(j.targetImportId)} but no longer exists among its current fields. Re-select the join columns in the Data View builder.`,
          'permanent'
        );
      }
    }
  }
 

  

  // ─── Merge config resolution ───────────────────────────────────────────────
  // Merge rules are read from the existing feed_data_view_config (authored by
  // DataViewBuilder). Single-import collections without a config materialize
  // with identity mapping; multi-import collections without a config are a
  // permanent error (the user must define the primary + joins).


  private resolveRowKey(
    payload: Record<string, any>,
    primaryKeyField: string | null,
    joinKeyField: string | null,
    externalRowKey: string
  ): string {
    if (primaryKeyField) {
      const v = payload[primaryKeyField];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
    }
    if (joinKeyField) {
      const v = payload[joinKeyField];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v);
    }
    if (payload.id !== undefined && payload.id !== null && String(payload.id).trim() !== '') {
      return String(payload.id);
    }
    return externalRowKey;
  }








  // ─── Staging reader — applies field mapping, selects configured columns ───

  /**
   * Streams one bucket of an import's staging rows, already projected down to
   * the fields the data view selected and already keyed.
   *
   * Both the projection and the key are computed by MySQL rather than in Node.
   * Projecting means a wide source (Mojo's metafields join stages 733 MB to
   * contribute 4 of 47 columns) ships and parses only what is used. Keying in
   * SQL is what makes bucketing safe: the bucket is derived from the same
   * expression that produces the key, so two rows that must merge cannot end up
   * in different passes.
   */
  private async *readStagingRows(params: {
    importId: number;
    wanted: string[];
    internalToSource: Map<string, string>;
    primaryKeyField: string | null;
    joinKeyField: string | null;
    bucketCount: number;
    bucket: number;
  }): AsyncGenerator<{
    stagingId: number;
    rowKey: string;
    externalRowKey: string;
    importedByRunId: string;
    payload: Record<string, any>;
  }, void, undefined> {
    const { importId, internalToSource, primaryKeyField, joinKeyField, bucketCount, bucket } = params;
    if (!Number.isInteger(importId)) {
      throw new MaterializeError(`Invalid import id: ${importId}`, 'permanent');
    }
    const stagingTable = `feed_import_staging_${importId}`;

    const wanted = params.wanted.length > 0
      ? params.wanted
      : Array.from(internalToSource.keys());

    const projection = buildPayloadProjection(wanted, internalToSource);
    const rowKey = buildRowKeyExpression(wanted, internalToSource, primaryKeyField, joinKeyField);

    // CRC32 distributes these keys evenly — measured across Mojo's 91,677 rows
    // the widest bucket was within 3% of the narrowest.
    const bucketClause = bucketCount > 1 ? `AND CRC32(${rowKey.sql}) % ? = ?` : '';

    let lastId = 0;
    while (true) {
      let rows: StagingRow[];
      try {
        const [result] = await argosPool.query<StagingRow[]>(
          `SELECT staging_id, external_row_key, imported_by_run_id,
                  ${rowKey.sql} AS row_key,
                  ${projection.sql} AS payload
             FROM \`${stagingTable}\`
            WHERE staging_id > ? ${bucketClause}
            ORDER BY staging_id ASC LIMIT ?`,
          [
            ...rowKey.params,
            ...projection.params,
            lastId,
            ...(bucketCount > 1 ? [...rowKey.params, bucketCount, bucket] : []),
            READ_BATCH_SIZE,
          ]
        );
        rows = result;
      } catch (error: any) {
        if (error?.code === 'ER_NO_SUCH_TABLE') {
          throw new MaterializeError(
            `Staging table for import ${importId} does not exist. Run the import at least once.`,
            'permanent'
          );
        }
        throw error;
      }

      if (rows.length === 0) break;

      for (const row of rows) {
        lastId = row.staging_id;

        let payload: Record<string, any>;
        try {
          payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        } catch {
          continue; // skip unparseable staging rows
        }
        if (!payload || typeof payload !== 'object') continue;

        yield {
          stagingId: row.staging_id,
          rowKey: String(row.row_key),
          externalRowKey: (row as any).external_row_key,
          importedByRunId: row.imported_by_run_id,
          payload,
        };
      }
    }
  }

  /** Row count only — used by the torn-staging guard, which must not read payloads. */
  private async countStagingRows(importId: number): Promise<number> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM \`feed_import_staging_${importId}\``
      );
      return Number(rows[0]?.n ?? 0);
    } catch (error: any) {
      if (error?.code === 'ER_NO_SUCH_TABLE') return 0;
      throw error;
    }
  }

  /**
   * On-disk size of every staging table feeding the collection. Drives the
   * bucket count, so an approximation from information_schema is enough — it
   * costs nothing, unlike measuring the payloads.
   */
  private async totalStagingMb(importIds: number[]): Promise<number> {
    if (importIds.length === 0) return 0;
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(data_length), 0) / 1048576 AS mb
         FROM information_schema.tables
        WHERE table_schema = DATABASE()
          AND table_name IN (?)`,
      [importIds.map(id => `feed_import_staging_${id}`)]
    );
    return Number(rows[0]?.mb ?? 0);
  }

  /** Every unified key currently in the view, with its hash. Keys and hashes only — no payloads. */
  private async loadExistingHashes(dataCollectionId: number): Promise<Map<string, string>> {
    const existingHashes = new Map<string, string>();
    let lastId = 0;
    while (true) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, unified_row_key, mapped_hash
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC LIMIT ?`,
        [dataCollectionId, lastId, READ_BATCH_SIZE]
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        existingHashes.set(r.unified_row_key, r.mapped_hash);
        lastId = r.materialized_id;
      }
    }
    return existingHashes;
  }

  /**
   * The raw source keys of one staging row, for the post-run column-cache
   * refresh. The projected read no longer sees whole payloads, so this asks for
   * them directly — one row, once per import.
   */
  private async readFirstRowRawKeys(importId: number): Promise<string[] | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT JSON_KEYS(raw_payload) AS ks
           FROM \`feed_import_staging_${importId}\`
          ORDER BY staging_id ASC LIMIT 1`
      );
      const ks = rows[0]?.ks;
      if (!ks) return null;
      const parsed = typeof ks === 'string' ? JSON.parse(ks) : ks;
      return Array.isArray(parsed) ? parsed.map(String) : null;
    } catch {
      return null;
    }
  }

  
}

export const materializeService = new MaterializeService();