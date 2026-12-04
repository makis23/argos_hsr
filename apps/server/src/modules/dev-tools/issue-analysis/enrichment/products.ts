// apps/server/src/modules/dev-tools/issue-analysis/enrichment/products.ts
//
// Product-level evidence from the Merchant Center BigQuery export (feed-storage, one
// Products_<merchantId> table per account, one partition per day). For the issue's products it
// finds when each became disapproved for Shopping and which attributes changed just before.
// Read-only. Results are cached for a few minutes because every page load and model run needs them.

import { BigQuery } from '@google-cloud/bigquery';
import type {
  IssueAffectedProduct,
  IssueContextProducts,
  IssueProductChange,
  IssueProductIssue,
  IssueProductSnapshot,
  IssueProductsResponse,
} from '@argos/types';
import env from '../../../../config/env';

export const HISTORY_DAYS = 30;
const MAX_PRODUCTS = 1000;
const CACHE_MS = 10 * 60 * 1000;
const EXAMPLE_CODES = 3;
const EXAMPLES_PER_CODE = 4;
const MAX_LISTED_EXAMPLES = 12;

/** Attributes compared between daily snapshots. */
const TRACKED = ['price', 'salePrice', 'salePriceStart', 'salePriceEnd', 'availability', 'title', 'link', 'gtin', 'brand', 'productType'] as const;

let client: BigQuery | null = null;
function bq(): BigQuery {
  client ??= new BigQuery({ projectId: 'feed-storage', credentials: JSON.parse(env.GMC_CREDENTIALS) });
  return client;
}

function table(merchantId: string): string {
  if (!/^\d+$/.test(merchantId)) throw new Error(`Invalid merchant id "${merchantId}"`);
  return `\`feed-storage.google_merchant_center.Products_${merchantId}\``;
}

export function isMissingTable(error: unknown): boolean {
  return /not found: table/i.test(String((error as Error)?.message ?? error));
}

function money(value: unknown, currency: unknown): string | null {
  if (value === null || value === undefined) return null;
  const amount = typeof value === 'object' && value !== null && 'value' in value ? (value as { value: unknown }).value : value;
  return `${String(amount)}${currency ? ` ${currency}` : ''}`;
}

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && value !== null && 'value' in value) return String((value as { value: unknown }).value);
  return String(value);
}

const DISAPPROVED_FOR_SHOPPING = `ARRAY(SELECT i.code FROM UNNEST(issues) i WHERE i.servability = 'disapproved' AND i.destination = 'Shopping')`;

const ATTRIBUTE_COLUMNS = `
  price.value AS price_value, price.currency AS price_currency,
  sale_price.value AS sale_value, sale_price.currency AS sale_currency,
  CAST(sale_price_effective_start_date AS STRING) AS sale_start,
  CAST(sale_price_effective_end_date AS STRING) AS sale_end,
  availability, title, link, gtin, brand, product_type`;

function attributesOf(row: any): Record<string, string | null> {
  return {
    price: money(row.price_value, row.price_currency),
    salePrice: money(row.sale_value, row.sale_currency),
    salePriceStart: text(row.sale_start),
    salePriceEnd: text(row.sale_end),
    availability: text(row.availability),
    title: text(row.title),
    link: text(row.link),
    gtin: text(row.gtin),
    brand: text(row.brand),
    productType: text(row.product_type),
  };
}

async function latestSnapshot(merchantId: string): Promise<string> {
  const [rows] = await bq().query({
    query: `SELECT CAST(MAX(DATE(_PARTITIONTIME)) AS STRING) AS d FROM ${table(merchantId)}
             WHERE _PARTITIONTIME >= TIMESTAMP(DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY))`,
  });
  const date = rows[0]?.d;
  if (!date) throw new Error(`No Merchant Center snapshot in the last 7 days for ${merchantId}`);
  return date;
}

async function currentProducts(
  merchantId: string,
  date: string,
  offerIds: string[] | null,
): Promise<{ rows: any[]; total: number }> {
  const filter = offerIds
    ? 'LOWER(offer_id) IN UNNEST(@ids)'
    : `EXISTS(SELECT 1 FROM UNNEST(issues) i WHERE i.servability = 'disapproved' AND i.destination = 'Shopping')`;
  const [rows] = await bq().query({
    query: `
      SELECT product_id, offer_id, image_link, target_country, feed_label, channel, ${ATTRIBUTE_COLUMNS},
             ARRAY(SELECT AS STRUCT code, servability, attribute_name, destination, short_description,
                          detailed_description, documentation, applicable_countries FROM UNNEST(issues)) AS issues,
             ${DISAPPROVED_FOR_SHOPPING} AS disapproved_codes,
             COUNT(*) OVER () AS total
        FROM ${table(merchantId)}
       WHERE DATE(_PARTITIONTIME) = DATE(@date) AND ${filter}
       ORDER BY offer_id
       LIMIT ${MAX_PRODUCTS}`,
    params: offerIds ? { date, ids: offerIds } : { date },
  });
  return { rows, total: rows.length ? Number(rows[0].total) : 0 };
}

