// apps/server/src/modules/jobs/alerts/merchant-center-product-disapprovals/services/google-merchant-center.ts
import { BigQuery } from '@google-cloud/bigquery';
import { GoogleAdsApi } from 'google-ads-api';
import type { MerchantApiAggregateItemLevelIssue, MerchantApiAggregateProductStatus } from '@argos/types';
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

export interface CountryStat {
  country: string;
  channel: string;
  total: number;
  disapproved: number;
  rate: number;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  itemLevelIssues: MerchantApiAggregateItemLevelIssue[];
}

/** One aggregate-status row that belongs to the Shopping destination, tagged with its v2.1-style channel. */
export interface ShoppingEntry {
  channel: 'online' | 'local';
  status: MerchantApiAggregateProductStatus;
}

export interface ProductDisapprovalIssue {
  merchantId: string;
  clientName: string;
  websiteName: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  totalDisapproved: number;
  totalProducts: number;
  disapprovalRate: number;
  revenueFromAffectedProducts: number | null;
  elevatedByRevenue: boolean;
  isMultiCountry: boolean;
  countryStats: CountryStat[];
  topIssues: Array<{ description: string; country: string; channel: string; numItems: number }>;
  remainingCount: number;
}

export const REVENUE_THRESHOLDS = {
  CRITICAL: 25000,
  HIGH: 10000,
  MEDIUM: 4000,
};

function getCountrySeverity(rate: number): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' {
  if (rate >= 20) return 'CRITICAL';
  if (rate > 5) return 'HIGH';
  if (rate >= 1) return 'MEDIUM';
  return 'NONE';
}

export function applyRevenueSeverityOverride(
  currentSeverity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW',
  revenue: number | null,
): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' {
  if (revenue === null) return currentSeverity;
  if (revenue >= REVENUE_THRESHOLDS.CRITICAL) return 'CRITICAL';
  if (revenue >= REVENUE_THRESHOLDS.HIGH && currentSeverity !== 'CRITICAL') return 'HIGH';
  if (revenue >= REVENUE_THRESHOLDS.MEDIUM && currentSeverity !== 'CRITICAL' && currentSeverity !== 'HIGH') return 'MEDIUM';
  return currentSeverity;
}

class GoogleMerchantCenterService {
  private bqClient: BigQuery;
  private adsClient: GoogleAdsApi;

