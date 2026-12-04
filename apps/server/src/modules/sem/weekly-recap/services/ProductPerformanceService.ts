// apps/server/src/modules/sem/weekly-recap/services/ProductPerformanceService.ts
import {
  DEFAULT_PRIMARY_BREAKDOWN,
  DEFAULT_SECONDARY_BREAKDOWN,
  MicrosoftProductDimensionRow,
  ProductBreakdown,
  ProductBreakdownTable,
  ProductPerfRow,
  ProductPerformanceBlock,
  SecondaryProductBreakdown,
} from '@argos/types';
import { googleAdsShoppingService } from '../../shopping-breakdown/services/categorySelector';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { BREAKDOWN_MAP, MICROSOFT_COVERAGE_FLOOR, PATH_SEPARATOR } from './productBreakdowns';
import { previousWeeks, weekEnd } from './weeks';
import { log } from '../../../../utils/log';

/** Trailing window length for the product tables, in whole weeks. */
const PRODUCT_WEEKS = 4;
const NO_TYPE = '--';

interface Totals {
  impressions: number;
  clicks: number;
  cost: number;
  conversionValue: number;
  conversions: number;
}

/** One bucket: the label to show, and the running totals. */
interface Bucket {
  display: string;
  totals: Totals;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function emptyTotals(): Totals {
  return { impressions: 0, clicks: 0, cost: 0, conversionValue: 0, conversions: 0 };
}

/**
 * The label and grouping key for one row, from the breakdown's levels in order.
 *
 * A single level yields that value; several join into a path with ' > '. Empty deeper
 * levels are dropped rather than padded, so a product with an L1 but no L2 groups under
 * its L1 alone instead of a ragged 'clothing > ' label. All levels empty yields '--',
 * matching how the source report shows products with nothing set on the feed.
 *
 * The key is case- and whitespace-normalized because Google's Ads API lowercases these
 * values ('jackets & shells', 'outdoor research') while Microsoft returns the feed's own
 * casing ('Jackets & Shells', 'Outdoor Research'); keying on the raw string would split
 * every shared value into two rows. Verified against Outdoor Research: exact matching
 * paired 1 of 28 distinct product types, normalized matching paired 12 of 13, and on Brand
 * it pairs 'outdoor research' with 'Outdoor Research' while correctly leaving
 * Microsoft-only 'Nikwax' on its own.
 *
 * Note this cannot reconcile two feeds that use *different* taxonomies — Google's product
 * type L1 reads 'outdoor clothing' where Microsoft's reads 'Clothing'. Those stay separate
 * rows, which is the project owner's decision: show what each platform reports.
 */
function bucketFor(levels: (string | undefined)[]): { key: string; display: string } {
  const parts = levels
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => v !== '');

  if (parts.length === 0) return { key: NO_TYPE, display: NO_TYPE };

  const display = parts.join(PATH_SEPARATOR);
  return { key: display.toLowerCase().replace(/\s+/g, ' '), display };
}

function addTo(buckets: Map<string, Bucket>, key: string, display: string, metrics: Totals): void {
  const existing = buckets.get(key);
  const bucket = existing ?? { display, totals: emptyTotals() };
  if (!existing) buckets.set(key, bucket);

  bucket.totals.impressions += metrics.impressions;
  bucket.totals.clicks += metrics.clicks;
  bucket.totals.cost += metrics.cost;
  bucket.totals.conversions += metrics.conversions;
  bucket.totals.conversionValue += metrics.conversionValue;
}

/** Fold Google shopping rows in, grouping on the breakdown's segment fields in order. */
function addGoogleRows(buckets: Map<string, Bucket>, rows: any[], segments: string[]): void {
  for (const row of rows) {
    // Google is folded in first and owns the display label, so an existing row's spelling
    // never changes when Microsoft data arrives.
    const { key, display } = bucketFor(segments.map((s) => row?.segments?.[s]));

    addTo(buckets, key, display, {
      impressions: Number(row?.metrics?.impressions ?? 0),
      clicks: Number(row?.metrics?.clicks ?? 0),
      cost: Number(row?.metrics?.cost_micros ?? 0) / 1_000_000,
      // Prefer the lag-adjusted top-level values; fall back when lag data was unavailable.
      conversions: Number(row?.conversions ?? row?.metrics?.conversions ?? 0),
      conversionValue: Number(row?.conversion_value ?? row?.metrics?.conversions_value ?? 0),
    });
  }
}

