// apps/server/src/modules/checks/checks/gmc-product-disapprovals/services/merchant-center.ts
//
// Detection and revenue enrichment for gmc_product_disapprovals. Ported unchanged in
// behaviour from alerts/merchant-center-product-disapprovals so the two can run side by side
// and be compared; the legacy alert keeps its own copy until it is retired.

import { BigQuery } from '@google-cloud/bigquery';
import { GoogleAdsApi } from 'google-ads-api';
import type {
  GmcCountryStat,
  GmcDisapprovalSeverity,
  GmcTopIssue,
  MerchantApiAggregateProductStatus,
  ShoppingEntry,
} from '@argos/types';
import env from '../../../../../config/env';
import { listAggregateProductStatuses, listProducts, toCount } from '../../../../../services/merchant-api';

// v2.1's "Shopping" destination split into two v1 reporting contexts.
const CHANNEL_BY_CONTEXT: Record<string, 'online' | 'local'> = {
  SHOPPING_ADS: 'online',
  LOCAL_INVENTORY_ADS: 'local',
};

const LOCAL_INVENTORY_ONLY_CODES = new Set([
  'local_stores_missing_price',
  'local_stores_lack_inventory',
  'local_stores_lack_supported_inventory',
]);

const SEVERITY_RANK: Record<string, number> = { NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const TIERS: GmcDisapprovalSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const HIGH_PRIORITY_POLICY_CODES = new Set([
  'adult_content',
  'dangerous_products',
  'dangerous_products_knives',
  'dangerous_products_explosives',
  'dangerous_products_guns',
  'forbidden_pharmaceutical_products',
  'misleading_health_claims',
  'offensive_content',
  'trademark',
  'unauthorized_pharmaceuticals',
  'counterfeit',
]);

export const REVENUE_THRESHOLDS = { CRITICAL: 25000, HIGH: 10000, MEDIUM: 4000 };

/** Above this many products the Content API pagination is too slow to run daily. */
const MAX_PAGINATED_CATALOG = 10000;


function countrySeverity(rate: number): GmcDisapprovalSeverity | 'NONE' {
  if (rate >= 20) return 'CRITICAL';
  if (rate > 5) return 'HIGH';
  if (rate >= 1) return 'MEDIUM';
  return 'NONE';
}

export async function getShoppingEntries(merchantId: string): Promise<ShoppingEntry[]> {
  const statuses = await listAggregateProductStatuses(merchantId);
  return statuses.flatMap((status): ShoppingEntry[] => {
    const channel = CHANNEL_BY_CONTEXT[status.reportingContext];
    return channel ? [{ channel, status }] : [];
  });
}

/** Per country and channel, including entries with no disapprovals (used for history). */
export function computeAllCountryStats(entries: ShoppingEntry[]): GmcCountryStat[] {
  return entries.map(({ channel, status }) => {
    const stats = status.stats ?? {};
    const total =
      toCount(stats.activeCount) +
      toCount(stats.disapprovedCount) +
      toCount(stats.expiringCount) +
      toCount(stats.pendingCount);
    const disapproved = toCount(stats.disapprovedCount);
    const rate = total > 0 ? (disapproved / total) * 100 : 0;
    return {
      country: status.country || 'Unknown',
      channel,
      total,
      disapproved,
      rate,
      severity: countrySeverity(rate),
      itemLevelIssues: status.itemLevelIssues ?? [],
    };
  });
}

export function hasHighPriorityViolation(countryStats: GmcCountryStat[]): boolean {
  return countryStats.some((c) =>
    c.itemLevelIssues.some(
      (issue) => issue.severity === 'DISAPPROVED' && HIGH_PRIORITY_POLICY_CODES.has(issue.code ?? ''),
    ),
  );
}

/** null = not alert-worthy (no online disapprovals and local below its threshold). */
export function computeOverallSeverity(countryStats: GmcCountryStat[]): GmcDisapprovalSeverity | null {
  if (hasHighPriorityViolation(countryStats)) return 'CRITICAL';

  const online = countryStats.filter((c) => c.channel === 'online');
  const local = countryStats.filter((c) => c.channel === 'local');

  const worstOnline = online.reduce<GmcDisapprovalSeverity | 'NONE'>(
    (worst, c) => ((SEVERITY_RANK[c.severity] ?? 0) > (SEVERITY_RANK[worst] ?? 0) ? c.severity : worst),
    'NONE',
  );

  let overall: GmcDisapprovalSeverity = worstOnline === 'NONE' ? 'LOW' : worstOnline;

  // Two or more online entries at MEDIUM+ escalate one tier.
  const onlineMediumPlus = online.filter((c) => (SEVERITY_RANK[c.severity] ?? 0) >= SEVERITY_RANK.MEDIUM!);
  if (onlineMediumPlus.length >= 2 && overall !== 'CRITICAL') {
    overall = TIERS[Math.min(TIERS.indexOf(overall) + 1, 3)]!;
  }

  // Local contributes at most one tier, and never reaches CRITICAL on its own.
  const worstLocalRate = local.length > 0 ? Math.max(...local.map((c) => c.rate)) : 0;
  if (worstLocalRate >= 20 && overall !== 'CRITICAL') {
    const current = TIERS.indexOf(overall);
    const escalated = Math.min(current + 1, 2);
    if (escalated > current) overall = TIERS[escalated]!;
  }

  if (online.length === 0 || (worstOnline === 'NONE' && worstLocalRate < 20)) return null;
  return overall;
}

export function applyRevenueSeverityOverride(
  current: GmcDisapprovalSeverity,
  revenue: number | null,
): GmcDisapprovalSeverity {
  if (revenue === null) return current;
  if (revenue >= REVENUE_THRESHOLDS.CRITICAL) return 'CRITICAL';
  if (revenue >= REVENUE_THRESHOLDS.HIGH && current !== 'CRITICAL') return 'HIGH';
  if (revenue >= REVENUE_THRESHOLDS.MEDIUM && current !== 'CRITICAL' && current !== 'HIGH') return 'MEDIUM';
  return current;
}

/** Disapproving issues, excluding local-inventory-only codes on the local channel. */
function disapprovingIssues(countryStats: GmcCountryStat[]) {
  return countryStats.flatMap((c) =>
    c.itemLevelIssues
      .filter((issue) => {
        if (issue.severity !== 'DISAPPROVED') return false;
        if (c.channel === 'local' && LOCAL_INVENTORY_ONLY_CODES.has(issue.code ?? '')) return false;
        return true;
      })
      .map((issue) => ({ issue, country: c.country, channel: c.channel, numItems: toCount(issue.productCount) })),
  );
}

export function extractTopIssues(countryStats: GmcCountryStat[]): { topIssues: GmcTopIssue[]; remainingCount: number } {
  const merged = new Map<string, GmcTopIssue>();
  for (const { issue, country, channel, numItems } of disapprovingIssues(countryStats)) {
    const key = `${issue.code}_${issue.attribute || ''}_${channel}_${country}`;
    const existing = merged.get(key);
    if (existing) {
      existing.numItems += numItems;
    } else {
      merged.set(key, {
        code: issue.code ?? null,
        description: issue.description || issue.code || 'Unknown issue',
        country,
        channel,
        numItems,
      });
    }
  }
  const sorted = [...merged.values()].sort((a, b) => b.numItems - a.numItems);
  const topIssues = sorted.slice(0, 5);
  return { topIssues, remainingCount: sorted.length - topIssues.length };
}

export function listDisapprovedIssueCodes(countryStats: GmcCountryStat[]) {
  const totals = new Map<string, { code: string; country: string; channel: 'online' | 'local'; productCount: number }>();
  for (const { issue, country, channel, numItems } of disapprovingIssues(countryStats)) {
    const code = issue.code ?? 'unknown';
    const key = `${code}|${country}|${channel}`;
    const row = totals.get(key) ?? { code, country, channel, productCount: 0 };
    row.productCount += numItems;
    totals.set(key, row);
  }
  return [...totals.values()].sort((a, b) => b.productCount - a.productCount);
}

// ── Revenue enrichment ───────────────────────────────────────────────────────

let bqClient: BigQuery | null = null;
let adsClient: GoogleAdsApi | null = null;

function getBq(): BigQuery {
  if (!bqClient) bqClient = new BigQuery({ projectId: 'feed-storage', credentials: JSON.parse(env.GMC_CREDENTIALS) });
  return bqClient;
}

function getAds(): GoogleAdsApi {
  if (!adsClient) {
    adsClient = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });
  }
  return adsClient;
}