  constructor() {
    const credentials = JSON.parse(env.GMC_CREDENTIALS);
    this.bqClient = new BigQuery({ projectId: 'feed-storage', credentials });
    this.adsClient = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });
  }

  async getAccountStatuses(merchantId: string): Promise<ShoppingEntry[]> {
    const statuses = await listAggregateProductStatuses(merchantId);
    return statuses.flatMap((status): ShoppingEntry[] => {
      const channel = CHANNEL_BY_CONTEXT[status.reportingContext];
      return channel ? [{ channel, status }] : [];
    });
  }

  computeCountryStats(shoppingEntries: ShoppingEntry[]): CountryStat[] {
    return shoppingEntries.map(({ channel, status }) => {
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
        severity: getCountrySeverity(rate),
        itemLevelIssues: status.itemLevelIssues ?? [],
      };
    }).filter((c: CountryStat) => c.disapproved > 0);
  }

  computeOverallSeverity(countryStats: CountryStat[]): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | null {
    // High-priority code check — forces CRITICAL regardless of disapproval rate
    const hasHighPriorityViolation = countryStats.some(c =>
      (c.itemLevelIssues || []).some(
        issue => issue.severity === 'DISAPPROVED' && HIGH_PRIORITY_POLICY_CODES.has(issue.code ?? '')
      )
    );
    if (hasHighPriorityViolation) return 'CRITICAL';

    const onlineEntries = countryStats.filter((c) => c.channel === 'online');
    const localEntries = countryStats.filter((c) => c.channel === 'local');

    // Online severity — worst single online entry drives base
    const worstOnlineSeverity = onlineEntries.length > 0
      ? onlineEntries.reduce((worst: any, c: CountryStat) =>
          (SEVERITY_RANK[c.severity] ?? 0) > (SEVERITY_RANK[worst] ?? 0) ? c.severity : worst,
          'NONE'
        )
      : 'NONE';

    // Multi-country online escalation — two or more online entries at MEDIUM+ escalates one tier
    const onlineMediumOrAbove = onlineEntries.filter((c) =>
      (SEVERITY_RANK[c.severity] ?? 0) >= (SEVERITY_RANK['MEDIUM'] ?? 0)
    );

    let overallSeverity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' =
      worstOnlineSeverity === 'NONE' ? 'LOW' : worstOnlineSeverity as 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

    if (onlineMediumOrAbove.length >= 2 && overallSeverity !== 'CRITICAL') {
      const tiers: Array<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'> = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
      const currentIndex = tiers.indexOf(overallSeverity);
      overallSeverity = tiers[Math.min(currentIndex + 1, 3)]!;
    }

    // Local channel contributes at most one tier escalation, never to CRITICAL independently
    const worstLocalRate = localEntries.length > 0
      ? Math.max(...localEntries.map((c) => c.rate))
      : 0;

    if (worstLocalRate >= 20 && overallSeverity !== 'CRITICAL') {
      const tiers: Array<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'> = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
      const currentIndex = tiers.indexOf(overallSeverity);
      const escalatedIndex = Math.min(currentIndex + 1, 2);
      if (escalatedIndex > currentIndex) {
        overallSeverity = tiers[escalatedIndex]!;
      }
    }

    // If no online disapprovals at all, don't fire below the 20% local threshold
    if (onlineEntries.length === 0 ||
        (worstOnlineSeverity === 'NONE' && worstLocalRate < 20)) {
      return null;
    }

    return overallSeverity;
  }

  extractTopIssues(countryStats: CountryStat[]): {
    topIssues: Array<{ description: string; country: string; channel: string; numItems: number }>;
    remainingCount: number;
  } {
    const allIssues = countryStats.flatMap((c) =>
      (c.itemLevelIssues || [])
        .filter(issue => {
          if (issue.severity !== 'DISAPPROVED') return false;
          if (c.channel === 'local' && LOCAL_INVENTORY_ONLY_CODES.has(issue.code ?? '')) return false;
          return true;
        })
        .map(issue => ({
          ...issue,
          country: c.country,
          channel: c.channel,
          numItems: toCount(issue.productCount),
        }))
    );

    const issueMap = new Map<string, { description: string; country: string; channel: string; numItems: number }>();
    for (const issue of allIssues) {
      const key = `${issue.code}_${issue.attribute || ''}_${issue.channel}_${issue.country}`;
      const existing = issueMap.get(key);
      if (existing) {
        existing.numItems += issue.numItems;
      } else {
        issueMap.set(key, {
          description: issue.description || issue.code || 'Unknown issue',
          country: issue.country,
          channel: issue.channel,
          numItems: issue.numItems,
        });
      }
    }

    const sortedIssues = Array.from(issueMap.values()).sort((a, b) => b.numItems - a.numItems);
    const topIssues = sortedIssues.slice(0, 5);
    const remainingCount = sortedIssues.length - topIssues.length;

    return { topIssues, remainingCount };
  }

  async getRevenueFromAffectedProducts(
    merchantId: string,
    googleAccountId: string,
  ): Promise<number | null> {
    const [bqRows] = await this.bqClient.query({
      query: `
        SELECT offer_id
        FROM \`feed-storage.google_merchant_center.Products_${merchantId}\`
        WHERE DATE(_PARTITIONTIME) = DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
          AND EXISTS (
            SELECT 1 FROM UNNEST(issues) issue
            WHERE issue.servability = 'disapproved'
              AND issue.destination = 'Shopping'
          )
      `,
    });

    if (!bqRows || bqRows.length === 0) return null;

    const disapprovedOfferIds = new Set<string>(bqRows.map((r: any) => (r.offer_id as string).toLowerCase()));

    const customer = this.adsClient.Customer({
      customer_id: googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    });

    const gaqlRows = await customer.query(`
      SELECT
        segments.product_item_id,
        metrics.conversions_value
      FROM shopping_performance_view
      WHERE segments.date DURING LAST_30_DAYS
        AND metrics.impressions > 0
    `);

    let total = 0;
    for (const row of gaqlRows) {
      const itemId: string = (row as any).segments?.product_item_id ?? '';
      if (disapprovedOfferIds.has(itemId)) {
        total += Number((row as any).metrics?.conversions_value ?? 0);
      }
    }

    return Math.round(total * 100) / 100;
  }

  async getRevenueFromAffectedProductsPaginated(
    merchantId: string,
    largestCountryTotal: number,
    googleAccountId: string,
    websiteName: string,
  ): Promise<number | null> {
    if (largestCountryTotal > 10000) {
      console.log(`[GMC Disapprovals] Skipping revenue enrichment for ${websiteName} — catalog too large for daily pagination (${largestCountryTotal} products)`);
      return null;
    }

    const disapprovedOfferIds = new Set<string>();

    for await (const products of listProducts(merchantId)) {
      for (const product of products) {
        const isDisapproved = (product.productStatus?.itemLevelIssues ?? []).some(
          issue => issue.severity === 'DISAPPROVED'
        );
        if (isDisapproved && product.offerId) disapprovedOfferIds.add(product.offerId.toLowerCase());
      }
    }

    if (disapprovedOfferIds.size === 0) return null;

    const customer = this.adsClient.Customer({
      customer_id: googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    });

    const gaqlRows = await customer.query(`
      SELECT
        segments.product_item_id,
        metrics.conversions_value
      FROM shopping_performance_view
      WHERE segments.date DURING LAST_30_DAYS
        AND metrics.impressions > 0
    `);

    let total = 0;
    for (const row of gaqlRows) {
      const itemId: string = (row as any).segments?.product_item_id ?? '';
      if (disapprovedOfferIds.has(itemId)) {
        total += Number((row as any).metrics?.conversions_value ?? 0);
      }
    }

    return Math.round(total * 100) / 100;
  }
}

export const gmcService = new GoogleMerchantCenterService();