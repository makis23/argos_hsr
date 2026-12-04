// apps/server/src/modules/dev-tools/feed-data-tool/dataview.service.ts
//

import { transformerExecutorService } from './transformer-executor.service';
import { getTransformerTargetFields } from './transformers.service';
import { feedExportsService } from './exports.service';
import type {
  DataViewColumnFilter,
  DataViewColumnFilters,
  DataViewSort,
  TransformerConditionConfig,
  TransformerTraceEntry,
  DataViewConfig,
} from '@argos/types';
import { createEvalContext } from '@argos/types';
import {
  buildFilterPredicate,
  buildGlobalSearchPredicate,
  buildOrderClause,
  compareSortValues,
  matchesAllFilters,
  matchesGlobalSearch,
  normalizeFilters,
  stripImportPrefix,
} from './dataview-query';

import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { createHash } from 'crypto';
import { log } from '../../../utils/log';


export interface FeedDataViewConfigRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  config: string;
  created_at: Date;
  updated_at: Date;
}
interface FeedDataViewMergeReportRow extends RowDataPacket {
  id: number;
  data_collection_id: number;
  import_id: number;
  import_name: string;
  unmatched_keys: string;
  created_at: Date;
}

interface DataViewQueryParams {
  page?: number;
  pageSize?: number;
  sortColumn?: string | null;
  sortDirection?: 'asc' | 'desc';
  filters?: Record<string, string>;
  type?: 'transformed' | 'original';
}

// ─── Post-transform scan cache ────────────────────────────────────────────────
// Filtering or sorting on a column the transformer chain writes to means every
// row has to be transformed before it can be matched, which is a full pass over
// the collection. Without a cache, each page of a filtered result would repeat
// that pass. Only the matched ids and their sort keys are held — a few hundred
// KB for the largest collection, not the payloads.

interface ScanMatch {
  id: number;
  /** One value per sort key, in the order the sorts were given. */
  sortValues: string[];
}

interface ScanCacheEntry {
  matches: ScanMatch[];
  expiresAt: number;
}

const SCAN_CACHE_TTL_MS = 60_000;
/** Bounded so a busy instance can't accumulate scans indefinitely. */
const SCAN_CACHE_MAX_ENTRIES = 16;

const scanCache = new Map<string, ScanCacheEntry>();

/**
 * Fingerprints everything that can change a scan's outcome: the rules
 * themselves, the exclusion filter, the filters and sort, and when the
 * collection was last materialized. A rule edit or a re-import changes the key,
 * so the old list is never served.
 */
function scanCacheKey(input: {
  dataCollectionId: number;
  previewExportId?: number;
  filters: { key: string; filter: DataViewColumnFilter }[];
  search: string;
  sorts: DataViewSort[];
  transformers: unknown;
  exportFilter: unknown;
  materializedAt: string | null;
}): string {
  const shape = JSON.stringify({
    c: input.dataCollectionId,
    e: input.previewExportId ?? null,
    f: input.filters,
    q: input.search,
    s: input.sorts,
    m: input.materializedAt,
    t: input.transformers,
    x: input.exportFilter,
  });
  return createHash('sha1').update(shape).digest('hex');
}

function readScanCache(key: string): ScanMatch[] | null {
  const hit = scanCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    scanCache.delete(key);
    return null;
  }
  return hit.matches;
}

function writeScanCache(key: string, matches: ScanMatch[]): void {
  const now = Date.now();
  for (const [k, entry] of scanCache) {
    if (entry.expiresAt <= now) scanCache.delete(k);
  }
  while (scanCache.size >= SCAN_CACHE_MAX_ENTRIES) {
    const oldest = scanCache.keys().next();
    if (oldest.done) break;
    scanCache.delete(oldest.value);
  }
  scanCache.set(key, { matches, expiresAt: now + SCAN_CACHE_TTL_MS });
}