async function revenueForOfferIds(googleAccountId: string, offerIds: Set<string>): Promise<number> {
  const customer = getAds().Customer({
    customer_id: googleAccountId,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });
  const rows = await customer.query(`
    SELECT segments.product_item_id, metrics.conversions_value
    FROM shopping_performance_view
    WHERE segments.date DURING LAST_30_DAYS
      AND metrics.impressions > 0
  `);
  let total = 0;
  for (const row of rows) {
    const itemId: string = (row as any).segments?.product_item_id ?? '';
    if (offerIds.has(itemId)) total += Number((row as any).metrics?.conversions_value ?? 0);
  }
  return Math.round(total * 100) / 100;
}

/** Revenue (last 30 days) from currently disapproved products, via the BigQuery product export. */
export async function revenueFromBigQuery(merchantId: string, googleAccountId: string): Promise<number | null> {
  const [rows] = await getBq().query({
    query: `
      SELECT offer_id
      FROM \`feed-storage.google_merchant_center.Products_${merchantId}\`
      WHERE DATE(_PARTITIONTIME) = DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
        AND EXISTS (
          SELECT 1 FROM UNNEST(issues) issue
          WHERE issue.servability = 'disapproved' AND issue.destination = 'Shopping'
        )
    `,
  });
  if (!rows || rows.length === 0) return null;
  const offerIds = new Set<string>(rows.map((r: any) => String(r.offer_id).toLowerCase()));
  return revenueForOfferIds(googleAccountId, offerIds);
}

/** Same as revenueFromBigQuery for merchants without a BigQuery export, by paging the product list. */
export async function revenueFromProductPages(
  merchantId: string,
  largestCountryTotal: number,
  googleAccountId: string,
): Promise<number | null> {
  if (largestCountryTotal > MAX_PAGINATED_CATALOG) return null;
  const offerIds = new Set<string>();
  for await (const products of listProducts(merchantId)) {
    for (const product of products) {
      const disapproved = (product.productStatus?.itemLevelIssues ?? []).some((i) => i.severity === 'DISAPPROVED');
      if (disapproved && product.offerId) offerIds.add(product.offerId.toLowerCase());
    }
  }
  if (offerIds.size === 0) return null;
  return revenueForOfferIds(googleAccountId, offerIds);
}
