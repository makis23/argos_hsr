// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/resource-store.ts
//
// Row-level access layer for the per-resource catalog tables that replaced the
// `shopify_seo_scan_cache` blob: shopify_product / _collection / _page /
// _article, plus shopify_resource_detail, shopify_collection_product,
// shopify_scan_state and shopify_seo_rollup.
//
// LAYERING: this module sits at the same level as core.ts. It imports only
// argosPool, ./types and ../seo-rules — deliberately NOT ./core, so it cannot
// close an import cycle (a cycle here is a silent runtime `undefined`, not a
// compile error). Every export therefore takes a resolved numeric storeId;
// store lookup stays in the callers that already do it.
//
// SQL SAFETY: table and column names come only from the frozen maps below and
// are the sole interpolated identifiers (identifiers cannot be bound). Every
// VALUE is a `?` placeholder.
//
// NEVER `SELECT *`: body_html lives in shopify_resource_detail precisely so
// the hot dashboard paths never touch it, and a wildcard would undo that.

import { argosPool } from '../../../../../config/database';
import { ISSUE_BIT, classifyIntrinsic, issueKeysFromMask } from '../seo-rules';
import type { IssueKey, Severity, SeoLiveStatus, SeoResourceType, SeoRow, SeoRowFull, RowFilter, EnrichedRow, CountsByType, StoreRollup, ScanState, UpsertRow } from '@argos/types';
import { log } from '../../../../../utils/log';

/** Log tag — one grep (`[seo-rows]`) finds every table write in prod logs. */
const TAG = '[seo-rows]';

// ---------------------------------------------------------------------------
// Frozen identifier maps — the only strings ever interpolated into SQL.
// ---------------------------------------------------------------------------
export const TABLE_BY_TYPE: Readonly<Record<SeoResourceType, string>> = Object.freeze({
  product: 'shopify_product',
  collection: 'shopify_collection',
  page: 'shopify_page',
  article: 'shopify_article',
});

const DETAIL_TABLE = 'shopify_resource_detail';
const MEMBER_TABLE = 'shopify_collection_product';
const STATE_TABLE = 'shopify_scan_state';
const ROLLUP_TABLE = 'shopify_seo_rollup';

export const ALL_TYPES: readonly SeoResourceType[] = Object.freeze([
  'product',
  'collection',
  'page',
  'article',
]);

/** Character widths of the VARCHAR columns, mirroring the DDL
 *  (apps/server/scripts/2026-08-13_blob_normalization_ddl.sql). Referenced by
 *  every truncation site so a width change happens in exactly one place. */
export const COLUMN_WIDTHS = Object.freeze({
  name: 255,
  handle: 255,
  blogHandle: 255,
  metaTitle: 512,
  vendor: 255,
  productType: 255,
});

/** The GID prefix each resource type uses, for rebuilding ids on read. */
const GID_PREFIX_BY_TYPE: Readonly<Record<SeoResourceType, string>> = Object.freeze({
  product: 'gid://shopify/Product/',
  collection: 'gid://shopify/Collection/',
  page: 'gid://shopify/Page/',
  article: 'gid://shopify/Article/',
});

/**
 * Shopify GID -> the numeric id we store.
 *
 * Ids are kept as BIGINT rather than the full `gid://shopify/Product/123`
 * string: a GID is ~41 bytes, InnoDB repeats the primary key inside every
 * secondary index, and this table has five of them.
 *
 * Throws on anything unparseable rather than returning 0 — a silent 0 would
 * collapse every bad id onto one row and quietly corrupt the store's catalog.
 * Callers surface it; the scan skips the row and logs.
 */
export function numericIdFromGid(gid: string): number {
  const tail = String(gid ?? '').split('/').pop() ?? '';
  // A bare numeric id is accepted too — some Shopify payloads carry the
  // legacy REST id rather than a GID.
  if (!/^\d+$/.test(tail)) {
    throw new Error(`Unparseable Shopify id: ${JSON.stringify(gid)}`);
  }
  const numeric = Number(tail);
  if (!Number.isSafeInteger(numeric)) {
    throw new Error(`Shopify id exceeds safe integer range: ${tail}`);
  }
  return numeric;
}

/** Numeric id -> the GID the API and the frontend speak. The table the row
 *  came from supplies the type, so nothing has to be stored to do this. */
export function gidFromNumericId(type: SeoResourceType, shopifyId: number | string): string {
  return `${GID_PREFIX_BY_TYPE[type]}${shopifyId}`;
}

/** Resource type from a GID. Needed on every id-based read now that ids are
 *  stored numerically — a bare number does not say which table it belongs to,
 *  and the same number can exist as several types. */
