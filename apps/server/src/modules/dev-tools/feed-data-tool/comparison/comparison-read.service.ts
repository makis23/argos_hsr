// apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-read.service.ts
//
// Serves a stored comparison to the table and the drawer. Runs on App Engine,
// so nothing here may be heavy: the compute side already did the expensive work
// and left an artifact behind.
//
// The result is not in MySQL, so filtering and sorting happen in memory — using
// dataview-query's in-memory twins rather than a second implementation. Those
// exist precisely so a non-SQL result set behaves identically to the SQL path,
// which means "contains" and a numeric-aware sort mean the same thing in the
// comparison table as in the data view.

import { feedExportsService, parseDestinationConfig } from '../exports.service';
import { gatherFingerprintInputs, fingerprintOf } from './comparison-fingerprint';
import {
  normalizeFilters,
  matchesAllFilters,
  matchesGlobalSearch,
  compareSortValues,
} from '../dataview-query';
import { comparisonPaths, readManifest, readLatestPointer, loadComparisonIndex, readNdjsonGz, codeToStatus, isManifestStalled, ComparisonIndex } from './comparison-artifact';
import type {
  ExportComparisonStatus,
  ExportComparisonQuery,
  ExportComparisonPage,
  ExportComparisonRow,
  ExportComparisonItemDetail,
  ExportComparisonManifest,
  ExportComparisonFieldState,
  ExportComparisonUnavailableReason,
  GMCDestinationConfig,
  DestinationConfig,
  ComparisonDetailLine,
} from '@argos/types';

/** Small, short-lived caches. A re-run mints a new id, so entries self-expire. */
const INDEX_CACHE_MAX = 3;
const INDEX_CACHE_TTL_MS = 10 * 60 * 1000;
const SHARD_CACHE_MAX = 4;
const SHARD_CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry<T> {
  value: T;
  at: number;
}

class TtlLru<T> {
  private readonly map = new Map<string, CacheEntry<T>>();
  constructor(private readonly max: number, private readonly ttlMs: number) {}

  get(key: string): T | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > this.ttlMs) {
      this.map.delete(key);
      return null;
    }
    // Refresh recency.
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, at: Date.now() });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}

export class ExportComparisonReadService {
  private readonly indexCache = new TtlLru<ComparisonIndex>(INDEX_CACHE_MAX, INDEX_CACHE_TTL_MS);
  private readonly shardCache = new TtlLru<Map<string, ComparisonDetailLine>>(
    SHARD_CACHE_MAX,
    SHARD_CACHE_TTL_MS
  );

  // ─── Status + staleness ────────────────────────────────────────────────────

  async getStatus(exportId: number): Promise<ExportComparisonStatus> {
    const exportRow = await feedExportsService.getExport(exportId);
    if (!exportRow) {
      return { available: false, manifest: null, stale: false, staleReasons: [], unavailableReason: 'export_not_found' };
    }

    // Parsed once, here, and passed down as a value. The staleness fingerprint
    // has to hash the very same object the availability check approved, so
    // there is deliberately no second read of the raw column below.
    const destinationConfig = parseDestinationConfig(exportRow.destination_config);

    const unavailable = await this.resolveUnavailableReason(exportId, exportRow.destination, destinationConfig);
    if (unavailable) {
      return { available: false, manifest: null, stale: false, staleReasons: [], unavailableReason: unavailable };
    }

    const comparisonId = await readLatestPointer(exportId);
    if (!comparisonId) return { available: true, manifest: null, stale: false, staleReasons: [] };

    const stored = await readManifest(exportId, comparisonId);
    if (!stored) return { available: true, manifest: null, stale: false, staleReasons: [] };

    // A worker killed mid-run — Cloud Run timeout, OOM, a revision swap —
    // never reaches its own failure handler, so its manifest claims to be
    // running for good. Report that as failed: the view polls while a run is
    // running, and would otherwise spin on a job that is never coming back.
    const manifest = isManifestStalled(stored)
      ? {
          ...stored,
          status: 'failed' as const,
          error:
            stored.error ??
            'The comparison worker stopped responding. It was most likely killed mid-run; start it again.',
        }
      : stored;

    const staleReasons = manifest.status === 'completed'
      ? await this.computeStaleReasons(exportId, exportRow.data_collection_id, destinationConfig, manifest)
      : [];

    return {
      available: true,
      manifest,
      stale: staleReasons.length > 0,
      staleReasons,
    };
  }

  private async resolveUnavailableReason(
    exportId: number,
    destination: string,
    destinationConfig: DestinationConfig | null
  ): Promise<ExportComparisonUnavailableReason | null> {
    if (destination !== 'gmc') return 'not_gmc';

    // A null config here means the column was NULL, empty or unreadable —
    // parseDestinationConfig has already absorbed the difference, so there is
    // nothing to catch and no way for a decoding slip to masquerade as
    // missing configuration. The `destination !== 'gmc'` check above doesn't
    // narrow `destinationConfig`'s type (it's read independently), so narrow
    // explicitly here instead of widening the access with `any`.
    const gmcConfig = destinationConfig as GMCDestinationConfig | null;
    if (!gmcConfig?.merchantId) return 'incomplete_destination_config';

    const mappingConfig = await feedExportsService.getAttributeMappingConfig(exportId);
    if (mappingConfig.mappings.length === 0) return 'no_attribute_mapping';

    return null;
  }