async function history(merchantId: string, date: string, productIds: string[]): Promise<IssueProductSnapshot[]> {
  if (productIds.length === 0) return [];
  const [rows] = await bq().query({
    query: `
      SELECT CAST(DATE(_PARTITIONTIME) AS STRING) AS d, product_id, ${ATTRIBUTE_COLUMNS},
             ${DISAPPROVED_FOR_SHOPPING} AS disapproved_codes
        FROM ${table(merchantId)}
       WHERE _PARTITIONTIME >= TIMESTAMP(DATE_SUB(DATE(@date), INTERVAL ${HISTORY_DAYS} DAY))
         AND _PARTITIONTIME <= TIMESTAMP(DATE(@date))
         AND product_id IN UNNEST(@ids)`,
    params: { date, ids: productIds },
  });
  return rows.map((r: any) => ({
    date: r.d,
    productId: r.product_id,
    attributes: attributesOf(r),
    disapprovedCodes: r.disapproved_codes ?? [],
  }));
}

function diff(before: Record<string, string | null>, after: Record<string, string | null>): IssueProductChange[] {
  return TRACKED.filter((key) => (before[key] ?? null) !== (after[key] ?? null)).map((key) => ({
    attribute: key,
    before: before[key] ?? null,
    after: after[key] ?? null,
  }));
}

/** Start of the current disapproval streak, and what changed between the day before it and its first day. */
function onsetOf(snapshots: IssueProductSnapshot[]): { since: string | null; changes: IssueProductChange[] } {
  const days = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  let start = days.length;
  while (start > 0 && days[start - 1]!.disapprovedCodes.length > 0) start--;
  if (start === days.length) return { since: null, changes: [] }; // not disapproved in the latest snapshot
  if (start === 0) return { since: null, changes: [] }; // disapproved for the whole history
  return { since: days[start]!.date, changes: diff(days[start - 1]!.attributes, days[start]!.attributes) };
}

/** Every tracked attribute that changed between any two consecutive snapshots. */
function changedInHistory(snapshots: IssueProductSnapshot[]): string[] {
  const days = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const changed = new Set<string>();
  for (let i = 1; i < days.length; i++) {
    for (const change of diff(days[i - 1]!.attributes, days[i]!.attributes)) changed.add(change.attribute);
  }
  return [...changed];
}

const cache = new Map<string, { at: number; value: IssueProductsResponse }>();

/**
 * Products behind an issue, from the latest snapshot: every product disapproved for Shopping
 * (offerIds null), or the given offer ids. Throws when the export table is missing.
 */