/** Fold Microsoft rows into the same buckets, reading the Bing columns in order. */
function addMicrosoftRows(
  buckets: Map<string, Bucket>,
  rows: MicrosoftProductDimensionRow[],
  bingColumns: string[]
): void {
  for (const row of rows) {
    const { key, display } = bucketFor(bingColumns.map((c) => row.values[c]));

    addTo(buckets, key, display, {
      impressions: row.impressions,
      clicks: row.clicks,
      cost: row.cost,
      conversions: row.conversions,
      conversionValue: row.conversionValue,
    });
  }
}

function toRows(buckets: Map<string, Bucket>): ProductPerfRow[] {
  return Array.from(buckets.values())
    .map(({ display, totals: t }) => ({
      productType: display,
      impressions: t.impressions,
      clicks: t.clicks,
      cost: t.cost,
      conversionValue: t.conversionValue,
      conversions: t.conversions,
      convRate: ratio(t.conversions, t.clicks),
      valuePerConv: ratio(t.conversionValue, t.conversions),
      cos: ratio(t.cost, t.conversionValue),
    }))
    // Match the source report's ordering: biggest spenders first.
    .sort((a, b) => b.cost - a.cost);
}

/**
 * Sum a table's rows into one total row.
 *
 * The three ratios are recomputed from the summed additives rather than averaged across
 * rows — an average of ratios is not the ratio of the totals, and on a spend-weighted
 * table the difference is large. Returns null for an empty table so the UI can omit the
 * row instead of printing a row of zeros.
 */
function toTotal(rows: ProductPerfRow[]): ProductPerfRow | null {
  if (rows.length === 0) return null;

  const t = rows.reduce<Totals>(
    (acc, r) => ({
      impressions: acc.impressions + r.impressions,
      clicks: acc.clicks + r.clicks,
      cost: acc.cost + r.cost,
      conversionValue: acc.conversionValue + r.conversionValue,
      conversions: acc.conversions + r.conversions,
    }),
    emptyTotals()
  );

  return {
    productType: 'Total',
    ...t,
    convRate: ratio(t.conversions, t.clicks),
    valuePerConv: ratio(t.conversionValue, t.conversions),
    cos: ratio(t.cost, t.conversionValue),
  };
}

/**
 * What share of Microsoft's product spend carries a value for this breakdown?
 *
 * A field the Bing API accepts but the account's feed leaves blank returns rows with an
 * empty value, and merging them puts the platform's entire spend into one '--' row —
 * usually the largest row in the table, and read as a real category. Measured on Outdoor
 * Research: 100% on Brand and ProductType1, 95% on ProductType2, but 0% on Custom Labels
 * 0, 2, 3 and 4.
 *
 * A path counts as covered when its first level has a value: a product with an L1 and no
 * L2 is still legitimately grouped, just at one level up.
 */
function microsoftCoverage(rows: MicrosoftProductDimensionRow[], bingColumns: string[]): number | null {
  const leadColumn = bingColumns[0];
  if (rows.length === 0 || leadColumn === undefined) return null;
  let withValue = 0;
  let total = 0;
  for (const row of rows) {
    total += row.cost;
    if ((row.values[leadColumn] ?? '').trim() !== '') withValue += row.cost;
  }
  return total === 0 ? null : withValue / total;
}

/**
 * What the Microsoft fetch established about this period, before any single table's
 * dimension is considered.
 */
type MicrosoftAvailability = 'available' | 'not-running' | 'unavailable';

/** Build one table for one breakdown, merging Microsoft only where it has data to add. */
function buildTable(
  dimension: ProductBreakdown,
  googleRows: any[],
  microsoft: { rows: MicrosoftProductDimensionRow[]; availability: MicrosoftAvailability }
): ProductBreakdownTable {
  const { googleSegments, bingColumns } = BREAKDOWN_MAP[dimension];
  const buckets = new Map<string, Bucket>();

  addGoogleRows(buckets, googleRows, googleSegments);

  // Nothing to merge and nothing to explain: this client has no Microsoft product spend in
  // the period, so its tables are complete as they stand.
  if (microsoft.availability !== 'available') {
    const rows = toRows(buckets);
    return {
      dimension,
      rows,
      total: toTotal(rows),
      microsoft: microsoft.availability === 'unavailable' ? 'unavailable' : 'not-running',
      microsoftCoverage: null,
    };
  }

  const coverage = microsoftCoverage(microsoft.rows, bingColumns);
  const include = coverage !== null && coverage >= MICROSOFT_COVERAGE_FLOOR;

  if (include) {
    addMicrosoftRows(buckets, microsoft.rows, bingColumns);
  } else {
    log.warn('WeeklyRecap', `Microsoft excluded from the "${dimension}" table: coverage ` +
      `${coverage === null ? 'unknown' : (coverage * 100).toFixed(1) + '%'} is below the ` +
      `${(MICROSOFT_COVERAGE_FLOOR * 100).toFixed(0)}% floor`);
  }

  const rows = toRows(buckets);
  return {
    dimension,
    rows,
    total: toTotal(rows),
    microsoft: include ? 'merged' : 'no-values',
    microsoftCoverage: coverage,
  };
}