  /**
   * Names what changed since the comparison ran. Saying "the mapping changed —
   * re-run" is the whole point; serving the old numbers silently would be worse
   * than showing nothing.
   */
  private async computeStaleReasons(
    exportId: number,
    collectionId: number,
    destinationConfig: DestinationConfig | null,
    manifest: ExportComparisonManifest
  ): Promise<string[]> {
    // Same gather and same hash the compute side used to stamp the manifest —
    // one definition, so the two can never disagree about what "unchanged"
    // means. The inputs come back so naming the change below costs no extra
    // queries.
    const inputs = await gatherFingerprintInputs(exportId, collectionId);
    const fingerprint = fingerprintOf(inputs, destinationConfig);

    if (fingerprint === manifest.sourceFingerprint) return [];

    // The fingerprint is a single hash, so pinpointing the change means
    // re-checking the cheap parts individually.
    const reasons: string[] = [];
    const managedNow = new Set(
      inputs.mappingConfig.mappings.map(m => (m as { gmcField: string }).gmcField).filter(f => f && f !== 'offerId')
    );
    const managedThen = new Set(manifest.fields.filter(f => f !== 'productDetails'));
    if (
      managedNow.size !== managedThen.size ||
      [...managedNow].some(f => !managedThen.has(f))
    ) {
      reasons.push('The attribute mapping changed');
    }

    const lastMaterialized = inputs.lastMaterialized;
    if (lastMaterialized && manifest.finishedAt && new Date(lastMaterialized) > new Date(manifest.finishedAt)) {
      reasons.push('The collection was re-materialized');
    }

    // A rule set that compares against today expires on its own at midnight
    // UTC. Named explicitly, because falling through to "the export
    // configuration changed" below would be a lie — nobody changed anything,
    // and the user would go looking for an edit that never happened.
    // finishedAt is an ISO instant from toISOString(), so its first ten
    // characters ARE its UTC day — the same day todayDependentDay is in.
    if (
      inputs.todayDependentDay &&
      manifest.finishedAt &&
      inputs.todayDependentDay !== manifest.finishedAt.slice(0, 10)
    ) {
      reasons.push("A rule compares against today's date, and the UTC day has changed");
    }

    if (reasons.length === 0) {
      reasons.push('The export configuration changed');
    }
    return reasons;
  }

  // ─── Table ─────────────────────────────────────────────────────────────────

  private async index(exportId: number, comparisonId: string, fields: string[]): Promise<ComparisonIndex> {
    const key = `${exportId}:${comparisonId}`;
    const cached = this.indexCache.get(key);
    if (cached) return cached;
    const loaded = await loadComparisonIndex(exportId, comparisonId, fields);
    this.indexCache.set(key, loaded);
    return loaded;
  }

  /**
   * Projects one index row into the shape the DataView filter helpers expect —
   * field states addressed by field name, so they behave like ordinary columns.
   */
  private projectRow(idx: ComparisonIndex, r: number): Record<string, any> {
    const states = idx.fieldStates[r] ?? '';
    const row: Record<string, any> = {
      itemId: idx.itemIds[r],
      status: codeToStatus(idx.status[r]!),
      changedCount: idx.changed[r],
      minorCount: idx.minor[r],
    };
    for (let f = 0; f < idx.fields.length; f++) {
      row[idx.fields[f]!] = states[f] ?? '.';
    }
    return row;
  }

