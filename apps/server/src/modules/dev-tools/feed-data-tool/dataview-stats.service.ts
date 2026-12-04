// apps/server/src/modules/dev-tools/feed-data-tool/dataview-stats.service.ts
//
// Column profiling for the Data View preview: fill rate, cardinality and
// numeric range per column, plus the distinct-value list behind a column's
// values panel.
//
// Both answers come from a scan rather than SQL aggregates. The payload is a
// JSON blob, so a GROUP BY would mean one JSON_EXTRACT-keyed pass per column,
// and — more importantly — the numbers have to describe what the analyst is
// looking at. When a transformer chain is previewed, `availability` in the
// table is the rewritten value, so the stats have to be computed over rewritten
// rows too. A scan is the only way to see those.

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { createHash } from 'crypto';

import type {
  DataViewColumnStats,
  DataViewColumnStatsResult,
  DataViewColumnValue,
  DataViewColumnValuesResult,
} from '@argos/types';
import { DATA_VIEW_NUMERIC_VALUE_PATTERN, createEvalContext } from '@argos/types';

import { transformerExecutorService } from './transformer-executor.service';
import { feedExportsService } from './exports.service';
import { stripImportPrefix } from './dataview-query';
import { feedDataViewService } from './dataview.service';

const NUMERIC_RE = new RegExp(DATA_VIEW_NUMERIC_VALUE_PATTERN);

/**
 * Distinct values tracked per column before the counter stops taking new ones.
 *
 * An `id` column in a 500k-row feed has 500k distinct values; holding a map of
 * those for every column at once would not fit. Past the cap the reported count
 * becomes a floor — which is all an analyst needs from a column that turns out
 * to be unique-per-row anyway.
 */
const DISTINCT_CAP = 2000;

/** The values panel profiles one column, so it can afford a far larger map. */
const VALUES_DISTINCT_CAP = 50_000;

/** Rows read per round trip during a scan. */
const BATCH = 2000;

const CACHE_TTL_MS = 120_000;
const CACHE_MAX_ENTRIES = 24;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