// ─── Matched-row count cache ──────────────────────────────────────────────────
// The merge report's matched count reads `contributing_imports` off every row
// in the collection — ~45s on a 140k-row collection, because each row read
// drags its payload page along. It only changes when the collection is
// re-materialized, so paging, sorting and filtering should not recount it.
//
// Keyed on the collection's row count and highest id, both read off the
// collection index without touching a payload. That catches rows being added
// or removed immediately; an in-place rewrite of existing rows (same keys) is
// picked up when the TTL lapses.

interface MatchedCountEntry {
  signature: string;
  matched: number;
  expiresAt: number;
}

const MATCHED_COUNT_TTL_MS = 5 * 60_000;
const MATCHED_COUNT_MAX_ENTRIES = 64;

const matchedCountCache = new Map<number, MatchedCountEntry>();

export class FeedDataViewService {
  /**
   * Rows whose payload merged in more than one import. Cached — see
   * `matchedCountCache` above.
   */
  private async getMatchedRowCount(dataCollectionId: number): Promise<number> {
    const [sigRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n, MAX(materialized_id) AS hi
         FROM feed_materialized_row FORCE INDEX (uq_materialized_collection_key)
        WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    const signature = `${sigRows[0]?.n ?? 0}:${sigRows[0]?.hi ?? 0}`;

    const hit = matchedCountCache.get(dataCollectionId);
    if (hit && hit.signature === signature && hit.expiresAt > Date.now()) {
      return hit.matched;
    }

    const [matchedCount] = await argosPool.query<RowDataPacket[]>(
      `SELECT COUNT(*) as matched
         FROM feed_materialized_row
        WHERE data_collection_id = ?
          AND JSON_LENGTH(COALESCE(contributing_imports, '[]')) > 1`,
      [dataCollectionId]
    );
    const matched = Number(matchedCount[0]?.matched ?? 0);

    matchedCountCache.delete(dataCollectionId);
    while (matchedCountCache.size >= MATCHED_COUNT_MAX_ENTRIES) {
      const oldest = matchedCountCache.keys().next();
      if (oldest.done) break;
      matchedCountCache.delete(oldest.value);
    }
    matchedCountCache.set(dataCollectionId, {
      signature,
      matched,
      expiresAt: Date.now() + MATCHED_COUNT_TTL_MS,
    });
    return matched;
  }

  /**
   * When this collection was last materialized. Part of the scan cache key so a
   * re-import invalidates cached match lists without any explicit busting.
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

  async getDataViewConfig(dataCollectionId: number): Promise<DataViewConfig | null> {
    log.info('getDataViewConfig', 'Fetching for collection:', dataCollectionId);

    const [rows] = await argosPool.query<FeedDataViewConfigRow[]>(
      `SELECT * FROM feed_data_view_config WHERE data_collection_id = ?`,
      [dataCollectionId]
    );

    log.info('getDataViewConfig', 'Rows found:', rows.length);

    if (rows.length === 0) return null;

    const row = rows[0]!;
    log.info('getDataViewConfig', 'Raw config value:', row.config);
    log.info('getDataViewConfig', 'Type of config:', typeof row.config);

    try {
      let parsed: DataViewConfig;

      if (typeof row.config === 'string') {
        log.info('getDataViewConfig', 'Parsing string config');
        parsed = JSON.parse(row.config);
      } else if (typeof row.config === 'object' && row.config !== null) {
        log.info('getDataViewConfig', 'Config is already an object');
        parsed = row.config as unknown as DataViewConfig;
      } else {
        log.info('getDataViewConfig', 'Config is null or unexpected type');
        return null;
      }

      log.info('getDataViewConfig', 'Parsed config:', JSON.stringify(parsed, null, 2));
      return parsed;
    } catch (e) {
      log.error('getDataViewConfig', 'Parse error:', e);
      return null;
    }
  }

  async saveDataViewConfig(dataCollectionId: number, config: DataViewConfig): Promise<void> {
    const configJson = JSON.stringify(config);
    await argosPool.query(
      `INSERT INTO feed_data_view_config (data_collection_id, config) 
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE config = ?, updated_at = NOW()`,
      [dataCollectionId, configJson, configJson]
    );
  }


  async getMergedDataView(dataCollectionId: number, limit: number = 100): Promise<{
    rows: any[];
    mergeReport: {
      totalPrimaryRows: number;
      matchedRows: number;
      unmatchedSupplementary: { importId: number; importName: string; unmatchedKeys: string[] }[];
    };
  }> {
    const [countResult] = await argosPool.query<RowDataPacket[]>(
      `SELECT COUNT(*) as total, SUM(CASE WHEN JSON_LENGTH(COALESCE(contributing_imports, '[]')) > 1 THEN 1 ELSE 0 END) as matched FROM feed_materialized_row WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    const totalRows = Number(countResult[0]?.total || 0);
    const matchedRows = Number(countResult[0]?.matched || 0);

    if (totalRows === 0) {
      return { rows: [], mergeReport: { totalPrimaryRows: 0, matchedRows: 0, unmatchedSupplementary: [] } };
    }

    const [rows] = await argosPool.query<any[]>(
      `SELECT mapped_payload FROM feed_materialized_row WHERE data_collection_id = ? ORDER BY materialized_id ASC LIMIT ?`,
      [dataCollectionId, limit]
    );

    const parsedRows = rows.map(row => {
      try {
        return typeof row.mapped_payload === 'string' ? JSON.parse(row.mapped_payload) : row.mapped_payload;
      } catch {
        return row.mapped_payload;
      }
    });

    const [reportRows] = await argosPool.query<FeedDataViewMergeReportRow[]>(
      `SELECT * FROM feed_data_view_merge_report WHERE data_collection_id = ?`,
      [dataCollectionId]
    );

    const unmatchedSupplementary = reportRows.map(r => ({
      importId: r.import_id,
      importName: r.import_name,
      unmatchedKeys: typeof r.unmatched_keys === 'string' ? JSON.parse(r.unmatched_keys) : r.unmatched_keys
    }));

    return {
      rows: parsedRows,
      mergeReport: {
        totalPrimaryRows: totalRows,
        matchedRows,
        unmatchedSupplementary
      }
    };
  }





  async cleanupDeletedImport(dataCollectionId: number, deletedImportId: number): Promise<void> {
    const config = await this.getDataViewConfig(dataCollectionId);
    
    if (!config) return;
    
    const updatedSelectedColumns = config.selectedColumns.filter(
      s => s.importId !== deletedImportId
    );
    
    const updatedJoins = config.joins.filter(
      j => j.sourceImportId !== deletedImportId && j.targetImportId !== deletedImportId
    );
    
    let updatedPrimaryImportId = config.primaryImportId;
    if (config.primaryImportId === deletedImportId) {
      updatedPrimaryImportId = updatedSelectedColumns.length > 0 
        ? updatedSelectedColumns[0]!.importId 
        : null;
    }
    
    const updatedConfig: DataViewConfig = {
      primaryImportId: updatedPrimaryImportId,
      selectedColumns: updatedSelectedColumns,
      joins: updatedJoins,
    };
    
    await this.saveDataViewConfig(dataCollectionId, updatedConfig);
  }



  /**
   * Streams the materialized view for download.
   * type 'original'    → raw mapped payloads.
   * type 'transformed' → payloads after the given export's transformer chain
   *                      AND its exclusion filter (requires exportId).
   */
  async getDataViewForDownload(
    dataCollectionId: number,
    type: 'original' | 'transformed',
    exportId?: number
  ): Promise<any[]> {
    const transformers = type === 'transformed' && exportId
      ? await transformerExecutorService.loadScopedTransformers(dataCollectionId, exportId)
      : [];
  
    // Exclusions behave like a delete_row transformer scoped to this export:
    // a row that MATCHES the filter is dropped from the transformed output.
    const exportFilter = type === 'transformed' && exportId
      ? await feedExportsService.getExportFilter(exportId)
      : null;

    // One "today" for the whole scan, like the export path. Per-row would let a
    // download of a large collection cross midnight UTC and answer a date rule
    // one way at the top of the file and the other way at the bottom.
    const evalContext = createEvalContext();

    const out: Record<string, any>[] = [];
    const BATCH = 2000;
    let lastId = 0;
  
    while (true) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC LIMIT ?`,
        [dataCollectionId, lastId, BATCH]
      );
      if (rows.length === 0) break;
  
      for (const row of rows) {
        lastId = row.materialized_id;
  
        let payload: Record<string, any>;
        try {
          payload = typeof row.mapped_payload === 'string'
            ? JSON.parse(row.mapped_payload)
            : row.mapped_payload;
        } catch {
          continue;
        }
  
        const variants = transformers.length > 0
          ? transformerExecutorService
              .applyTransformersToRowMulti(payload, transformers, evalContext)
              .rows.map(v => v.row)
          : [payload];

        for (const variant of variants) {
          if (transformerExecutorService.isExcludedByFilter(variant, exportFilter, evalContext)) continue;
          out.push(variant);
        }
      }
  
      if (rows.length < BATCH) break;
    }
  
    return out;
  }
 



  
  /**
   * Streaming variant of getDataViewForDownload. Yields materialized rows one at
   * a time (read from the DB in batches) instead of collecting them into a single
   * array, so downloading a full collection stays bounded in memory. Same
   * transformer + exclusion-filter semantics as getDataViewForDownload:
   *   - transformed + exportId → scoped transformers applied, export filter drops
   *     matching rows.
   *   - anything else → raw materialized payload.
   */

  async *streamDataViewForDownload(
    dataCollectionId: number,
    _type: 'original' | 'transformed' = 'transformed',
    exportId?: number
  ): AsyncGenerator<Record<string, any>, void, undefined> {
    const config = await this.getDataViewConfig(dataCollectionId);
    const selections = config?.selectedColumns ?? [];
 
    let previewTransformers: any[] = [];
    let previewExportFilter: TransformerConditionConfig | null = null;
    if (exportId) {
      previewTransformers = await transformerExecutorService.loadScopedTransformers(
        dataCollectionId,
        exportId
      );
      previewExportFilter = await feedExportsService.getExportFilter(exportId);
    }

    const evalContext = createEvalContext();

    const BATCH = 2000;
    let lastId = 0;
 
    while (true) {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id, mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ? AND materialized_id > ?
          ORDER BY materialized_id ASC LIMIT ?`,
        [dataCollectionId, lastId, BATCH]
      );
      if (rows.length === 0) break;
 
      for (const r of rows) {
        lastId = r.materialized_id;
 
        let payload: Record<string, any>;
        try {
          payload = typeof r.mapped_payload === 'string'
            ? JSON.parse(r.mapped_payload)
            : r.mapped_payload;
        } catch {
          continue;
        }
 
        // Apply the export's transformer chain for displayed values. Excluded
        // rows are kept (not dropped) — we only mirror the paginated payload
        // handling: a delete_row match keeps the pre-transform payload.
        //
        // A download is not bound to one row per materialized row the way the
        // paginated table is, so expand_row emits every variant here, exactly
        // as the export does.
        let payloads: Record<string, any>[] = [payload];
        if (exportId) {
          const result = transformerExecutorService.applyTransformersToRowMulti(payload, previewTransformers, evalContext);
          if (result.rows.length > 0) {
            payloads = result.rows.map(v => v.row);
            // isExcludedByFilter(payload, previewExportFilter) would flag the row
            // in the table; for a download we still include it, so it's not called.
            void previewExportFilter;
          }
        }

        for (const variant of payloads) {
          // Re-key to the same columns the table renders: config selections become
          // import_<id>_<col>, and any extra transformer fields are surfaced clean.
          const shaped: Record<string, any> = {};
          if (selections.length > 0) {
            const covered = new Set<string>();
            for (const selection of selections) {
              for (const col of selection.columns) {
                shaped[`import_${selection.importId}_${col}`] = variant[col] ?? null;
                covered.add(col);
              }
            }
            for (const [key, value] of Object.entries(variant)) {
              if (covered.has(key)) continue;
              shaped[key] = value;
            }
          } else {
            Object.assign(shaped, variant);
          }

          yield shaped;
        }
      }
 
      if (rows.length < BATCH) break;
    }
  }
 






  /**
   * Whether this collection has any transformer that could change a row. Gates
   * the Data View's Original/Transformed toggle and the per-row compare drawer,
   * which is the only place a user can see *which* rules fired for a row.
   */
  async hasTransformations(dataCollectionId: number): Promise<boolean> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT 1 FROM feed_transformer
        WHERE data_collection_id = ? AND is_enabled = 1
        LIMIT 1`,
      [dataCollectionId]
    );
    return rows.length > 0;
  }













 
  async getDataViewRowsPaginated(
    dataCollectionId: number,
    page: number = 1,
    pageSize: number = 100,
    sorts: DataViewSort[] = [],
    filters?: DataViewColumnFilters,
    globalSearch: string = '',
    previewExportId?: number
  ): Promise<{
    rows: any[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    mergeReport: {
      totalPrimaryRows: number;
      matchedRows: number;
      unmatchedSupplementary: { importId: number; importName: string; unmatchedKeys: string[] }[];
    } | null;
    excludedOnPage: number;
  }> {
    // ── View config + the export's transformer chain ────────────────────────────
    // Loaded up front: which columns a filter or sort has to be evaluated against
    // depends on what the chain rewrites.
    const config = await this.getDataViewConfig(dataCollectionId);
    const selections = config?.selectedColumns ?? [];

    let previewTransformers: any[] = [];
    let previewExportFilter: TransformerConditionConfig | null = null;
    if (previewExportId) {
      previewTransformers = await transformerExecutorService.loadScopedTransformers(
        dataCollectionId,
        previewExportId
      );
      // Exclusions run like a delete_row transformer for this export: a row that
      // MATCHES the filter is marked excluded (struck out in the preview).
      previewExportFilter = await feedExportsService.getExportFilter(previewExportId);
    }

    // Resolved with the chain, not per row: this closure runs over the whole
    // scan, and the chain and the exclusion filter must agree about what day
    // it is for any single row.
    const evalContext = createEvalContext();

    /** Runs the chain over one raw payload, mirroring the preview's semantics. */
    const transformRow = (raw: Record<string, any>): { payload: Record<string, any>; excluded: boolean } => {
      if (!previewExportId) return { payload: raw, excluded: false };
      const result = transformerExecutorService.applyTransformersToRowForPreview(raw, previewTransformers, evalContext);
      if (result.deleted) return { payload: raw, excluded: true };
      const payload = result.row;
      return {
        payload,
        excluded: transformerExecutorService.isExcludedByFilter(payload, previewExportFilter, evalContext),
      };
    };

    /**
     * Re-prefixes payload keys per the saved config for the wire response, and
     * tags the row with its materialized id.
     *
     * The id is what the row-comparison lookup keys on. Its position on the
     * page cannot serve: as soon as a sort or filter is applied, "the 40th row
     * you can see" and "the 40th row by materialized_id" are different rows,
     * and comparing the wrong one is worse than not offering the comparison.
     */
    const prefixRow = (
      payload: Record<string, any>,
      excluded: boolean,
      materializedId: number
    ): Record<string, any> => {
      const prefixed: Record<string, any> = {};
      if (selections.length > 0) {
        const covered = new Set<string>();
        for (const selection of selections) {
          for (const col of selection.columns) {
            prefixed[`import_${selection.importId}_${col}`] = payload[col] ?? null;
            covered.add(col);
          }
        }
        // Fields transformers created that aren't in the view config (custom
        // fields, set/copy targets) — surface them as extra clean-named columns.
        for (const [key, value] of Object.entries(payload)) {
          if (covered.has(key)) continue;
          prefixed[key] = value;
        }
      } else {
        Object.assign(prefixed, payload);
      }
      if (excluded) prefixed.__excluded_by_transformer = true;
      prefixed.__materialized_id = materializedId;
      return prefixed;
    };

    const parsePayload = (value: unknown): Record<string, any> | null => {
      try {
        return typeof value === 'string' ? JSON.parse(value) : (value as Record<string, any>);
      } catch {
        return null;
      }
    };

    // ── Filters, search and sort ────────────────────────────────────────────────
    // Keys arrive prefixed. `dataview-query` owns what each operator means, and
    // owns it twice — once as SQL, once in memory — so the two paths below
    // cannot drift apart.
    const searchTerm = (globalSearch ?? '').trim();
    const activeFilters = normalizeFilters(filters);

    // Global search spans the columns the view shows. A collection with no saved
    // view config has no column list to enumerate, and SQL cannot search "every
    // key" — so the keys are read off a sample row instead. Leaving the list
    // empty would make the SQL path match everything while the in-memory path
    // narrowed, which is exactly the kind of drift this file exists to prevent.
    let searchColumns = selections.flatMap(s => s.columns);
    if (searchTerm !== '' && searchColumns.length === 0) {
      const [sampleRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT mapped_payload
           FROM feed_materialized_row
          WHERE data_collection_id = ?
          ORDER BY materialized_id ASC
          LIMIT 1`,
        [dataCollectionId]
      );
      const sample = sampleRows.length > 0 ? parsePayload(sampleRows[0]!.mapped_payload) : null;
      searchColumns = sample ? Object.keys(sample) : [];
    }

    const matchesQuery = (payload: Record<string, any>): boolean =>
      matchesAllFilters(payload, activeFilters) &&
      matchesGlobalSearch(payload, searchColumns, searchTerm);

    // A filter or sort on a column the chain rewrites — type2, shopping_title,
    // anything a `set`/`copy` invents — cannot be answered in SQL: those values
    // exist only after the chain runs, and the stored payload either holds the
    // pre-transform value or no such key at all. Those requests are resolved
    // against transformed rows instead. Columns the chain never touches keep the
    // indexed SQL path, so the common case pays nothing.
    const transformedFields = new Set<string>();
    for (const t of previewTransformers) {
      for (const field of getTransformerTargetFields(t)) transformedFields.add(field);
    }
    const isTransformed = (col?: string | null): boolean =>
      !!col && transformedFields.has(stripImportPrefix(col));

    // Global search reads every shown column, so any rewritten column at all
    // pulls it onto the post-transform path.
    const needsPostTransform =
      previewTransformers.length > 0 &&
      (activeFilters.some(f => transformedFields.has(f.key)) ||
        sorts.some(s => isTransformed(s.column)) ||
        (searchTerm !== '' && searchColumns.some(c => transformedFields.has(stripImportPrefix(c)))));

    // Both branches below set all three before anything reads them, so seeding
    // them here would only be a value nothing uses.
    let total: number;
    let safePage: number;
    let totalPages: number;
    let rows: Record<string, any>[] = [];
    let excludedOnPage = 0;

    if (needsPostTransform) {
      // ── Post-transform scan ───────────────────────────────────────────────────
      // Every row is transformed to decide what matches, so the count and the
      // ordering are both taken from the transformed values. Only the sort keys
      // per match are kept in memory — the page's payloads are re-read afterwards.
      const sortKeys = sorts.map(s => stripImportPrefix(s.column));

      // Paging through a filtered result would otherwise re-scan the whole
      // collection for every page. The scan is keyed by everything that can
      // change its outcome — the rules, the exclusion filter, the filters, the
      // search, the sort, and when the collection was last materialized — so a
      // stale list is never served; it simply misses the cache and rescans.
      const cacheKey = scanCacheKey({
        dataCollectionId,
        previewExportId,
        filters: activeFilters,
        search: searchTerm,
        sorts,
        transformers: previewTransformers,
        exportFilter: previewExportFilter,
        materializedAt: await this.getMaterializedAt(dataCollectionId),
      });

      let matches = readScanCache(cacheKey);

      if (!matches) {
        matches = [];
        const BATCH = 2000;
        let lastId = 0;

        for (;;) {
          const [batch] = await argosPool.query<RowDataPacket[]>(
            `SELECT materialized_id, mapped_payload
               FROM feed_materialized_row
              WHERE data_collection_id = ? AND materialized_id > ?
              ORDER BY materialized_id ASC LIMIT ?`,
            [dataCollectionId, lastId, BATCH]
          );
          if (batch.length === 0) break;

          for (const r of batch) {
            lastId = r.materialized_id;
            const raw = parsePayload(r.mapped_payload);
            if (!raw) continue;

            const { payload } = transformRow(raw);
            if (!matchesQuery(payload)) continue;

            matches.push({
              id: r.materialized_id,
              sortValues: sortKeys.map(k => String(payload[k] ?? '')),
            });
          }

          if (batch.length < BATCH) break;
        }

        if (sorts.length > 0) {
          matches.sort((a, b) => {
            const cmp = compareSortValues(a.sortValues, b.sortValues, sorts);
            return cmp !== 0 ? cmp : a.id - b.id;
          });
        }

        writeScanCache(cacheKey, matches);
      }

      total = matches.length;
      totalPages = Math.max(1, Math.ceil(total / pageSize));
      safePage = Math.min(Math.max(1, page), totalPages);

      const pageIds = matches.slice((safePage - 1) * pageSize, (safePage - 1) * pageSize + pageSize).map(m => m.id);

      if (pageIds.length > 0) {
        const [pageRows] = await argosPool.query<RowDataPacket[]>(
          `SELECT materialized_id, mapped_payload
             FROM feed_materialized_row
            WHERE data_collection_id = ? AND materialized_id IN (?)`,
          [dataCollectionId, pageIds]
        );
        const byId = new Map<number, RowDataPacket>(pageRows.map(r => [r.materialized_id, r]));

        rows = pageIds.flatMap((id) => {
          const raw = parsePayload(byId.get(id)?.mapped_payload);
          if (!raw) return [];
          const { payload, excluded } = transformRow(raw);
          if (excluded) excludedOnPage++;
          return [prefixRow(payload, excluded, id)];
        });
      }
    } else {
      // ── SQL path (filter/sort columns the chain leaves alone) ─────────────────
      const whereParts: string[] = [];
      const whereParams: any[] = [];

      for (const { key, filter } of activeFilters) {
        const predicate = buildFilterPredicate(key, filter);
        if (!predicate) continue;
        whereParts.push(predicate.sql);
        whereParams.push(...predicate.params);
      }

      const searchPredicate = buildGlobalSearchPredicate(searchColumns, searchTerm);
      if (searchPredicate) {
        whereParts.push(searchPredicate.sql);
        whereParams.push(...searchPredicate.params);
      }

      const filterClause = whereParts.length > 0 ? 'AND ' + whereParts.join(' AND ') : '';

      const [countRows] = await argosPool.query<any[]>(
        `SELECT COUNT(*) as total
           FROM feed_materialized_row
          WHERE data_collection_id = ? ${filterClause}`,
        [dataCollectionId, ...whereParams]
      );
      total = Number(countRows[0]?.total ?? 0);
      totalPages = Math.max(1, Math.ceil(total / pageSize));
      safePage = Math.min(Math.max(1, page), totalPages);
      const offset = (safePage - 1) * pageSize;

      const order = buildOrderClause(sorts);

      // The page's ids first, then its payloads. Left to itself, MySQL answers
      // `ORDER BY materialized_id LIMIT 100` by walking the primary key across
      // every collection in the table and discarding rows until 100 match —
      // minutes on a large collection whose ids sit late in the table. Forcing
      // the collection index keeps the scan inside this collection.
      const [idRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT materialized_id
           FROM feed_materialized_row FORCE INDEX (uq_materialized_collection_key)
          WHERE data_collection_id = ? ${filterClause}
          ${order.sql}
          LIMIT ? OFFSET ?`,
        [dataCollectionId, ...whereParams, ...order.params, pageSize, offset]
      );
      const pageIds = idRows.map(r => Number(r.materialized_id));

      if (pageIds.length > 0) {
        const [pageRows] = await argosPool.query<RowDataPacket[]>(
          `SELECT materialized_id, mapped_payload
             FROM feed_materialized_row
            WHERE data_collection_id = ? AND materialized_id IN (?)`,
          [dataCollectionId, pageIds]
        );
        const byId = new Map<number, RowDataPacket>(pageRows.map(r => [Number(r.materialized_id), r]));

        rows = pageIds.flatMap((id) => {
          const raw = parsePayload(byId.get(id)?.mapped_payload);
          if (!raw) return [];
          const { payload, excluded } = transformRow(raw);
          if (excluded) excludedOnPage++;
          return [prefixRow(payload, excluded, id)];
        });
      }
    }


    // ── Merge report (materialize keeps this table current) ─────────────────────
    const matchedRows = await this.getMatchedRowCount(dataCollectionId);

    const [reportRows] = await argosPool.query<any[]>(
      `SELECT import_id, import_name, unmatched_keys
         FROM feed_data_view_merge_report
        WHERE data_collection_id = ?`,
      [dataCollectionId]
    );
    const mergeReport = {
      totalPrimaryRows: total,
      matchedRows,
      unmatchedSupplementary: reportRows.map((r) => ({
        importId: r.import_id,
        importName: r.import_name,
        unmatchedKeys: typeof r.unmatched_keys === 'string'
          ? JSON.parse(r.unmatched_keys)
          : (r.unmatched_keys ?? []),
      })),
    };
  
    return {
      rows,
      total,
      page: safePage,
      pageSize,
      totalPages,
      mergeReport,
      excludedOnPage,
    };
  }



 
  /**
   * Side-by-side comparison for one materialized row: the raw mapped payload
   * vs. what the given export's transformer chain + exclusion filter would
   * produce. A row dropped by the exclusion filter reports isDeleted: true.
   */
  async getRowComparison(
    dataCollectionId: number,
    rowIndex: number,
    exportId?: number,
    materializedId?: number
  ): Promise<{
    original: Record<string, any>;
    transformed: Record<string, any>;
    isDeleted: boolean;
    hasOriginalData: boolean;
    transformLog: TransformerTraceEntry[];
  } | null> {
    // Prefer the id the table handed back with the row. Falling back to the
    // offset keeps older callers working, but that lookup only agrees with what
    // is on screen when the table is unsorted and unfiltered.
    const [rows] = materializedId !== undefined
      ? await argosPool.query<RowDataPacket[]>(
          `SELECT mapped_payload
             FROM feed_materialized_row
            WHERE data_collection_id = ? AND materialized_id = ?`,
          [dataCollectionId, materializedId]
        )
      : await argosPool.query<RowDataPacket[]>(
          `SELECT mapped_payload
             FROM feed_materialized_row
            WHERE data_collection_id = ?
            ORDER BY materialized_id ASC
            LIMIT 1 OFFSET ?`,
          [dataCollectionId, rowIndex]
        );
    if (rows.length === 0) return null;
  
    let original: Record<string, any>;
    try {
      original = typeof rows[0]!.mapped_payload === 'string'
        ? JSON.parse(rows[0]!.mapped_payload)
        : rows[0]!.mapped_payload;
    } catch {
      return null;
    }
  
    if (!exportId) {
      return {
        original,
        transformed: original,
        isDeleted: false,
        hasOriginalData: true,
        transformLog: [],
      };
    }
  
    const chain = await transformerExecutorService.loadScopedTransformers(dataCollectionId, exportId);
    const exportFilter = await feedExportsService.getExportFilter(exportId);
    const evalContext = createEvalContext();
    const result = transformerExecutorService.traceTransformersForRow(original, chain, evalContext);

    if (result.deleted) {
      return {
        original,
        transformed: result.row,
        isDeleted: true,
        hasOriginalData: true,
        transformLog: result.log,
      };
    }

    // Exclusion filter: a row that matches is dropped from this export.
    const excluded = transformerExecutorService.isExcludedByFilter(result.row, exportFilter, evalContext);

    return {
      original,
      transformed: result.row,
      isDeleted: excluded,
      hasOriginalData: true,
      transformLog: result.log,
    };
  }

}

export const feedDataViewService = new FeedDataViewService();