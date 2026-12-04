// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/scan-query.ts
//
// Read-only views over the catalog: the published-items list and the
// paginated / filtered table the dashboard renders from.
//
// Both read the per-resource tables via resource-store. The old path loaded
// the whole gzipped scan blob, classified all ~75k rows in JS (~4s) and
// memoized the enriched corpus per scan generation; aggregates now come from
// shopify_seo_rollup and a page is one indexed query.

import { ISSUE_LABELS, ISSUE_SEVERITY, normaliseIssueIdentifier } from '../seo-rules';
import { scanSeoData, warmAllScanInBackground } from './scan';
import * as rowStore from './resource-store';
import { getStoreById, getStoreByShop } from './core';
import { getShopMeta } from './scanners';
import { brandFromShopDomain, cleanBrandName } from './support';
import { resolveDomainSuffix } from './template';
import type { CountsByType, IssueKey, RowFilter, Severity, SeoResourceType, SeoRow, ShopifyApiResponse, StoreRollup } from '@argos/types';
import { log } from '../../../../../utils/log';

/** Items whose meta title is set — the "published activity log view" feed. */
export async function getPublishedSeoItems(params: {
  storeId?: number;
  shop?: string;
  forceRefresh?: boolean;
}): Promise<ShopifyApiResponse> {
  const scan = await scanSeoData(params);
  if (!scan.success || !scan.data) return scan;

  const data = scan.data;
  const isPublished = (r: SeoRow) => r.metaTitle && r.metaTitle.trim() !== '';
  return {
    success: true,
    data: {
      products: data.products.filter(isPublished),
      collections: data.collections.filter(isPublished),
      pages: data.pages.filter(isPublished),
      articles: (data.articles ?? []).filter(isPublished),
      shopDomain: data.shopDomain,
      scannedAt: data.scannedAt,
      ...(data.stale ? { stale: true } : {}),
    },
  };
}

/** The two suffixes generateSEO resolves when no brand suffix is typed,
 *  surfaced so the Generate-drafts modal can SHOW what a run will use.
 *  They differ on purpose: products get the store brand ("Name | MyBinding"),
 *  collections and pages get the customer-facing domain ("… | MyBinding.com").
 *  Non-fatal — the modal just omits the hint. */
async function resolveBrandHints(
  store: { shop?: string; access_token?: string } | null,
): Promise<{ defaultBrand: string; defaultDomainSuffix: string }> {
  if (!store?.shop || !store?.access_token) {
    return { defaultBrand: '', defaultDomainSuffix: '' };
  }
  try {
    const meta = await getShopMeta(store.shop, store.access_token);
    const defaultBrand = cleanBrandName(meta.name ?? brandFromShopDomain(store.shop));
    return {
      defaultBrand,
      defaultDomainSuffix: resolveDomainSuffix(undefined, meta.domain, defaultBrand),
    };
  } catch {
    return { defaultBrand: '', defaultDomainSuffix: '' };
  }
}

/** Rebuild the `index.issues` array the dashboard expects: one entry per
 *  IssueKey with its label, severity and per-type counts, straight from the
 *  rollup. */
function buildIssueSummaries(rollup: StoreRollup) {
  return (Object.keys(ISSUE_LABELS) as IssueKey[]).map((key) => {
    const counts = rollup.issueTotals[key] ?? {
      products: 0,
      collections: 0,
      pages: 0,
      articles: 0,
      total: 0,
    };
    return {
      key,
      label: ISSUE_LABELS[key],
      severity: ISSUE_SEVERITY[key],
      total: counts.total,
      byType: counts,
    };
  });
}

const COUNT_KEY_BY_TYPE: Record<SeoResourceType, keyof CountsByType> = {
  product: 'products',
  collection: 'collections',
  page: 'pages',
  article: 'articles',
};

/**
 * Server-side paginated + aggregated catalog view for the dashboard.
 *
 * `index` — store-wide aggregates from shopify_seo_rollup (a 4-row read), so
 *           the UI shows accurate counts without holding rows client-side.
 * `rows`  — ONE filtered, sorted page, each row carrying its issue keys,
 *           severity and duplicate flags.
 * `total` — rows matching the current filters INCLUDING search (drives paging).
 */