function readCache<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function writeCache<T>(key: string, value: T): void {
  const now = Date.now();
  for (const [k, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(k);
  }
  while (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

/** Text as the payload holds it. Missing, null and "" are all the empty value. */
const valueText = (raw: unknown): string => {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'object') return JSON.stringify(raw);
  return String(raw);
};

const parsePayload = (value: unknown): Record<string, any> | null => {
  try {
    return typeof value === 'string' ? JSON.parse(value) : (value as Record<string, any>);
  } catch {
    return null;
  }
};

/** Running profile for one column while a scan is in flight. */
interface ColumnAccumulator {
  filled: number;
  distinct: Set<string>;
  distinctCapped: boolean;
  /** Non-empty values seen that did not parse as a number. */
  nonNumeric: number;
  numericCount: number;
  min: number;
  max: number;
  sum: number;
}

const newAccumulator = (): ColumnAccumulator => ({
  filled: 0,
  distinct: new Set<string>(),
  distinctCapped: false,
  nonNumeric: 0,
  numericCount: 0,
  min: Number.POSITIVE_INFINITY,
  max: Number.NEGATIVE_INFINITY,
  sum: 0,
});

export class FeedDataViewStatsService {
  /**
   * When this collection was last materialized. Part of every cache key, so a
   * re-import invalidates cached profiles without any explicit busting.
   */
  private async getMaterializedAt(dataCollectionId: number): Promise<string | null> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT MAX(materialized_at) AS last_at
         FROM feed_materialized_row
        WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    const value = rows[0]?.last_at;
    if (!value) return null;
    return value instanceof Date ? value.toISOString() : String(value);
  }

  /**
   * The transformer chain + exclusion filter a previewed export would apply,
   * as a function over one raw payload. Without an export it is the identity,
   * so the raw view profiles the stored rows unchanged.
   */
  private async buildTransformer(
    dataCollectionId: number,
    previewExportId?: number
  ): Promise<{
    transform: (raw: Record<string, any>) => { payload: Record<string, any>; excluded: boolean };
    fingerprint: unknown;
  }> {
    if (!previewExportId) {
      return {
        transform: (raw) => ({ payload: raw, excluded: false }),
        fingerprint: null,
      };
    }

    const chain = await transformerExecutorService.loadScopedTransformers(
      dataCollectionId,
      previewExportId
    );
    const exportFilter = await feedExportsService.getExportFilter(previewExportId);

    // Resolved once, beside the chain, because scanRows below walks EVERY
    // materialized row of the collection through this closure. A per-row clock
    // read would let a large scan cross midnight UTC and profile its first rows
    // against one day and its last rows against the next — the stats would then
    // describe a row set no export ever produced.
    const evalContext = createEvalContext();

    return {
      transform: (raw) => {
        const result = transformerExecutorService.applyTransformersToRowForPreview(raw, chain, evalContext);
        if (result.deleted) return { payload: raw, excluded: true };
        return {
          payload: result.row,
          excluded: transformerExecutorService.isExcludedByFilter(result.row, exportFilter, evalContext),
        };
      },
      fingerprint: { chain, exportFilter },
    };
  }

  /** Walks every materialized row of a collection, transformed, in id order. */
  private async *scanRows(
    dataCollectionId: number,
    transform: (raw: Record<string, any>) => { payload: Record<string, any>; excluded: boolean }
  ): AsyncGenerator<{ payload: Record<string, any>; excluded: boolean }> {
    let lastId = 0;
    for (;;) {
      const [batch] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC LIMIT ?`,
        [dataCollectionId, lastId, BATCH]
      );
      if (batch.length === 0) return;

      for (const row of batch) {
        lastId = row.materialized_id;
        const raw = parsePayload(row.mapped_payload);
        if (!raw) continue;
        yield transform(raw);
      }

      if (batch.length < BATCH) return;
    }
  }

  /**
   * Which columns to profile. The saved view config is the source of truth —
   * it is what the table renders — with any transformer-invented fields the
   * config does not know about picked up from a sample row.
   */
  private async resolveColumns(
    dataCollectionId: number,
    sample: Record<string, any> | null
  ): Promise<string[]> {
    const config = await feedDataViewService.getDataViewConfig(dataCollectionId);
    const configured = (config?.selectedColumns ?? []).flatMap(s => s.columns);
    const seen = new Set(configured);
    const extras = sample ? Object.keys(sample).filter(k => !seen.has(k)) : [];
    return [...configured, ...extras.sort()];
  }

  /**
   * Fill rate, cardinality and numeric range for every column in the view.
   *
   * Rows the previewed export would exclude are left out: the stats describe
   * the feed that would ship, which is the number an analyst is checking.
   */
  async getColumnStats(
    dataCollectionId: number,
    previewExportId?: number
  ): Promise<DataViewColumnStatsResult> {
    const { transform, fingerprint } = await this.buildTransformer(dataCollectionId, previewExportId);

    const cacheKey = createHash('sha1')
      .update(JSON.stringify({
        kind: 'stats',
        c: dataCollectionId,
        e: previewExportId ?? null,
        m: await this.getMaterializedAt(dataCollectionId),
        t: fingerprint,
      }))
      .digest('hex');

    const cached = readCache<DataViewColumnStatsResult>(cacheKey);
    if (cached) return cached;

    const accumulators = new Map<string, ColumnAccumulator>();
    let total = 0;
    let columns: string[] | null = null;

    for await (const { payload, excluded } of this.scanRows(dataCollectionId, transform)) {
      if (excluded) continue;

      if (columns === null) {
        columns = await this.resolveColumns(dataCollectionId, payload);
        for (const column of columns) accumulators.set(column, newAccumulator());
      }
      total++;

      for (const column of columns) {
        const acc = accumulators.get(column)!;
        const text = valueText(payload[column]);
        if (text === '') continue;

        acc.filled++;

        if (!acc.distinctCapped) {
          acc.distinct.add(text);
          if (acc.distinct.size >= DISTINCT_CAP) acc.distinctCapped = true;
        }

        if (NUMERIC_RE.test(text)) {
          const n = Number(text.trim());
          acc.numericCount++;
          acc.sum += n;
          if (n < acc.min) acc.min = n;
          if (n > acc.max) acc.max = n;
        } else {
          acc.nonNumeric++;
        }
      }
    }

    if (columns === null) {
      columns = await this.resolveColumns(dataCollectionId, null);
      for (const column of columns) accumulators.set(column, newAccumulator());
    }

    const stats: DataViewColumnStats[] = columns.map((column) => {
      const acc = accumulators.get(column)!;
      // A column is reported as numeric only when nothing non-numeric appeared
      // in it. A single "N/A" among the prices makes min/max meaningless, and a
      // misleading range is worse than none.
      const numeric = acc.numericCount > 0 && acc.nonNumeric === 0
        ? { min: acc.min, max: acc.max, avg: acc.sum / acc.numericCount }
        : null;

      return {
        column,
        total,
        filled: acc.filled,
        distinct: acc.distinct.size,
        distinctCapped: acc.distinctCapped,
        numeric,
      };
    });

    const result: DataViewColumnStatsResult = { total, distinctCap: DISTINCT_CAP, stats };
    writeCache(cacheKey, result);
    return result;
  }

  /**
   * Distinct values of one column with their row counts, most frequent first.
   *
   * `search` narrows before the top-N cut, so a term deep in the tail is still
   * findable in a column with thousands of values.
   */
  async getColumnValues(
    dataCollectionId: number,
    column: string,
    options: { search?: string; limit?: number; previewExportId?: number } = {}
  ): Promise<DataViewColumnValuesResult> {
    const key = stripImportPrefix(column);
    const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
    const search = (options.search ?? '').trim().toLowerCase();

    const { transform, fingerprint } = await this.buildTransformer(
      dataCollectionId,
      options.previewExportId
    );

    // The full tally is cached and `search`/`limit` are applied to it, so
    // typing in the panel's search box does not rescan the collection.
    const cacheKey = createHash('sha1')
      .update(JSON.stringify({
        kind: 'values',
        c: dataCollectionId,
        e: options.previewExportId ?? null,
        k: key,
        m: await this.getMaterializedAt(dataCollectionId),
        t: fingerprint,
      }))
      .digest('hex');

    let tally = readCache<{ counts: [string, number][]; total: number; capped: boolean }>(cacheKey);

    if (!tally) {
      const counts = new Map<string, number>();
      let capped = false;
      let total = 0;

      for await (const { payload, excluded } of this.scanRows(dataCollectionId, transform)) {
        if (excluded) continue;
        total++;

        const text = valueText(payload[key]);
        const existing = counts.get(text);
        if (existing !== undefined) {
          counts.set(text, existing + 1);
        } else if (counts.size < VALUES_DISTINCT_CAP) {
          counts.set(text, 1);
        } else {
          capped = true;
        }
      }

      tally = { counts: [...counts.entries()], total, capped };
      writeCache(cacheKey, tally);
    }

    const matching = search === ''
      ? tally.counts
      : tally.counts.filter(([value]) => value.toLowerCase().includes(search));

    const values: DataViewColumnValue[] = matching
      .slice()
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([value, count]) => ({ value, count }));

    return {
      column,
      total: tally.total,
      distinctTotal: matching.length,
      capped: tally.capped,
      values,
    };
  }
}

export const feedDataViewStatsService = new FeedDataViewStatsService();