  async getPage(
    exportId: number,
    comparisonId: string,
    query: ExportComparisonQuery
  ): Promise<ExportComparisonPage> {
    const manifest = await readManifest(exportId, comparisonId);
    if (!manifest) throw new Error(`Comparison ${comparisonId} not found.`);

    const idx = await this.index(exportId, comparisonId, manifest.fields);
    const active = normalizeFilters(query.filters);
    const statuses = query.statuses && query.statuses.length > 0 ? new Set(query.statuses) : null;
    const search = (query.search ?? '').trim();

    // Collect matching ordinals rather than rows — a filtered 100k-item pass
    // then costs one integer per hit instead of one object.
    const matched: number[] = [];
    for (let r = 0; r < idx.count; r++) {
      if (statuses && !statuses.has(codeToStatus(idx.status[r]!))) continue;
      if (query.excludeMinorOnly) {
        const changed = idx.changed[r]!;
        const minor = idx.minor[r]!;
        if (changed > 0 && changed === minor) continue;
      }
      if (active.length > 0 || search !== '') {
        const row = this.projectRow(idx, r);
        if (active.length > 0 && !matchesAllFilters(row, active)) continue;
        if (search !== '' && !matchesGlobalSearch(row, ['itemId'], search)) continue;
      }
      matched.push(r);
    }

    if (query.sorts.length > 0) {
      const keyFor = (r: number): string[] =>
        query.sorts.map(sort => {
          if (sort.column === 'itemId') return idx.itemIds[r] ?? '';
          if (sort.column === 'status') return codeToStatus(idx.status[r]!);
          if (sort.column === 'changedCount') return String(idx.changed[r]);
          const f = idx.fields.indexOf(sort.column);
          return f < 0 ? '' : (idx.fieldStates[r] ?? '')[f] ?? '';
        });
      // Ordinal tiebreak so paging a sorted result never repeats or skips.
      matched.sort((a, b) => compareSortValues(keyFor(a), keyFor(b), query.sorts) || a - b);
    }

    const pageSize = Math.max(1, query.pageSize);
    const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
    const page = Math.min(Math.max(1, query.page), totalPages);
    const slice = matched.slice((page - 1) * pageSize, page * pageSize);

    const rows: ExportComparisonRow[] = slice.map(r => {
      const states = idx.fieldStates[r] ?? '';
      const fieldStates: Record<string, ExportComparisonFieldState> = {};
      for (let f = 0; f < idx.fields.length; f++) {
        fieldStates[idx.fields[f]!] = (states[f] ?? '.') as ExportComparisonFieldState;
      }
      return {
        itemId: idx.itemIds[r]!,
        status: codeToStatus(idx.status[r]!),
        changedCount: idx.changed[r]!,
        minorCount: idx.minor[r]!,
        fieldStates,
      };
    });

    return {
      rows,
      fields: manifest.fields,
      total: matched.length,
      page,
      pageSize,
      totalPages,
      counts: manifest.counts,
    };
  }

  // ─── Item detail ───────────────────────────────────────────────────────────

  private async shard(
    exportId: number,
    comparisonId: string,
    shardIndex: number
  ): Promise<Map<string, ComparisonDetailLine>> {
    const key = `${exportId}:${comparisonId}:${shardIndex}`;
    const cached = this.shardCache.get(key);
    if (cached) return cached;

    const map = new Map<string, ComparisonDetailLine>();
    const remote = comparisonPaths(exportId, comparisonId).shard(shardIndex);
    for await (const line of readNdjsonGz<ComparisonDetailLine>(remote)) {
      map.set(line.itemId.toLowerCase(), line);
    }
    this.shardCache.set(key, map);
    return map;
  }

  async getItemDetail(
    exportId: number,
    comparisonId: string,
    itemId: string
  ): Promise<ExportComparisonItemDetail | null> {
    const manifest = await readManifest(exportId, comparisonId);
    if (!manifest) return null;

    const idx = await this.index(exportId, comparisonId, manifest.fields);
    const target = itemId.toLowerCase();
    const r = idx.itemIdsLower.indexOf(target);
    if (r < 0) return null;

    const shard = await this.shard(exportId, comparisonId, idx.shard[r]!);
    const detail = shard.get(target);
    if (!detail) return null;

    return {
      itemId: detail.itemId,
      status: detail.status,
      ...(detail.skipReason ? { skipReason: detail.skipReason } : {}),
      ...(detail.caseMismatch ? { caseMismatch: true } : {}),
      fields: detail.fields.map(f => ({
        field: f.field,
        state: f.state as ExportComparisonFieldState,
        ...(f.reason ? { reason: f.reason as ExportComparisonItemDetail['fields'][number]['reason'] } : {}),
        liveValue: f.liveValue,
        nextValue: f.nextValue,
        ...(f.truncated ? { truncated: true } : {}),
      })),
      unmanagedLiveFields: detail.unmanagedLiveFields,
    };
  }

  // ─── Download ──────────────────────────────────────────────────────────────

  /**
   * Streams the full diff as delimited text, one row per changed field.
   *
   * Walks shards in order rather than through the index, so a 100k-item export
   * never materializes as one buffer.
   */
  async streamDelimited(
    exportId: number,
    comparisonId: string,
    delimiter: string,
    write: (chunk: string) => Promise<void> | void
  ): Promise<void> {
    const manifest = await readManifest(exportId, comparisonId);
    if (!manifest) throw new Error(`Comparison ${comparisonId} not found.`);

    const esc = (value: string | null): string => {
      const text = value ?? '';
      if (delimiter === ',' && /[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
      if (delimiter === '\t') return text.replace(/[\t\n\r]/g, ' ');
      return text;
    };

    await write(
      ['itemId', 'status', 'field', 'fieldState', 'reason', 'inMerchantCenter', 'afterExport']
        .join(delimiter) + '\n'
    );

    for (let s = 0; s < manifest.shardCount; s++) {
      const remote = comparisonPaths(exportId, comparisonId).shard(s);
      for await (const line of readNdjsonGz<ComparisonDetailLine>(remote)) {
        for (const f of line.fields) {
          await write(
            [
              esc(line.itemId),
              esc(line.status),
              esc(f.field),
              esc(f.state),
              esc(f.reason ?? ''),
              esc(f.liveValue),
              esc(f.nextValue),
            ].join(delimiter) + '\n'
          );
        }
      }
    }
  }
}

export const exportComparisonReadService = new ExportComparisonReadService();