export function resourceTypeFromGid(gid: string): SeoResourceType | null {
  if (/\/Product\//i.test(gid)) return 'product';
  if (/\/Collection\//i.test(gid)) return 'collection';
  if (/\/Article\//i.test(gid)) return 'article';
  if (/\/(OnlineStorePage|Page)\//i.test(gid)) return 'page';
  return null;
}

/** Columns every scan writes. */
const LIGHT_COLUMNS = [
  'name',
  'handle',
  'meta_title',
  'meta_description',
  'live_status',
  'shopify_updated_at',
  'issue_mask',
  'title_hash',
  'desc_hash',
] as const;

/** Per-type additions to the light set. */
const LIGHT_EXTRA: Readonly<Record<SeoResourceType, readonly string[]>> = Object.freeze({
  product: [],
  collection: [],
  page: [],
  article: ['blog_handle'],
});

/** Detail columns that live on the resource row itself (small). body_html is
 *  NOT here — it lives in shopify_resource_detail. */
const DETAIL_EXTRA: Readonly<Record<SeoResourceType, readonly string[]>> = Object.freeze({
  product: ['vendor', 'product_type'],
  collection: [],
  page: [],
  article: [],
});

/** Read column list. `severity` is a generated column: readable, never written. */
function selectColumns(type: SeoResourceType): readonly string[] {
  return [
    'shopify_id',
    ...LIGHT_COLUMNS,
    ...LIGHT_EXTRA[type],
    ...DETAIL_EXTRA[type],
    'severity',
    'is_dup_title',
    'is_dup_desc',
    'app_published_at',
  ];
}

/** The same list qualified with a table alias, for joined queries. */
function selectColumnsAliased(type: SeoResourceType, alias: string): string {
  return selectColumns(type)
    .map((column) => `${alias}.${column}`)
    .join(', ');
}

// Batching. max_allowed_packet is 32MB; these keep every statement far under
// it while bounding the number of round-trips.
const LIGHT_BATCH = 500;
const DETAIL_BATCH = 200;
const DETAIL_BYTE_BUDGET = 4 * 1024 * 1024;
/** Concurrent single-row UPDATEs in applyMetaUpdates — bounded below the
 *  pool's connectionLimit (10) so a publish can't starve other requests. */
const META_UPDATE_CONCURRENCY = 5;
/** Hard ceiling on OFFSET so a crafted request can't ask for an unbounded
 *  index walk. 100k = 4,000 scroll pages at the UI's page size of 25. */
const MAX_OFFSET = 100_000;
const SCAN_TTL_SECONDS = 30 * 60;







const TYPE_TO_COUNT_KEY: Readonly<Record<SeoResourceType, keyof CountsByType>> = Object.freeze({
  product: 'products',
  collection: 'collections',
  page: 'pages',
  article: 'articles',
});

const emptyCounts = (): CountsByType => ({
  products: 0,
  collections: 0,
  pages: 0,
  articles: 0,
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** `?, ?, ?` for an IN-list or tuple. Callers must guard count > 0 — an empty
 *  list would render `IN ()`, a SQL syntax error. */
function sqlPlaceholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size) as T[]);
  return chunks;
}

function groupItemsByType<T extends { type: SeoResourceType }>(
  items: readonly T[],
): Map<SeoResourceType, T[]> {
  const grouped = new Map<SeoResourceType, T[]>();
  for (const item of items) {
    const list = grouped.get(item.type) ?? [];
    list.push(item);
    grouped.set(item.type, list);
  }
  return grouped;
}

/** Truncate to a column's character width before insert. Under
 *  STRICT_TRANS_TABLES an over-length value raises and rolls back the WHOLE
 *  multi-row batch — and page/article titles come from an uncapped Shopify
 *  metafield, so this is a real failure mode, not a theoretical one.
 *  If the cut lands inside a surrogate pair, the lone half is dropped rather
 *  than stored as U+FFFD mojibake. */
function fit(value: string | undefined | null, maxChars: number): string {
  const text = value ?? '';
  if (text.length <= maxChars) return text;
  let cut = text.slice(0, maxChars);
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

/** Escape %, _ and \ so a merchant's search text matches literally — the old
 *  in-memory path used .includes(), where these had no special meaning. */
function escapeLikePattern(needle: string): string {
  return needle.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Shopify's ISO timestamp -> a DATETIME(3)-compatible value. Invalid or
 *  absent input becomes NULL rather than an epoch-zero row. */
function toDateOrNull(iso: string | undefined | null): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Rebuild the storefront URL. `url` is deliberately NOT a column: it is fully
 *  determined by shop domain + type + handle, and storing it would propagate
 *  the empty-shopDomain rows fetchRowsByIds can produce. */
function buildUrl(
  shopDomain: string,
  type: SeoResourceType,
  handle: string,
  blogHandle?: string,
): string {
  if (!shopDomain || !handle) return '';
  switch (type) {
    case 'product':
      return `${shopDomain}/products/${handle}`;
    case 'collection':
      return `${shopDomain}/collections/${handle}`;
    case 'page':
      return `${shopDomain}/pages/${handle}`;
    case 'article':
      return blogHandle ? `${shopDomain}/blogs/${blogHandle}/${handle}` : '';
  }
}

function mapRow(raw: any, type: SeoResourceType, shopDomain: string): EnrichedRow {
  const issueMask = Number(raw.issue_mask ?? 0);
  const isDupTitle = Boolean(raw.is_dup_title);
  const isDupDesc = Boolean(raw.is_dup_desc);
  return {
    id: gidFromNumericId(type, raw.shopify_id),
    type,
    name: raw.name ?? '',
    handle: raw.handle ?? '',
    url: buildUrl(shopDomain, type, raw.handle ?? '', raw.blog_handle),
    metaTitle: raw.meta_title ?? '',
    metaDescription: raw.meta_description ?? '',
    updatedAt: raw.shopify_updated_at ? new Date(raw.shopify_updated_at).toISOString() : '',
    liveStatus: (raw.live_status ?? 'unknown') as SeoLiveStatus,
    issues: issueKeysFromMask(issueMask, isDupTitle, isDupDesc),
    severity: raw.severity as Severity,
    isDuplicateTitle: isDupTitle,
    isDuplicateDescription: isDupDesc,
  };
}

function mapRowFull(
  raw: any,
  type: SeoResourceType,
  shopDomain: string,
): SeoRowFull & { issues: IssueKey[] } {
  const base = mapRow(raw, type, shopDomain);
  // `issues` rides along: bulk-generate prefers the row-carried, corpus-
  // computed classification (issue_mask + is_dup_*) over re-running
  // classifyRows on a subset, which would lose duplicate verdicts whose
  // partner row isn't in the subset.
  const row: SeoRowFull & { issues: IssueKey[] } = {
    id: base.id,
    type: base.type,
    name: base.name,
    handle: base.handle,
    url: base.url,
    metaTitle: base.metaTitle,
    metaDescription: base.metaDescription,
    updatedAt: base.updatedAt,
    liveStatus: base.liveStatus,
    issues: base.issues,
  };
  if (raw.vendor != null) row.vendor = raw.vendor;
  if (raw.product_type != null) row.productType = raw.product_type;
  if (raw.body_html != null) row.bodyHtml = raw.body_html;
  return row;
}

/**
 * Build the WHERE fragment shared by the row query and every count. One
 * implementation of the filter language so a page and its badge can never
 * disagree. Type-independent by design — resource type picks the TABLE, never
 * a predicate — which is what lets one build serve all four tables.
 *
 * `includeSearch` stays a parameter for callers that need needle-free
 * aggregates; both current consumers (`total`/`totalPages` and the per-type
 * tab badges) now include the search needle so every number on screen
 * describes the same result set.
 */
/** Resolve the predicate's per-type tokens for one resource table. The
 *  predicate stays type-independent (one build, four tables); only the
 *  pending-draft anti-join needs the concrete table and type spelled out. */
function predicateForType(sql: string, type: SeoResourceType): string {
  return sql.split('__RTYPE__').join(type).split('__RTBL__').join(TABLE_BY_TYPE[type]);
}

function buildPredicate(
  filter: RowFilter,
  opts: { includeSearch: boolean },
): { sql: string; params: any[] } {
  const clauses: string[] = ['store_id = ?'];
  const params: any[] = [filter.storeId];

  if (filter.severity && filter.severity !== 'all') {
    clauses.push('severity = ?');
    params.push(filter.severity);
  }

  if (filter.issueKeys && filter.issueKeys.length > 0) {
    // A row matches if it triggers ANY requested issue. On these tables
    // duplicates are flag columns (never mask bits), and good_* is suppressed
    // when the matching duplicate flag is set — mirroring classifyRows.
    const issueClauses: string[] = [];
    let intrinsicBits = 0;
    for (const key of filter.issueKeys) {
      if (
        key !== 'duplicate_title' &&
        key !== 'duplicate_description' &&
        key !== 'good_title' &&
        key !== 'good_description'
      ) {
        intrinsicBits |= ISSUE_BIT[key];
      }
    }
    if (intrinsicBits !== 0) {
      issueClauses.push('(issue_mask & ?) <> 0');
      params.push(intrinsicBits);
    }
    for (const key of filter.issueKeys) {
      if (key === 'duplicate_title') issueClauses.push('is_dup_title = 1');
      else if (key === 'duplicate_description') issueClauses.push('is_dup_desc = 1');
      else if (key === 'good_title') {
        issueClauses.push('((issue_mask & ?) <> 0 AND is_dup_title = 0)');
        params.push(ISSUE_BIT.good_title);
      } else if (key === 'good_description') {
        issueClauses.push('((issue_mask & ?) <> 0 AND is_dup_desc = 0)');
        params.push(ISSUE_BIT.good_description);
      }
    }
    if (issueClauses.length > 0) clauses.push(`(${issueClauses.join(' OR ')})`);
  }

  if (filter.status && filter.status !== 'all') {
    clauses.push(filter.status === 'live' ? "live_status = 'live'" : "live_status <> 'live'");
  }

  if (filter.resolution && filter.resolution !== 'all') {
    if (filter.resolution === 'published') {
      // Denormalized onto the resource row so this branch never touches the
      // drafts table on the read path.
      clauses.push('app_published_at IS NOT NULL');
    } else {
      // 'unresolved' = not published through this app AND no pending draft.
      // A resource someone already drafted for is in flight — it sits on the
      // review page, not in the to-do list (owner request, mirroring how
      // published rows are excluded). Discarding the draft deletes its row
      // (dual-write mirror of the PATCH), which puts the resource back here.
      // The anti-join probes k_store_res (store_id, resource_type,
      // shopify_id); __RTYPE__/__RTBL__ are resolved per resource table by
      // predicateForType because the outer column and type literal differ
      // per branch.
      clauses.push('app_published_at IS NULL');
      clauses.push(
        `NOT EXISTS (SELECT 1 FROM shopify_activity_log_draft pd
                      WHERE pd.store_id = ? AND pd.resource_type = '__RTYPE__'
                        AND pd.shopify_id = __RTBL__.shopify_id
                        AND pd.published = 0)`,
      );
      params.push(filter.storeId);
    }
  }

  const needle = (filter.search ?? '').trim();
  if (opts.includeSearch && needle) {
    // Match word by word, not the phrase verbatim. Names can carry runs of
    // whitespace ("___ of ___  (Fluorescent...") that the browser collapses
    // on screen, so text copied from the table is NOT a literal substring
    // of the stored name and a phrase LIKE found nothing. Every word must
    // appear (in any of the three fields); order and spacing don't matter.
    const words = needle.split(/\s+/).filter(Boolean).slice(0, 8);
    for (const word of words) {
      clauses.push('(name LIKE ? OR meta_title LIKE ? OR meta_description LIKE ?)');
      const likePattern = `%${escapeLikePattern(word)}%`;
      params.push(likePattern, likePattern, likePattern);
    }
  }

  return { sql: clauses.join(' AND '), params };
}

function typesFor(filter: RowFilter): SeoResourceType[] {
  return filter.resourceType && filter.resourceType !== 'all'
    ? [filter.resourceType]
    : [...ALL_TYPES];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * One filtered, sorted page of rows.
 *
 * Single-type calls (every dashboard table request) run a DEFERRED JOIN: the
 * inner query walks k_page in (name, shopify_id) order and is covered
 * end-to-end, so OFFSET N costs N index entries and only `pageSize` clustered
 * lookups — not N of them. That is what keeps plain OFFSET viable instead of
 * forcing keyset paging through the frontend's view-cache.
 *
 * Type-less calls (`resourceType: 'all'` — the dashboard summary and the
 * review-drafts fallback) resolve the page WINDOW in SQL: each table
 * contributes its first offset+size keys (covered walk), a bounded UNION sorts
 * them under the COLUMN'S OWN COLLATION, and only the final window's rows are
 * fetched. Never re-sort collation-ordered keys in JS — utf8mb4_0900_ai_ci is
 * case/accent-insensitive and UTF-16 comparison is not, so a JS re-sort makes
 * pages overlap and drop rows.
 */
export async function selectRowsPage(
  filter: RowFilter,
  page: number,
  pageSize: number,
  shopDomain: string,
): Promise<EnrichedRow[]> {
  const size = Math.max(1, Math.min(200, pageSize));
  const offset = Math.max(0, (Math.max(1, page) - 1) * size);
  if (offset > MAX_OFFSET) return [];

  const types = typesFor(filter);
  const predicate = buildPredicate(filter, { includeSearch: true });

  if (types.length === 1) {
    const type = types[0]!;
    const table = TABLE_BY_TYPE[type];
    // `query`, not `execute`: mysql2's prepared path binds LIMIT args as
    // strings, which MySQL rejects ("Incorrect arguments to mysqld_stmt_execute").
    const [rows]: any = await argosPool.query(
      `SELECT ${selectColumnsAliased(type, 't')}
         FROM ${table} t
         JOIN ( SELECT shopify_id
                  FROM ${table}
                 WHERE ${predicateForType(predicate.sql, type)}
                 ORDER BY name, shopify_id
                 LIMIT ? OFFSET ? ) k
           ON k.shopify_id = t.shopify_id
        WHERE t.store_id = ?
        ORDER BY t.name, t.shopify_id`,
      [...predicate.params, size, offset, filter.storeId],
    );
    return (rows as any[]).map((raw) => mapRow(raw, type, shopDomain));
  }

  // Multi-type: window the KEYS in SQL (collation-correct), then fetch rows.
  const branchLimit = offset + size;
  const keyBranches = types
    .map(
      (type) =>
        `(SELECT '${type}' AS resource_type, name, shopify_id
            FROM ${TABLE_BY_TYPE[type]}
           WHERE ${predicateForType(predicate.sql, type)}
           ORDER BY name, shopify_id
           LIMIT ${branchLimit})`,
    )
    .join(' UNION ALL ');
  const keyParams = types.flatMap(() => predicate.params);
  const [keyRows]: any = await argosPool.query(
    `SELECT resource_type, shopify_id
       FROM ( ${keyBranches} ) merged
      ORDER BY name, shopify_id
      LIMIT ? OFFSET ?`,
    [...keyParams, size, offset],
  );
  const orderedKeys = keyRows as { resource_type: SeoResourceType; shopify_id: number }[];
  if (orderedKeys.length === 0) return [];

  // Keyed by TYPE + id, never id alone: Shopify numbers are unique only within
  // a resource type, so Product 123 and Collection 123 would collide here and
  // one would silently replace the other in the merged page.
  const rowByTypedKey = new Map<string, EnrichedRow>();
  const typedKey = (type: SeoResourceType, shopifyId: number | string) => `${type}:${shopifyId}`;
  await Promise.all(
    [...groupItemsByType(orderedKeys.map((k) => ({ type: k.resource_type, id: k.shopify_id })))].map(
      async ([type, keys]) => {
        const [rows]: any = await argosPool.execute(
          `SELECT ${selectColumnsAliased(type, 't')}
             FROM ${TABLE_BY_TYPE[type]} t
            WHERE t.store_id = ? AND t.shopify_id IN (${sqlPlaceholders(keys.length)})`,
          [filter.storeId, ...keys.map((k) => k.id)],
        );
        for (const raw of rows as any[]) {
          rowByTypedKey.set(typedKey(type, raw.shopify_id), mapRow(raw, type, shopDomain));
        }
      },
    ),
  );
  return orderedKeys
    .map((key) => rowByTypedKey.get(typedKey(key.resource_type, key.shopify_id)))
    .filter((row): row is EnrichedRow => Boolean(row));
}

/**
 * Per-type counts under the active filters INCLUDING the search needle,
 * WITHOUT the tab — drives the tab badges. Search-aware by owner request
 * (2026-08): a search that leaves a tab empty shows 0 on its pill instead
 * of the store-wide total, so the pills always describe the result set.
 * (The original migration kept the needle out so badges stayed stable while
 * typing; that contract is retired.)
 */
export async function countRowsByType(filter: RowFilter): Promise<CountsByType> {
  const counts = emptyCounts();
  // One predicate serves all four tables — it is type-independent by design.
  const predicate = buildPredicate(filter, { includeSearch: true });
  await Promise.all(
    ALL_TYPES.map(async (type) => {
      const [rows]: any = await argosPool.execute(
        `SELECT COUNT(*) AS n FROM ${TABLE_BY_TYPE[type]} WHERE ${predicateForType(predicate.sql, type)}`,
        predicate.params,
      );
      counts[TYPE_TO_COUNT_KEY[type]] = Number(rows?.[0]?.n ?? 0);
    }),
  );
  return counts;
}

/** Total matching rows INCLUDING the search needle — backs total/totalPages. */
export async function countRows(filter: RowFilter): Promise<number> {
  const types = typesFor(filter);
  const predicate = buildPredicate(filter, { includeSearch: true });
  const perTypeCounts = await Promise.all(
    types.map(async (type) => {
      const [rows]: any = await argosPool.execute(
        `SELECT COUNT(*) AS n FROM ${TABLE_BY_TYPE[type]} WHERE ${predicateForType(predicate.sql, type)}`,
        predicate.params,
      );
      return Number(rows?.[0]?.n ?? 0);
    }),
  );
  return perTypeCounts.reduce((sum, n) => sum + n, 0);
}

/**
 * Fetch specific resources by GID. `withDetail` joins shopify_resource_detail
 * and reports per-row freshness: detail is fresh only when it was scanned at
 * or after Shopify's own updatedAt for that row. Callers treat "absent or
 * stale" exactly as the old code treated a cold 'full' cache — re-fetch from
 * Shopify — so a light-only store degrades to today's behaviour instead of
 * prompting the LLM with an empty body.
 */
export async function selectRowsByIds(
  storeId: number,
  ids: string[],
  opts: { withDetail?: boolean; shopDomain?: string } = {},
): Promise<(SeoRowFull & { detailFresh: boolean })[]> {
  const shopDomain = opts.shopDomain ?? '';
  const found: (SeoRowFull & { detailFresh: boolean })[] = [];

  // Group by the type in each GID and query only that type's table. Ids are
  // stored numerically and Shopify numbers are unique only WITHIN a type, so
  // asking all four tables for "123" could return a collection when a product
  // was requested.
  const idsByType = new Map<SeoResourceType, number[]>();
  for (const gid of new Set(ids.filter(Boolean))) {
    const type = resourceTypeFromGid(gid);
    if (!type) {
      log.warn('test-api-calls', `${TAG} selectRowsByIds: unrecognised GID ${gid}`);
      continue;
    }
    const list = idsByType.get(type) ?? [];
    list.push(numericIdFromGid(gid));
    idsByType.set(type, list);
  }
  if (idsByType.size === 0) return [];

  await Promise.all(
    [...idsByType].map(async ([type, numericIds]) => {
      const detailSelect = opts.withDetail
        ? `, d.body_html, (d.detail_scanned_at IS NOT NULL
             AND (t.shopify_updated_at IS NULL
                  OR d.detail_scanned_at >= t.shopify_updated_at)) AS detail_fresh`
        : ', 0 AS detail_fresh';
      const detailJoin = opts.withDetail
        ? `LEFT JOIN ${DETAIL_TABLE} d
             ON d.store_id = t.store_id AND d.resource_type = ?
            AND d.shopify_id = t.shopify_id`
        : '';
      const [rows]: any = await argosPool.execute(
        `SELECT ${selectColumnsAliased(type, 't')}${detailSelect}
           FROM ${TABLE_BY_TYPE[type]} t
           ${detailJoin}
          WHERE t.store_id = ? AND t.shopify_id IN (${sqlPlaceholders(numericIds.length)})`,
        opts.withDetail ? [type, storeId, ...numericIds] : [storeId, ...numericIds],
      );
      for (const raw of rows as any[]) {
        found.push({ ...mapRowFull(raw, type, shopDomain), detailFresh: Boolean(raw.detail_fresh) });
      }
    }),
  );
  return found;
}

/**
 * Whole catalog WITH detail (body_html, vendor, productType) — the working set
 * for a no-selection bulk-generate run.
 *
 * Each row carries `detailFresh` (detail is usable only when it was scanned
 * at or after Shopify's own updatedAt for that row) and `staleDetailCount`
 * totals the false ones, so the caller can repair exactly the stale rows
 * instead of choosing between "trust everything" and "rescan the store".
 */
export async function selectAllRowsWithDetail(
  storeId: number,
  shopDomain: string,
  /** Optional SQL-side narrowing. `issueKeys`/`types` reuse the shared
   *  predicate, so a whole-catalog generate that targets, say, missing
   *  descriptions loads ONLY those rows (with their body_html) instead of
   *  the entire catalog — the issue classification already lives on the
   *  rows (issue_mask + is_dup_*, corpus-computed), so filtering in SQL
   *  loses nothing. */
  filter: { issueKeys?: IssueKey[]; types?: readonly SeoResourceType[] } = {},
): Promise<{ rows: (SeoRowFull & { detailFresh: boolean })[]; staleDetailCount: number }> {
  const rows: (SeoRowFull & { detailFresh: boolean })[] = [];
  let staleDetailCount = 0;
  const types = filter.types ?? ALL_TYPES;
  const predicate = buildPredicate(
    { storeId, issueKeys: filter.issueKeys },
    { includeSearch: false },
  );
  await Promise.all(
    types.map(async (type) => {
      const [raw]: any = await argosPool.execute(
        `SELECT ${selectColumnsAliased(type, 't')}, d.body_html,
                (d.detail_scanned_at IS NOT NULL
                 AND (t.shopify_updated_at IS NULL
                      OR d.detail_scanned_at >= t.shopify_updated_at)) AS detail_fresh
           FROM ( SELECT * FROM ${TABLE_BY_TYPE[type]}
                   WHERE ${predicateForType(predicate.sql, type)} ) t
           LEFT JOIN ${DETAIL_TABLE} d
             ON d.store_id = t.store_id AND d.resource_type = ?
            AND d.shopify_id = t.shopify_id
          ORDER BY t.name, t.shopify_id`,
        [...predicate.params, type],
      );
      for (const record of raw as any[]) {
        if (!record.detail_fresh) staleDetailCount++;
        rows.push({
          ...mapRowFull(record, type, shopDomain),
          detailFresh: Boolean(record.detail_fresh),
        });
      }
    }),
  );
  return { rows, staleDetailCount };
}

/** Whole-catalog read (light columns), for the public GET /seo-scan envelope. */
export async function selectAllRows(
  storeId: number,
  shopDomain: string,
  opts: { types?: readonly SeoResourceType[] } = {},
): Promise<Record<SeoResourceType, SeoRow[]>> {
  const types = opts.types ?? ALL_TYPES;
  const byType: Record<SeoResourceType, SeoRow[]> = {
    product: [],
    collection: [],
    page: [],
    article: [],
  };
  await Promise.all(
    types.map(async (type) => {
      const [rows]: any = await argosPool.execute(
        `SELECT ${selectColumns(type).join(', ')} FROM ${TABLE_BY_TYPE[type]}
          WHERE store_id = ? ORDER BY name, shopify_id`,
        [storeId],
      );
      byType[type] = (rows as any[]).map((raw) => mapRow(raw, type, shopDomain));
    }),
  );
  return byType;
}

/**
 * Persist a freshly-fetched resource in FULL — light columns and detail.
 *
 * `fetchRowsByIds` returns the whole row (name, handle, seo, updatedAt,
 * status AND descriptionHtml/vendor/productType) in a single Shopify call, so
 * writing only the detail half would discard current data we already paid
 * for and leave the dashboard showing a stale meta title.
 *
 * Stamped with the store's CURRENT scan epoch, never a new one: a fresh epoch
 * would make every OTHER row look stale to the next sweep and delete them.
 */
export async function upsertFetchedRows(
  storeId: number,
  type: SeoResourceType,
  rows: readonly UpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const scanState = await readScanState(storeId);
  await upsertLightRows(storeId, type, rows, scanState?.scanEpoch ?? 0);
  await upsertDetailRows(storeId, type, rows);
  // The light upsert reset is_dup_* to 0 (a changed title invalidates the old
  // verdict), so re-scope the duplicate pass to the hashes it just wrote.
  const touchedHashes: number[] = [];
  for (const row of rows) {
    const classification = classifyIntrinsic(row.metaTitle ?? '', row.metaDescription ?? '');
    if (classification.titleHash !== null) touchedHashes.push(classification.titleHash);
    if (classification.descHash !== null) touchedHashes.push(classification.descHash);
  }
  if (touchedHashes.length > 0) {
    await recomputeDuplicates(storeId, { hashes: touchedHashes });
  }
  await refreshStoreRollup(storeId, [type]);
}

/**
 * Cheap "does this store have ANY detail yet?" probe — one indexed row, never
 * body_html. Distinguishes a cold store (never detail-scanned, or cleared)
 * from one with merely a few stale rows: the first wants a bulk warm, the
 * second is repaired per row by the generate paths.
 */
export async function hasAnyDetail(storeId: number): Promise<boolean> {
  const [rows]: any = await argosPool.execute(
    `SELECT 1 FROM ${DETAIL_TABLE} WHERE store_id = ? LIMIT 1`,
    [storeId],
  );
  return (rows as any[]).length > 0;
}

export async function readScanState(storeId: number): Promise<ScanState | null> {
  const [rows]: any = await argosPool.execute(
    `SELECT shop_domain, scanned_at, expires_at, scan_epoch, updated_at,
            (expires_at <= NOW(3)) AS is_stale
       FROM ${STATE_TABLE} WHERE store_id = ? LIMIT 1`,
    [storeId],
  );
  const state = (rows as any[])[0];
  if (!state) return null;
  return {
    shopDomain: state.shop_domain ?? '',
    scannedAt: state.scanned_at?.toISOString?.() ?? '',
    expiresAt: state.expires_at?.toISOString?.() ?? '',
    scanEpoch: Number(state.scan_epoch ?? 0),
    updatedAt: state.updated_at?.toISOString?.() ?? '',
    isStale: Boolean(state.is_stale),
  };
}

export async function readStoreRollup(storeId: number): Promise<StoreRollup | null> {
  const [rows]: any = await argosPool.execute(
    `SELECT resource_type, total, n_critical, n_needs_work, n_good, n_live, n_inactive,
            i_missing_title, i_missing_description, i_missing_all, i_title_len,
            i_title_extreme, i_title_mismatch,
            i_desc_len, i_desc_extreme, i_dup_title, i_dup_description, i_good_title, i_good_description
       FROM ${ROLLUP_TABLE} WHERE store_id = ?`,
    [storeId],
  );
  const rollupRows = rows as any[];
  if (rollupRows.length === 0) return null;

  const severityCounts = { critical: 0, needsWork: 0, good: 0, total: 0 };
  const statusCounts = { live: 0, inactive: 0, total: 0 };
  const totalsByType = emptyCounts();
  const issueTotals = {} as StoreRollup['issueTotals'];
  for (const key of Object.keys(ISSUE_BIT) as IssueKey[]) {
    issueTotals[key] = { ...emptyCounts(), total: 0 };
  }
  const ROLLUP_COLUMN_BY_ISSUE: Record<IssueKey, string> = {
    missing_title: 'i_missing_title',
    missing_description: 'i_missing_description',
    missing_all: 'i_missing_all',
    title_too_short_or_long: 'i_title_len',
    title_extreme_length: 'i_title_extreme',
    title_name_mismatch: 'i_title_mismatch',
    description_too_short_or_long: 'i_desc_len',
    description_extreme_length: 'i_desc_extreme',
    duplicate_title: 'i_dup_title',
    duplicate_description: 'i_dup_description',
    good_title: 'i_good_title',
    good_description: 'i_good_description',
  };

  for (const row of rollupRows) {
    const type = row.resource_type as SeoResourceType;
    const countKey = TYPE_TO_COUNT_KEY[type];
    totalsByType[countKey] = Number(row.total ?? 0);
    severityCounts.critical += Number(row.n_critical ?? 0);
    severityCounts.needsWork += Number(row.n_needs_work ?? 0);
    severityCounts.good += Number(row.n_good ?? 0);
    severityCounts.total += Number(row.total ?? 0);
    statusCounts.live += Number(row.n_live ?? 0);
    statusCounts.inactive += Number(row.n_inactive ?? 0);
    statusCounts.total += Number(row.total ?? 0);
    for (const key of Object.keys(ROLLUP_COLUMN_BY_ISSUE) as IssueKey[]) {
      const count = Number(row[ROLLUP_COLUMN_BY_ISSUE[key]] ?? 0);
      issueTotals[key][countKey] = count;
      issueTotals[key].total += count;
    }
  }
  return { severityCounts, statusCounts, totalsByType, issueTotals };
}

/** First N members of a collection, in the merchant's own curation order,
 *  detail-complete rows first. The junction read is bounded FIRST (LIMIT in
 *  PK order) — sorting on a joined-table expression would otherwise force a
 *  join of every member before the sort, which on a 69k-member collection
 *  spills the 256KB sort buffer. */
export async function selectCollectionSample(
  storeId: number,
  collectionId: string,
  limit = 10,
): Promise<{ name: string; productType: string; vendor: string }[]> {
  const candidateWindow = Math.max(limit * 3, 30);
  // Accepts the collection GID; the junction stores numeric ids.
  const collectionNumericId = numericIdFromGid(collectionId);
  // `query`, not `execute` — see the LIMIT-binding note in selectRowsPage.
  const [rows]: any = await argosPool.query(
    `SELECT p.name, p.product_type, p.vendor, m.position,
            (d.detail_scanned_at IS NULL) AS no_detail
       FROM ( SELECT product_id, position FROM ${MEMBER_TABLE}
               WHERE store_id = ? AND collection_id = ?
               ORDER BY position LIMIT ? ) m
       JOIN ${TABLE_BY_TYPE.product} p
         ON p.store_id = ? AND p.shopify_id = m.product_id
       LEFT JOIN ${DETAIL_TABLE} d
         ON d.store_id = p.store_id AND d.resource_type = 'product'
        AND d.shopify_id = p.shopify_id`,
    [storeId, collectionNumericId, candidateWindow, storeId],
  );
  return (rows as any[])
    .sort((a, b) => Number(a.no_detail) - Number(b.no_detail) || a.position - b.position)
    .slice(0, limit)
    .map((row) => ({
      name: row.name ?? '',
      productType: row.product_type ?? '',
      vendor: row.vendor ?? '',
    }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** Monotonic per-store scan generation. Allocate at SNAPSHOT start, not at
 *  write time — see scan.ts allocateMirrorEpoch for the ordering argument. */
export async function nextScanEpoch(storeId: number): Promise<number> {
  const nowMs = Date.now();
  await argosPool.execute(
    `INSERT INTO ${STATE_TABLE} (store_id, shop_domain, scanned_at, expires_at, scan_epoch)
       VALUES (?, '', NOW(3), NOW(3), ?)
     ON DUPLICATE KEY UPDATE scan_epoch = GREATEST(scan_epoch + 1, ?)`,
    [storeId, nowMs, nowMs],
  );
  const [rows]: any = await argosPool.execute(
    `SELECT scan_epoch FROM ${STATE_TABLE} WHERE store_id = ?`,
    [storeId],
  );
  return Number(rows?.[0]?.scan_epoch ?? nowMs);
}

/**
 * Advance the scan's freshness window. Called ONLY when every attempted type
 * either succeeded or failed permanently (ACCESS_DENIED) — the same predicate
 * the blob cache used. On a transient failure the previous state is left
 * untouched so stale-while-revalidate keeps retrying instead of publishing a
 * truncated catalog as fresh.
 */
export async function commitScanState(
  storeId: number,
  shopDomain: string,
  scannedAt: Date,
  ttlSeconds = SCAN_TTL_SECONDS,
): Promise<void> {
  await argosPool.execute(
    `INSERT INTO ${STATE_TABLE} (store_id, shop_domain, scanned_at, expires_at, scan_epoch)
       VALUES (?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? SECOND), 0)
     ON DUPLICATE KEY UPDATE
       shop_domain = VALUES(shop_domain),
       scanned_at  = VALUES(scanned_at),
       expires_at  = VALUES(expires_at)`,
    [storeId, shopDomain, scannedAt, ttlSeconds],
  );
}

function lightTuple(type: SeoResourceType, storeId: number, row: UpsertRow, epoch: number) {
  const classification = classifyIntrinsic(
    row.metaTitle ?? '',
    row.metaDescription ?? '',
    row.name ?? '',
    type,
  );
  const values: any[] = [
    storeId,
    numericIdFromGid(row.id),
    fit(row.name, COLUMN_WIDTHS.name),
    fit(row.handle, COLUMN_WIDTHS.handle),
    fit(row.metaTitle, COLUMN_WIDTHS.metaTitle),
    row.metaDescription ?? '',
    row.liveStatus ?? 'unknown',
    toDateOrNull(row.updatedAt),
    classification.issueMask,
    classification.titleHash,
    classification.descHash,
  ];
  if (type === 'article') values.push(fit(row.blogHandle, COLUMN_WIDTHS.blogHandle));
  values.push(epoch);
  return values;
}

/**
 * Upsert the light columns for one resource type.
 *
 * Detail columns are NEVER named here — not set to NULL, not COALESCE'd,
 * simply absent from both the column list and the update clause — so a light
 * scan can never erase body/vendor/productType written by a detail scan.
 *
 * scan_epoch uses GREATEST so an interleaved older scan cannot regress a newer
 * stamp; the sweep deletes `scan_epoch < epoch`, so a regression would delete
 * live rows.
 */
export async function upsertLightRows(
  storeId: number,
  type: SeoResourceType,
  rows: readonly UpsertRow[],
  epoch: number,
): Promise<number> {
  if (rows.length === 0) return 0;
  const table = TABLE_BY_TYPE[type];
  const columns = ['store_id', 'shopify_id', ...LIGHT_COLUMNS, ...LIGHT_EXTRA[type], 'scan_epoch'];
  const updatableColumns = [...LIGHT_COLUMNS, ...LIGHT_EXTRA[type]];
  const updateClause = [
    ...updatableColumns.map((column) => `${column} = new.${column}`),
    // Duplicate flags are corpus-derived; a fresh value invalidates the old
    // verdict, and recomputeDuplicates re-establishes it at the end of scan.
    'is_dup_title = 0',
    'is_dup_desc = 0',
    // Table-qualified: with the `AS new` row alias, a bare `scan_epoch` is
    // ambiguous between the existing row and the incoming one.
    `scan_epoch = GREATEST(${table}.scan_epoch, new.scan_epoch)`,
  ].join(', ');

  const connection = await argosPool.getConnection();
  try {
    let written = 0;
    for (const batch of chunkArray(rows, LIGHT_BATCH)) {
      const tuple = `(${sqlPlaceholders(columns.length)})`;
      const values: any[] = [];
      for (const row of batch) values.push(...lightTuple(type, storeId, row, epoch));
      await connection.execute(
        `INSERT INTO ${table} (${columns.join(', ')})
           VALUES ${batch.map(() => tuple).join(', ')} AS new
         ON DUPLICATE KEY UPDATE ${updateClause}`,
        values,
      );
      written += batch.length;
    }
    log.info('test-api-calls', `${TAG} upsertLight store=${storeId} type=${type} rows=${written} epoch=${epoch}`);
    return written;
  } finally {
    connection.release();
  }
}

/**
 * Upsert the detail payload: body_html into shopify_resource_detail, and the
 * two small product-only columns onto the resource row itself.
 * Batched by BYTE BUDGET as well as row count — body_html is unbounded per row.
 */
export async function upsertDetailRows(
  storeId: number,
  type: SeoResourceType,
  rows: readonly UpsertRow[],
  scannedAt: Date = new Date(),
): Promise<number> {
  const rowsWithBody = rows.filter((row) => row.bodyHtml !== undefined);
  const connection = await argosPool.getConnection();
  try {
    let written = 0;
    let batch: UpsertRow[] = [];
    let batchBytes = 0;
    const flush = async () => {
      if (batch.length === 0) return;
      const values: any[] = [];
      for (const row of batch) {
        values.push(storeId, type, numericIdFromGid(row.id), row.bodyHtml ?? null, scannedAt);
      }
      await connection.execute(
        `INSERT INTO ${DETAIL_TABLE}
           (store_id, resource_type, shopify_id, body_html, detail_scanned_at)
           VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')} AS new
         ON DUPLICATE KEY UPDATE
           body_html = new.body_html,
           detail_scanned_at = new.detail_scanned_at`,
        values,
      );
      written += batch.length;
      batch = [];
      batchBytes = 0;
    };
    for (const row of rowsWithBody) {
      const bodySize = (row.bodyHtml ?? '').length;
      if (
        batch.length >= DETAIL_BATCH ||
        (batch.length > 0 && batchBytes + bodySize > DETAIL_BYTE_BUDGET)
      ) {
        await flush();
      }
      batch.push(row);
      batchBytes += bodySize;
    }
    await flush();

    // Product-only small detail columns live on the resource row.
    if (type === 'product') {
      const rowsWithMeta = rows.filter(
        (row) => row.vendor !== undefined || row.productType !== undefined,
      );
      for (const batchChunk of chunkArray(rowsWithMeta, LIGHT_BATCH)) {
        const values: any[] = [];
        for (const row of batchChunk) {
          values.push(
            storeId,
            numericIdFromGid(row.id),
            fit(row.vendor, COLUMN_WIDTHS.vendor),
            fit(row.productType, COLUMN_WIDTHS.productType),
          );
        }
        await connection.execute(
          `INSERT INTO ${TABLE_BY_TYPE.product} (store_id, shopify_id, vendor, product_type)
             VALUES ${batchChunk.map(() => '(?, ?, ?, ?)').join(', ')} AS new
           ON DUPLICATE KEY UPDATE vendor = new.vendor, product_type = new.product_type`,
          values,
        );
      }
    }
    if (written > 0) {
      log.info('test-api-calls', `${TAG} upsertDetail store=${storeId} type=${type} rows=${written}`);
    }
    return written;
  } finally {
    connection.release();
  }
}

/**
 * Delete rows this scan did not re-confirm, then their dependents. `<` (not
 * `<>`) is load-bearing: with concurrent scans on two instances, `<>` would
 * let each delete the other's freshly-written rows.
 */
export async function sweepEpoch(
  storeId: number,
  type: SeoResourceType,
  epoch: number,
): Promise<number> {
  const table = TABLE_BY_TYPE[type];
  const [result]: any = await argosPool.execute(
    `DELETE FROM ${table} WHERE store_id = ? AND scan_epoch < ?`,
    [storeId, epoch],
  );
  const sweptCount = result?.affectedRows ?? 0;

  // Cascade: a swept resource must not strand its body_html, and a swept
  // collection must not strand its membership — otherwise churn-heavy
  // catalogs grow those tables without bound (deleteRows cascades; the sweep
  // must too).
  const [detailResult]: any = await argosPool.execute(
    `DELETE d FROM ${DETAIL_TABLE} d
       LEFT JOIN ${table} t
         ON t.store_id = d.store_id AND t.shopify_id = d.shopify_id
      WHERE d.store_id = ? AND d.resource_type = ? AND t.shopify_id IS NULL`,
    [storeId, type],
  );
  let memberOrphans = 0;
  if (type === 'collection') {
    const [memberResult]: any = await argosPool.execute(
      `DELETE m FROM ${MEMBER_TABLE} m
         LEFT JOIN ${table} c
           ON c.store_id = m.store_id AND c.shopify_id = m.collection_id
        WHERE m.store_id = ? AND c.shopify_id IS NULL`,
      [storeId],
    );
    memberOrphans = memberResult?.affectedRows ?? 0;
  }

  if (sweptCount > 0 || memberOrphans > 0) {
    log.info('test-api-calls', '', `${TAG} sweep store=${storeId} type=${type} epoch=${epoch} swept=${sweptCount} ` +
        `detailOrphans=${detailResult?.affectedRows ?? 0} memberOrphans=${memberOrphans}`);
  }
  return sweptCount;
}

/** Meta-field writeback after publish / inline edit. Recomputes the intrinsic
 *  mask and hashes for each touched row; the caller follows with a SCOPED
 *  duplicate recompute over the returned old+new hashes. */
export async function applyMetaUpdates(
  storeId: number,
  updates: Map<string, { type: SeoResourceType; metaTitle: string; metaDescription: string }>,
): Promise<{ touchedHashes: number[] }> {
  const touchedHashes = new Set<number>();
  if (updates.size === 0) return { touchedHashes: [] };

  const itemsByType = groupItemsByType([...updates].map(([id, update]) => ({ ...update, id })));

  for (const [type, items] of itemsByType) {
    const table = TABLE_BY_TYPE[type];
    // Capture the OLD hashes before overwriting — a duplicate group shrinking
    // from 2 to 1 must un-duplicate the survivor, so both sides matter.
    const [previousRows]: any = await argosPool.execute(
      `SELECT title_hash, desc_hash FROM ${table}
        WHERE store_id = ? AND shopify_id IN (${sqlPlaceholders(items.length)})`,
      [storeId, ...items.map((item) => numericIdFromGid(item.id))],
    );
    for (const previous of previousRows as any[]) {
      if (previous.title_hash != null) touchedHashes.add(Number(previous.title_hash));
      if (previous.desc_hash != null) touchedHashes.add(Number(previous.desc_hash));
    }

    // Single-row UPDATEs, bounded-parallel. Update-only by contract — a row
    // missing from the tables is left for the next scan, never inserted here.
    for (const parallelBatch of chunkArray(items, META_UPDATE_CONCURRENCY)) {
      await Promise.all(
        parallelBatch.map((item) => {
          // No name in the payload, so the title_name_mismatch bit cannot
          // fire here — correct in practice: this path runs after OUR
          // publish/update, whose titles are built around the product name,
          // so clearing the divergence verdict with the new title is right.
          const classification = classifyIntrinsic(item.metaTitle, item.metaDescription);
          if (classification.titleHash !== null) touchedHashes.add(classification.titleHash);
          if (classification.descHash !== null) touchedHashes.add(classification.descHash);
          // A field blanked to '' gets hash NULL, which the scoped duplicate
          // recompute cannot reach (NULL never matches IN) — so the stale
          // duplicate flag is cleared HERE, in the same statement.
          return argosPool.execute(
            `UPDATE ${table}
                SET meta_title = ?, meta_description = ?, issue_mask = ?,
                    title_hash = ?, desc_hash = ?,
                    is_dup_title = IF(? IS NULL, 0, is_dup_title),
                    is_dup_desc  = IF(? IS NULL, 0, is_dup_desc)
              WHERE store_id = ? AND shopify_id = ?`,
            [
              fit(item.metaTitle, COLUMN_WIDTHS.metaTitle),
              item.metaDescription,
              classification.issueMask,
              classification.titleHash,
              classification.descHash,
              classification.titleHash,
              classification.descHash,
              storeId,
              numericIdFromGid(item.id),
            ],
          );
        }),
      );
    }
  }
  log.info('test-api-calls', `${TAG} applyMetaUpdates store=${storeId} rows=${updates.size}`);
  return { touchedHashes: [...touchedHashes] };
}

/** Stamp resources as published-through-this-app. Drives the `resolution`
 *  filter without touching the drafts table on the read path. */
export async function markAppPublished(
  storeId: number,
  items: readonly { id: string; type: SeoResourceType }[],
  publishedAt: Date = new Date(),
): Promise<void> {
  const itemsByType = groupItemsByType(items);
  await Promise.all(
    [...itemsByType].map(async ([type, typeItems]) => {
      if (typeItems.length === 0) return;
      await argosPool.execute(
        `UPDATE ${TABLE_BY_TYPE[type]} SET app_published_at = ?
          WHERE store_id = ? AND shopify_id IN (${sqlPlaceholders(typeItems.length)})`,
        [publishedAt, storeId, ...typeItems.map((item) => numericIdFromGid(item.id))],
      );
    }),
  );
  log.info('test-api-calls', `${TAG} markAppPublished store=${storeId} rows=${items.length}`);
}

/** Inverse of `markAppPublished` — a reverted resource no longer counts as
 *  published-through-this-app, so the dashboard's resolution filter drops
 *  it again. */
export async function clearAppPublished(
  storeId: number,
  items: readonly { id: string; type: SeoResourceType }[],
): Promise<void> {
  const itemsByType = groupItemsByType(items);
  await Promise.all(
    [...itemsByType].map(async ([type, typeItems]) => {
      if (typeItems.length === 0) return;
      await argosPool.execute(
        `UPDATE ${TABLE_BY_TYPE[type]} SET app_published_at = NULL
          WHERE store_id = ? AND shopify_id IN (${sqlPlaceholders(typeItems.length)})`,
        [storeId, ...typeItems.map((item) => numericIdFromGid(item.id))],
      );
    }),
  );
  log.info('test-api-calls', `${TAG} clearAppPublished store=${storeId} rows=${items.length}`);
}

/** Delete specific resources and their dependents (webhook resource-deleted). */
export async function deleteRows(
  storeId: number,
  items: readonly { id: string; type: SeoResourceType }[],
): Promise<number> {
  let deletedCount = 0;
  const itemsByType = groupItemsByType(items);
  await Promise.all(
    [...itemsByType].map(async ([type, typeItems]) => {
      if (typeItems.length === 0) return;
      const ids = typeItems.map((item) => numericIdFromGid(item.id));
      const placeholders = sqlPlaceholders(ids.length);
      const [result]: any = await argosPool.execute(
        `DELETE FROM ${TABLE_BY_TYPE[type]}
          WHERE store_id = ? AND shopify_id IN (${placeholders})`,
        [storeId, ...ids],
      );
      deletedCount += result?.affectedRows ?? 0;
      await argosPool.execute(
        `DELETE FROM ${DETAIL_TABLE}
          WHERE store_id = ? AND resource_type = ? AND shopify_id IN (${placeholders})`,
        [storeId, type, ...ids],
      );
      if (type === 'collection') {
        await argosPool.execute(
          `DELETE FROM ${MEMBER_TABLE}
            WHERE store_id = ? AND collection_id IN (${placeholders})`,
          [storeId, ...ids],
        );
      }
    }),
  );
  if (deletedCount > 0) {
    log.info('test-api-calls', `${TAG} deleteRows store=${storeId} requested=${items.length} deleted=${deletedCount}`);
  }
  return deletedCount;
}

/**
 * Cross-type duplicate detection — the one job that genuinely spans all four
 * tables, and it runs at WRITE time, never on a read.
 *
 * `scope.hashes` restricts the pass to the old+new hashes of rows a write just
 * touched (publish, inline edit, webhook); omit it for the full end-of-scan
 * pass. Either way the flag is recomputed in BOTH directions, so a group
 * shrinking from 2 to 1 un-duplicates the survivor.
 */
export async function recomputeDuplicates(
  storeId: number,
  scope?: { hashes?: readonly number[] },
): Promise<void> {
  const recomputeStartedAt = Date.now();
  const scopedHashes =
    scope?.hashes && scope.hashes.length > 0 ? Array.from(new Set(scope.hashes)) : null;
  const duplicateGroupCounts: number[] = [];

  for (const field of ['title', 'desc'] as const) {
    const hashColumn = field === 'title' ? 'title_hash' : 'desc_hash';
    const flagColumn = field === 'title' ? 'is_dup_title' : 'is_dup_desc';
    const goodBit = field === 'title' ? ISSUE_BIT.good_title : ISSUE_BIT.good_description;
    const lengthBit =
      field === 'title'
        ? ISSUE_BIT.title_too_short_or_long
        : ISSUE_BIT.description_too_short_or_long;

    const scopeSql = scopedHashes
      ? ` AND ${hashColumn} IN (${sqlPlaceholders(scopedHashes.length)})`
      : '';
    const unionSql = ALL_TYPES.map(
      (type) =>
        `SELECT ${hashColumn} AS h FROM ${TABLE_BY_TYPE[type]}
          WHERE store_id = ? AND ${hashColumn} IS NOT NULL${scopeSql}`,
    ).join(' UNION ALL ');
    const unionParams: any[] = ALL_TYPES.flatMap(() => [storeId, ...(scopedHashes ?? [])]);

    const [duplicateHashRows]: any = await argosPool.query(
      `SELECT h FROM ( ${unionSql} ) u GROUP BY h HAVING COUNT(*) > 1`,
      unionParams,
    );
    const duplicatedHashes = (duplicateHashRows as any[]).map((row) => Number(row.h));
    duplicateGroupCounts.push(duplicatedHashes.length);

    // Two plain statements rather than one CASE expression: the flag moves in
    // BOTH directions, and splitting keeps each parameter list short enough to
    // be obviously correct. A silent placeholder/param misalignment binds
    // wrong values instead of erroring, so simplicity is worth the round-trip.
    const duplicatedIn =
      duplicatedHashes.length > 0 ? sqlPlaceholders(duplicatedHashes.length) : '';

    for (const type of ALL_TYPES) {
      const table = TABLE_BY_TYPE[type];

      // (a) Rows that ARE duplicated: set the flag, clear the good bit —
      // classifyRows grants good_* only when the field is neither off-length
      // nor duplicated.
      if (duplicatedHashes.length > 0) {
        await argosPool.query(
          `UPDATE ${table}
              SET ${flagColumn} = 1, issue_mask = issue_mask & ~?
            WHERE store_id = ? AND ${hashColumn} IN (${duplicatedIn})${scopeSql}`,
          [goodBit, storeId, ...duplicatedHashes, ...(scopedHashes ?? [])],
        );
      }

      // (b) Everything else in scope: clear the flag and restore the good bit
      // when the field is present and in-range. `hashColumn IS NULL OR NOT IN`
      // keeps empty-valued rows in this branch without ever letting a NULL
      // reach the NOT NULL flag column (NULL IN (...) is NULL, which strict
      // mode would reject and roll the whole statement back).
      const notDuplicated =
        duplicatedHashes.length > 0
          ? ` AND (${hashColumn} IS NULL OR ${hashColumn} NOT IN (${duplicatedIn}))`
          : '';
      await argosPool.query(
        `UPDATE ${table}
            SET ${flagColumn} = 0,
                issue_mask = CASE
                  WHEN ${hashColumn} IS NOT NULL AND (issue_mask & ?) = 0
                    THEN issue_mask | ?
                  ELSE issue_mask END
          WHERE store_id = ?${notDuplicated}${scopeSql}`,
        [lengthBit, goodBit, storeId, ...duplicatedHashes, ...(scopedHashes ?? [])],
      );
    }
  }
  log.info('test-api-calls', '', `${TAG} recomputeDuplicates store=${storeId} scope=${scopedHashes ? scopedHashes.length : 'full'} ` +
      `dupTitleGroups=${duplicateGroupCounts[0]} dupDescGroups=${duplicateGroupCounts[1]} ` +
      `${Date.now() - recomputeStartedAt}ms`);
}

/** Replace one collection's membership. DELETE + INSERT in a transaction —
 *  never upsert-by-position, which strands stale tail rows when a collection
 *  shrinks. Accepts GIDs (like every other export); stores numeric ids. */
/** InnoDB kills exactly one victim of a deadlock and expects the caller to
 *  retry — e.g. two stores' membership refreshes interleaving next-key locks
 *  on the shared junction table. Retries the whole transaction body. */
async function withDeadlockRetry<T>(label: string, work: () => Promise<T>): Promise<T> {
  const MAX_ATTEMPTS = 3;
  // Deadlocks (InnoDB kills one victim and expects a retry) and transient
  // connection drops (the pool hands out a fresh connection on the next
  // call) are both safely retryable for the idempotent writes wrapped here.
  const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT']);
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (e: any) {
      if (!RETRYABLE.has(e?.code) || attempt >= MAX_ATTEMPTS) throw e;
      const backoffMs = 100 * attempt + Math.floor(Math.random() * 200);
      log.warn('test-api-calls', `${TAG} ${label} deadlocked (attempt ${attempt}) — retrying in ${backoffMs}ms`);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
}

/**
 * Full-store membership ingest — the epoch-sweep pattern the resource tables
 * use, applied to the junction. Batched multi-collection upserts keyed on
 * the (store, collection, position) PK, then ONE sweep of rows the new
 * snapshot didn't confirm. Compared to per-collection replace transactions
 * (4,499 × ~5 round trips on a large store — the shape that died mid-run
 * over a WAN link), this is ~rows/500 statements total, the junction keeps
 * serving reads throughout (no delete-first window), and a shrunk
 * collection's tail positions age out via the epoch sweep.
 *
 * `replaceCollectionMembers` below remains the right tool for SINGLE
 * collection updates (webhook-style); this is the right tool for "here is
 * the whole store's membership snapshot".
 */
export async function ingestCollectionMembers(
  storeId: number,
  membership: ReadonlyMap<string, readonly string[]>,
  epoch: number,
): Promise<{ collections: number; rows: number }> {
  const INGEST_BATCH = 500; // 5 params/row → 2.5k params/statement
  let rowCount = 0;
  const pending: any[][] = [];
  for (const [collectionGid, productGids] of membership) {
    const collectionNumericId = numericIdFromGid(collectionGid);
    const uniqueProductIds = Array.from(
      new Set(productGids.filter(Boolean).map((gid) => numericIdFromGid(gid))),
    );
    uniqueProductIds.forEach((productNumericId, position) => {
      pending.push([storeId, collectionNumericId, productNumericId, position, epoch]);
      rowCount++;
    });
  }
  const startedAt = Date.now();
  let written = 0;
  const batches: any[][][] = [];
  for (let i = 0; i < pending.length; i += INGEST_BATCH) {
    batches.push(pending.slice(i, i + INGEST_BATCH));
  }
  // Waves of 4 concurrent statements: distinct PK ranges per batch, and
  // withDeadlockRetry absorbs the occasional gap-lock collision. Sequential
  // execution paid one full round trip per batch; 4-wide cuts the ingest
  // wall-clock ~4x while staying well under the pool limit.
  const INGEST_CONCURRENCY = 4;
  for (let w = 0; w < batches.length; w += INGEST_CONCURRENCY) {
    const wave = batches.slice(w, w + INGEST_CONCURRENCY);
    await Promise.all(
      wave.map((batch) =>
        withDeadlockRetry(`ingestMembers store=${storeId}`, () =>
          argosPool.query(
            `INSERT INTO ${MEMBER_TABLE}
                 (store_id, collection_id, product_id, position, scan_epoch)
               VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')}
               ON DUPLICATE KEY UPDATE
                 position = VALUES(position), scan_epoch = VALUES(scan_epoch)`,
            batch.flat(),
          ),
        ),
      ),
    );
    written += wave.reduce((sum, b) => sum + b.length, 0);
    if (written % 25_000 < INGEST_BATCH * INGEST_CONCURRENCY) {
      log.info('test-api-calls', `${TAG} ingestMembers store=${storeId} ${written}/${rowCount} rows`);
    }
  }

  // Sweep everything the new snapshot didn't confirm — removed collections,
  // removed members, and shrunk collections' tail positions. k_epoch makes
  // this one indexed range delete.
  const [sweep]: any = await withDeadlockRetry(`ingestSweep store=${storeId}`, () =>
    argosPool.execute(`DELETE FROM ${MEMBER_TABLE} WHERE store_id = ? AND scan_epoch < ?`, [
      storeId,
      epoch,
    ]),
  );
  log.info('test-api-calls', '', `${TAG} ingestMembers store=${storeId} done collections=${membership.size} rows=${rowCount} ` +
      `swept=${sweep?.affectedRows ?? 0} ${Date.now() - startedAt}ms`);
  return { collections: membership.size, rows: rowCount };
}

export async function replaceCollectionMembers(
  storeId: number,
  collectionId: string,
  productIds: readonly string[],
  epoch: number,
): Promise<number> {
  return withDeadlockRetry(`replaceMembers store=${storeId}`, () =>
    replaceCollectionMembersOnce(storeId, collectionId, productIds, epoch),
  );
}

async function replaceCollectionMembersOnce(
  storeId: number,
  collectionId: string,
  productIds: readonly string[],
  epoch: number,
): Promise<number> {
  const collectionNumericId = numericIdFromGid(collectionId);
  const connection = await argosPool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `DELETE FROM ${MEMBER_TABLE} WHERE store_id = ? AND collection_id = ?`,
      [storeId, collectionNumericId],
    );
    const uniqueProductIds = Array.from(
      new Set(productIds.filter(Boolean).map((gid) => numericIdFromGid(gid))),
    );
    for (const [chunkIndex, batch] of chunkArray(uniqueProductIds, LIGHT_BATCH).entries()) {
      const values: any[] = [];
      batch.forEach((productNumericId, indexInBatch) =>
        values.push(
          storeId,
          collectionNumericId,
          productNumericId,
          chunkIndex * LIGHT_BATCH + indexInBatch,
          epoch,
        ),
      );
      await connection.execute(
        `INSERT INTO ${MEMBER_TABLE}
           (store_id, collection_id, product_id, position, scan_epoch)
           VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
        values,
      );
    }
    await connection.commit();
    log.info('test-api-calls', `${TAG} replaceMembers store=${storeId} collection=${collectionId} members=${uniqueProductIds.length}`);
    return uniqueProductIds.length;
  } catch (e) {
    await connection.rollback().catch(() => {});
    throw e;
  } finally {
    connection.release();
  }
}

/**
 * Re-derive app_published_at from the drafts table — the end-of-scan
 * self-heal for the incremental markAppPublished maintenance.
 *
 * SKIPS ENTIRELY while shopify_activity_log_draft has no rows for the store:
 * until the chunk-4/5 drafts dual-write + backfill land, that table is empty,
 * and rebuilding from it would NULL every stamp markAppPublished wrote — the
 * scan would erase the published/unresolved state on every 30-minute cycle.
 */
export async function rebuildAppPublished(storeId: number): Promise<void> {
  const [draftRows]: any = await argosPool.execute(
    `SELECT 1 FROM shopify_activity_log_draft WHERE store_id = ? LIMIT 1`,
    [storeId],
  );
  if ((draftRows as any[]).length === 0) {
    log.info('test-api-calls', `${TAG} rebuildAppPublished store=${storeId} skipped (drafts table empty)`);
    return;
  }
  await Promise.all(
    ALL_TYPES.map((type) =>
      argosPool.execute(
        `UPDATE ${TABLE_BY_TYPE[type]} t
           LEFT JOIN ( SELECT shopify_id, MAX(published_at) AS last_published_at
                         FROM shopify_activity_log_draft
                        WHERE store_id = ? AND published = 1 AND resource_type = ?
                        GROUP BY shopify_id ) d
             ON d.shopify_id = t.shopify_id
            SET t.app_published_at = d.last_published_at
          WHERE t.store_id = ?`,
        [storeId, type, storeId],
      ),
    ),
  );
  log.info('test-api-calls', `${TAG} rebuildAppPublished store=${storeId} done`);
}

/**
 * Recompute-and-replace the rollup. Never incremental: +1/-1 counters are a
 * drift generator, and this aggregate is index-only over k_page (which
 * carries is_dup_title/is_dup_desc for exactly this reason).
 *
 * Every aggregate is COALESCE'd: SUM() over an EMPTY type (a store with no
 * blog articles — the common case) returns NULL, and inserting NULL into the
 * NOT NULL counter columns is a hard error under STRICT_TRANS_TABLES that
 * would abort the whole mirror.
 *
 * The dup counters read the flag columns, and the good counters subtract
 * duplicated rows — `classifyRows` grants `good_*` only when the field is
 * neither off-length nor duplicated, so a mask-only count would inflate them.
 */
export async function refreshStoreRollup(
  storeId: number,
  types: readonly SeoResourceType[] = ALL_TYPES,
): Promise<void> {
  const refreshStartedAt = Date.now();
  await Promise.all(
    types.map((type) =>
      argosPool.execute(
        `INSERT INTO ${ROLLUP_TABLE}
           (store_id, resource_type, total, n_critical, n_needs_work, n_good,
            n_live, n_inactive, i_missing_title, i_missing_description,
            i_missing_all, i_title_len, i_title_extreme, i_title_mismatch,
            i_desc_len, i_desc_extreme, i_dup_title,
            i_dup_description, i_good_title, i_good_description)
         SELECT ?, ?, COUNT(*),
                COALESCE(SUM(severity = 'critical'), 0),
                COALESCE(SUM(severity = 'needsWork'), 0),
                COALESCE(SUM(severity = 'good'), 0),
                COALESCE(SUM(live_status = 'live'), 0),
                COALESCE(SUM(live_status <> 'live'), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0), 0),
                COALESCE(SUM(is_dup_title), 0),
                COALESCE(SUM(is_dup_desc), 0),
                COALESCE(SUM((issue_mask & ?) > 0 AND is_dup_title = 0), 0),
                COALESCE(SUM((issue_mask & ?) > 0 AND is_dup_desc = 0), 0)
           FROM ${TABLE_BY_TYPE[type]} WHERE store_id = ?
         ON DUPLICATE KEY UPDATE
           total = VALUES(total), n_critical = VALUES(n_critical),
           n_needs_work = VALUES(n_needs_work), n_good = VALUES(n_good),
           n_live = VALUES(n_live), n_inactive = VALUES(n_inactive),
           i_missing_title = VALUES(i_missing_title),
           i_missing_description = VALUES(i_missing_description),
           i_missing_all = VALUES(i_missing_all),
           i_title_len = VALUES(i_title_len),
           i_title_extreme = VALUES(i_title_extreme),
           i_title_mismatch = VALUES(i_title_mismatch),
           i_desc_len = VALUES(i_desc_len),
           i_desc_extreme = VALUES(i_desc_extreme),
           i_dup_title = VALUES(i_dup_title),
           i_dup_description = VALUES(i_dup_description),
           i_good_title = VALUES(i_good_title),
           i_good_description = VALUES(i_good_description)`,
        [
          storeId,
          type,
          ISSUE_BIT.missing_title,
          ISSUE_BIT.missing_description,
          ISSUE_BIT.missing_all,
          ISSUE_BIT.title_too_short_or_long,
          ISSUE_BIT.title_extreme_length,
          ISSUE_BIT.title_name_mismatch,
          ISSUE_BIT.description_too_short_or_long,
          ISSUE_BIT.description_extreme_length,
          ISSUE_BIT.good_title,
          ISSUE_BIT.good_description,
          storeId,
        ],
      ),
    ),
  );
  log.info('test-api-calls', `${TAG} rollup store=${storeId} types=${types.join(',')} ${Date.now() - refreshStartedAt}ms`);
}

/** Drop everything for a store (hard invalidation / uninstall cleanup). */
export async function clearStore(storeId: number): Promise<{ deleted: number }> {
  let deleted = 0;
  for (const type of ALL_TYPES) {
    const [result]: any = await argosPool.execute(
      `DELETE FROM ${TABLE_BY_TYPE[type]} WHERE store_id = ?`,
      [storeId],
    );
    deleted += result?.affectedRows ?? 0;
  }
  for (const table of [DETAIL_TABLE, MEMBER_TABLE, ROLLUP_TABLE, STATE_TABLE]) {
    await argosPool.execute(`DELETE FROM ${table} WHERE store_id = ?`, [storeId]);
  }
  log.info('test-api-calls', `${TAG} clearStore store=${storeId} resourceRows=${deleted}`);
  return { deleted };
}