export async function loadProducts(merchantId: string, offerIds: string[] | null): Promise<IssueProductsResponse> {
  const ids = offerIds ? [...new Set(offerIds.map((id) => id.toLowerCase()))].sort() : null;
  const key = `${merchantId}|${ids ? ids.join(',') : '*'}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const date = await latestSnapshot(merchantId);
  const { rows, total } = await currentProducts(merchantId, date, ids);
  const snapshots = await history(merchantId, date, rows.map((r) => r.product_id));
  const byProduct = new Map<string, IssueProductSnapshot[]>();
  for (const s of snapshots) {
    if (!byProduct.has(s.productId)) byProduct.set(s.productId, []);
    byProduct.get(s.productId)!.push(s);
  }

  const products: IssueAffectedProduct[] = rows.map((r) => {
    const attributes = attributesOf(r);
    const productSnapshots = byProduct.get(r.product_id) ?? [];
    const onset = onsetOf(productSnapshots);
    return {
      productId: r.product_id,
      offerId: r.offer_id,
      title: attributes.title ?? null,
      link: attributes.link ?? null,
      imageLink: text(r.image_link),
      targetCountry: text(r.target_country),
      feedLabel: text(r.feed_label),
      channel: text(r.channel),
      availability: attributes.availability ?? null,
      price: attributes.price ?? null,
      salePrice: attributes.salePrice ?? null,
      salePriceStart: attributes.salePriceStart ?? null,
      salePriceEnd: attributes.salePriceEnd ?? null,
      brand: attributes.brand ?? null,
      gtin: attributes.gtin ?? null,
      productType: attributes.productType ?? null,
      issues: (r.issues ?? []).map((i: any): IssueProductIssue => ({
        code: i.code,
        servability: i.servability ?? null,
        attributeName: i.attribute_name ?? null,
        destination: i.destination ?? null,
        shortDescription: i.short_description ?? null,
        detailedDescription: i.detailed_description ?? null,
        documentation: i.documentation ?? null,
        applicableCountries: i.applicable_countries ?? [],
      })),
      disapprovedCodes: r.disapproved_codes ?? [],
      disapprovedSince: onset.since,
      changesBeforeDisapproval: onset.changes,
      attributesChangedInHistory: changedInHistory(productSnapshots),
    };
  });

  const value: IssueProductsResponse = {
    merchantId,
    snapshotDate: date,
    historyDays: HISTORY_DAYS,
    mode: ids ? 'listed' : 'disapproved',
    total: ids ? products.length : total,
    products,
    truncated: !ids && total > products.length,
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** The compact version a model gets. */
export function summarizeProducts(response: IssueProductsResponse): IssueContextProducts {
  const codes = new Map<string, { description: string | null; attributeName: string | null; products: Set<string>; countries: Set<string> }>();
  for (const p of response.products) {
    for (const issue of p.issues) {
      const counts = response.mode === 'listed' || (issue.servability === 'disapproved' && issue.destination === 'Shopping');
      if (!counts) continue;
      const entry = codes.get(issue.code) ?? { description: issue.shortDescription, attributeName: issue.attributeName, products: new Set(), countries: new Set() };
      entry.products.add(p.productId);
      for (const c of issue.applicableCountries) entry.countries.add(c);
      codes.set(issue.code, entry);
    }
  }
  const byIssueCode = [...codes.entries()]
    .map(([code, e]) => ({ code, description: e.description, attributeName: e.attributeName, products: e.products.size, countries: [...e.countries].sort() }))
    .sort((a, b) => b.products - a.products)
    .slice(0, 15);

  const onsetCounts = new Map<string, number>();
  const dayBeforeCounts = new Map<string, number>();
  const anytimeCounts = new Map<string, number>();
  let onsetBeforeHistory = 0;
  for (const p of response.products) {
    if (response.mode === 'listed' || p.disapprovedCodes.length > 0) {
      for (const attribute of p.attributesChangedInHistory) anytimeCounts.set(attribute, (anytimeCounts.get(attribute) ?? 0) + 1);
    }
    if (p.disapprovedCodes.length === 0) continue;
    if (p.disapprovedSince) onsetCounts.set(p.disapprovedSince, (onsetCounts.get(p.disapprovedSince) ?? 0) + 1);
    else onsetBeforeHistory++;
    for (const change of p.changesBeforeDisapproval) {
      dayBeforeCounts.set(change.attribute, (dayBeforeCounts.get(change.attribute) ?? 0) + 1);
    }
  }
  const ranked = (counts: Map<string, number>) =>
    [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([attribute, products]) => ({ attribute, products }));

  const pick = (p: IssueAffectedProduct) => ({
    offerId: p.offerId,
    title: p.title,
    link: p.link,
    targetCountry: p.targetCountry,
    availability: p.availability,
    price: p.price,
    salePrice: p.salePrice,
    salePriceStart: p.salePriceStart,
    salePriceEnd: p.salePriceEnd,
    disapprovedCodes: p.disapprovedCodes,
    disapprovedSince: p.disapprovedSince,
    changesBeforeDisapproval: p.changesBeforeDisapproval,
  });

  let examples: IssueContextProducts['examples'];
  if (response.mode === 'listed') {
    examples = response.products.slice(0, MAX_LISTED_EXAMPLES).map(pick);
  } else {
    // A few per top code, preferring products where something visibly changed before disapproval.
    const seen = new Set<string>();
    examples = [];
    for (const { code } of byIssueCode.slice(0, EXAMPLE_CODES)) {
      const candidates = response.products
        .filter((p) => p.disapprovedCodes.includes(code) && !seen.has(p.productId))
        .sort((a, b) => b.changesBeforeDisapproval.length - a.changesBeforeDisapproval.length)
        .slice(0, EXAMPLES_PER_CODE);
      for (const p of candidates) {
        seen.add(p.productId);
        examples.push(pick(p));
      }
    }
  }

  return {
    merchantId: response.merchantId,
    snapshotDate: response.snapshotDate,
    historyDays: response.historyDays,
    mode: response.mode,
    total: response.total,
    byIssueCode,
    onset: [...onsetCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, products]) => ({ date, products })),
    onsetBeforeHistory,
    changedOnDayBeforeDisapproval: ranked(dayBeforeCounts),
    changedAnytimeInHistory: ranked(anytimeCounts),
    landingPageChecks: null,
    landingPageSummary: null,
    examples,
  };
}

/** The products summarizeProducts picked as examples, for landing-page checks. */
export function exampleProducts(response: IssueProductsResponse, summary: IssueContextProducts): IssueAffectedProduct[] {
  const ids = new Set(summary.examples.map((e) => e.offerId));
  return response.products.filter((p) => ids.has(p.offerId));
}