export async function scanSeoDataPaginated(params: {
  storeId?: number;
  shop?: string;
  resourceType?: SeoResourceType | 'all';
  page?: number;
  pageSize?: number;
  search?: string;
  severity?: Severity | 'all';
  issueType?: string; // IssueKey or human label; comma-separated list allowed
  status?: 'live' | 'inactive' | 'all'; // Online-Store visibility
  // Whether the row has been published through this app. 'unresolved' is
  // everything else. Served by the denormalized app_published_at column, so
  // this never touches the activity-log drafts.
  resolution?: 'unresolved' | 'published' | 'all';
}): Promise<ShopifyApiResponse> {
  const storeRow = params.storeId
    ? await getStoreById(params.storeId)
    : params.shop
      ? await getStoreByShop(params.shop)
      : null;
  const storeId = params.storeId ?? storeRow?.id;
  if (!storeId) {
    return { success: false, error: { message: 'Store not found', status: 404 } };
  }

  // Everything below needs only `storeId`, which is now resolved — so build
  // the filter (pure, no I/O) first and issue every read at once. These used
  // to be four sequential awaits; against a remote database that is four times
  // the link latency to cover ~50ms of actual query work.
  const issueKeys: IssueKey[] = [];
  if (params.issueType) {
    for (const raw of params.issueType.split(',')) {
      const key = normaliseIssueIdentifier(raw.trim());
      if (key) issueKeys.push(key);
    }
  }

  const filter: RowFilter = {
    storeId,
    resourceType: params.resourceType,
    severity: params.severity,
    issueKeys: issueKeys.length > 0 ? issueKeys : undefined,
    status: params.status,
    resolution: params.resolution,
    search: params.search,
  };

  const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 25));
  const requestedPage = Math.max(1, params.page ?? 1);
  const needle = (params.search ?? '').trim();

  // Tab badges exclude the search needle by contract — they stay stable while
  // the merchant types within a tab. `total` INCLUDES it. Conflating the two
  // returns a total far too large and the infinite scroll walks empty pages.
  const batched = await Promise.all([
    rowStore.readScanState(storeId),
    resolveBrandHints(storeRow),
    rowStore.readStoreRollup(storeId),
    rowStore.countRowsByType(filter),
    needle ? rowStore.countRows(filter) : Promise.resolve(null),
  ]);
  const brandHints = batched[1];
  // Reassigned below when the store turns out to have no scan state yet.
  let scanState = batched[0];
  let rollup = batched[2];
  let filteredTotalsByType = batched[3];
  let searchedTotal = batched[4];

  // No scan state at all — this store has never been scanned into the tables.
  // Scan in the foreground exactly as the old cache-miss path did; serving the
  // empty tables would show a real catalog as "0 issues". The rollup and counts
  // from the batch above were read from those same empty tables, so they are
  // re-read here rather than reported as zeros.
  if (!scanState) {
    log.info('seo-scan', `no scan state for store ${storeId} — running foreground scan`);
    const scan = await scanSeoData({ storeId: params.storeId, shop: params.shop });
    if (!scan.success) return scan;
    const rescanned = await Promise.all([
      rowStore.readScanState(storeId),
      rowStore.readStoreRollup(storeId),
      rowStore.countRowsByType(filter),
      needle ? rowStore.countRows(filter) : Promise.resolve(null),
    ]);
    scanState = rescanned[0];
    rollup = rescanned[1];
    filteredTotalsByType = rescanned[2];
    searchedTotal = rescanned[3];
  }

  // Stale-while-revalidate: serve the expired generation instantly and kick a
  // background refresh. This lived in scanSeoData before; the paginated path
  // no longer routes through it, so it owns SWR now — without this, catalog
  // data would freeze at the TTL (catalog webhooks are unsubscribed, so SWR
  // is the only automatic freshness mechanism).
  const isStale = Boolean(scanState?.isStale);
  if (isStale && storeRow?.shop && storeRow?.access_token) {
    warmAllScanInBackground(storeId, storeRow.shop, storeRow.access_token);
  }

  const shopDomain = scanState?.shopDomain ?? '';

  // A missing rollup (first scan, or a store whose rollup predates a schema
  // change) is recomputed inline rather than served as zeros.
  if (!rollup) {
    await rowStore.refreshStoreRollup(storeId);
    rollup = await rowStore.readStoreRollup(storeId);
  }

  const activeTypes: SeoResourceType[] =
    params.resourceType && params.resourceType !== 'all'
      ? [params.resourceType]
      : ['product', 'collection', 'page', 'article'];
  const total =
    searchedTotal ??
    activeTypes.reduce((sum, type) => sum + filteredTotalsByType[COUNT_KEY_BY_TYPE[type]], 0);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await rowStore.selectRowsPage(filter, page, pageSize, shopDomain);

  const emptyRollup: StoreRollup = {
    severityCounts: { critical: 0, needsWork: 0, good: 0, total: 0 },
    statusCounts: { live: 0, inactive: 0, total: 0 },
    totalsByType: { products: 0, collections: 0, pages: 0, articles: 0 },
    issueTotals: {} as StoreRollup['issueTotals'],
  };
  const effectiveRollup = rollup ?? emptyRollup;

  return {
    success: true,
    data: {
      index: {
        severityCounts: effectiveRollup.severityCounts,
        statusCounts: effectiveRollup.statusCounts,
        issues: buildIssueSummaries(effectiveRollup),
        totalsByType: effectiveRollup.totalsByType,
        filteredTotalsByType,
        scannedAt: scanState?.scannedAt ?? '',
        shopDomain,
        defaultBrand: brandHints.defaultBrand,
        defaultDomainSuffix: brandHints.defaultDomainSuffix,
      },
      rows,
      total,
      page,
      pageSize,
      totalPages,
      ...(isStale ? { stale: true } : {}),
    },
  };
}