export async function buildProductPerformance(
  websiteId: string,
  clientId: string | undefined,
  weekStart: string,
  primaryBreakdown: ProductBreakdown = DEFAULT_PRIMARY_BREAKDOWN,
  secondaryBreakdown: SecondaryProductBreakdown = DEFAULT_SECONDARY_BREAKDOWN
): Promise<ProductPerformanceBlock> {
  const window = previousWeeks(weekStart, PRODUCT_WEEKS);
  const periodStart = window[0]!;
  const periodEnd = weekEnd(weekStart);

  const range = {
    from: new Date(`${periodStart}T00:00:00Z`),
    to: new Date(`${periodEnd}T00:00:00Z`),
  };

  const secondary = secondaryBreakdown === 'none' ? null : secondaryBreakdown;

  // One Google call per table, because the GAQL SELECT list is driven by the category
  // selection. One Microsoft report for BOTH columns, because a single
  // ProductDimensionPerformanceReport can carry them together — and a Bing report takes
  // 30-60 seconds, so asking twice would be the slowest thing on the page.
  const bingColumns = [
    ...BREAKDOWN_MAP[primaryBreakdown].bingColumns,
    ...(secondary ? BREAKDOWN_MAP[secondary].bingColumns : []),
  ].filter((col, i, all) => all.indexOf(col) === i);

  const [primaryGoogle, secondaryGoogle, microsoft] = await Promise.all([
    googleAdsShoppingService.getShoppingBreakdownData(
      websiteId, range, 'none', clientId, BREAKDOWN_MAP[primaryBreakdown].googleCategory
    ),
    secondary
      ? googleAdsShoppingService.getShoppingBreakdownData(
          websiteId, range, 'none', clientId, BREAKDOWN_MAP[secondary].googleCategory
        )
      : Promise.resolve([]),
    SharedMicrosoftAdsService.getInstance().fetchProductDimensionPerformance(
      websiteId, clientId, periodStart, periodEnd, bingColumns
    ),
  ]);

  // Three outcomes, and the difference between the last two is what the report is allowed
  // to claim:
  //
  //   unavailable  at least one account's report failed. A partial fetch is worse than
  //                none — the values that came back would look complete while the rest
  //                silently understate — so the whole platform is dropped and the report
  //                says the figures are incomplete.
  //   not-running  no Microsoft accounts are mapped to this website, or the mapped
  //                accounts spent nothing on products in the period. Nothing is missing,
  //                so the report says nothing. Note the shared service returns before
  //                submitting any Bing report when no accounts exist, so a Google-only
  //                client never pays for the 30-60 second report either.
  //   available    real rows with spend; each table then applies the coverage floor.
  const microsoftSpend = microsoft.rows.reduce((sum, r) => sum + r.cost, 0);
  const availability: MicrosoftAvailability =
    microsoft.accountsFailed > 0 ? 'unavailable'
    : microsoftSpend > 0 ? 'available'
    : 'not-running';

  if (availability === 'unavailable') {
    log.warn('WeeklyRecap', `Microsoft product data unavailable: ${microsoft.accountsFailed} of ` +
      `${microsoft.accountsQueried} account(s) failed`);
  } else if (availability === 'not-running') {
    log.info('WeeklyRecap', `No Microsoft product spend for website ${websiteId} in ` +
      `${periodStart}..${periodEnd} (${microsoft.accountsQueried} account(s) checked) — ` +
      'product tables are Google-only by nature, not by omission');
  }

  const msArg = { rows: microsoft.rows, availability };

  return {
    periodStart,
    periodEnd,
    primary: buildTable(primaryBreakdown, Array.isArray(primaryGoogle) ? primaryGoogle : [], msArg),
    secondary: secondary
      ? buildTable(secondary, Array.isArray(secondaryGoogle) ? secondaryGoogle : [], msArg)
      : null,
  };
}
