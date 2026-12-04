// apps/server/src/modules/jobs/alerts/campaign-not-serving/services/google-ads.ts
//
// Self-contained Google Ads queries for the Campaign Not Serving alert (ALT-030).
// Reads live status down the serving path — campaign → asset group / ad group → ad, plus listing
// groups for Shopping and retail PMax — and nothing else. No metrics are pulled for the check
// itself; the only metrics call runs on campaigns already flagged, to report their last day of
// spend. Own module-local client per the alert isolation rule.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/887750657
import { GoogleAdsApi, Customer, enums } from 'google-ads-api';
import env from '../../../../../config/env';

const CONFIG = {
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
  client_id: env.GOOGLE_ADS_CLIENT_ID,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
  refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
};

// Google Ads client errors are NOT Error instances — the library throws an object carrying an
// `errors` array (or `failure.errors`), so String(e) yields "[object Object]" and the real cause
// (auth revoked, bad customer id, query error) is lost.
function describeGoogleAdsError(e: unknown): string {
  const anyE = e as any;
  const list = Array.isArray(anyE?.errors)
    ? anyE.errors
    : Array.isArray(anyE?.failure?.errors)
      ? anyE.failure.errors
      : null;

  if (list && list.length > 0) {
    return list
      .slice(0, 3)
      .map((err: any) => {
        const codeObj = err?.error_code ?? {};
        const codeKey = Object.keys(codeObj).find((k) => codeObj[k] != null);
        const code = codeKey ? `${codeKey}=${String(codeObj[codeKey])}` : 'unknown_error_code';
        return `${code}: ${err?.message ?? '(no message)'}`;
      })
      .join(' | ');
  }
  if (typeof e === 'string') return e;
  if (e instanceof Error && e.message) return e.message;
  if (anyE?.message) return String(anyE.message);
  try {
    const j = JSON.stringify(anyE);
    if (j && j !== '{}') return j.length > 500 ? `${j.slice(0, 500)}…` : j;
  } catch {
    /* circular or otherwise non-serializable — fall through */
  }
  return String(e);
}

// Statuses and channel types come back as numeric enums; map to the stable name.
function enumName(table: unknown, raw: unknown): string {
  const n = Number(raw);
  const name = (table as Record<number, string>)[n];
  return name ?? String(raw ?? 'UNKNOWN');
}

/**
 * Channel types this alert evaluates. Everything else (LOCAL_SERVICES, SMART, HOTEL, TRAVEL,
 * LOCAL) either has no analyst-managed ad groups or a serving model we have not verified, and a
 * wrong assumption there produces a false "cannot serve" on a healthy campaign. Those campaigns
 * are counted as skipped rather than flagged.
 */
export const EVALUATED_CHANNEL_TYPES = new Set([
  'SEARCH',
  'DISPLAY',
  'VIDEO',
  'DEMAND_GEN',
  'DISCOVERY',
  'MULTI_CHANNEL', // App campaigns
  'SHOPPING',
  'PERFORMANCE_MAX',
]);

export interface CampaignRow {
  campaignId: string;
  campaignName: string;
  channelType: string;
  /**
   * 'YYYY-MM-DD', taken from campaign.start_date_time / end_date_time. This API version has no
   * plain campaign.start_date — the query is rejected outright with it — and no creation
   * timestamp on the resource at all, which is why the build window keys off the start date.
   * Google returns '2037-12-30' for "no end date".
   */
  startDate: string | null;
  endDate: string | null;
  dailyBudget: number;
}

/** 'YYYY-MM-DD HH:MM:SS' → 'YYYY-MM-DD'. Null-safe. */
function datePart(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  return s ? s.slice(0, 10) : null;
}

/** Counts are per campaign; `total` includes paused ones so the message can say "0 of 4". */
export interface ChildCounts {
  total: number;
  enabled: number;
}

export interface ServingSnapshot {
  campaigns: CampaignRow[];
  /** PMax asset groups. */
  assetGroups: Map<string, ChildCounts>;
  /** Ad groups, every non-PMax type. */
  adGroups: Map<string, ChildCounts>;
  /** Enabled ads sitting inside enabled ad groups. */
  adsInEnabledAdGroups: Map<string, number>;
  /** Shopping: enabled, non-negative listing units inside enabled ad groups. */
  shoppingListingUnits: Map<string, ChildCounts>;

  // A failed query is not "nothing enabled". Each flag disables the check that depends on it, so a
  // broken query can never manufacture a fault.
  campaignQueryFailed: boolean;
  assetGroupQueryFailed: boolean;
  adGroupQueryFailed: boolean;
  adQueryFailed: boolean;
  shoppingListingQueryFailed: boolean;
  errors: string[];
}

function bump(map: Map<string, ChildCounts>, key: string, isEnabled: boolean): void {
  const cur = map.get(key) ?? { total: 0, enabled: 0 };
  cur.total += 1;
  if (isEnabled) cur.enabled += 1;
  map.set(key, cur);
}

class GoogleAdsService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.client_id!,
      client_secret: CONFIG.client_secret!,
      developer_token: CONFIG.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId.replace(/-/g, ''),
      login_customer_id: CONFIG.login_customer_id!,
      refresh_token: CONFIG.refresh_token!,
    });
  }

  /** Live status down the whole serving path for every enabled campaign in the account. */
  async getServingSnapshot(customerId: string): Promise<ServingSnapshot> {
    const customer = this.getCustomer(customerId);
    const errors: string[] = [];
    const snapshot: ServingSnapshot = {
      campaigns: [],
      assetGroups: new Map(),
      adGroups: new Map(),
      adsInEnabledAdGroups: new Map(),
      shoppingListingUnits: new Map(),
      campaignQueryFailed: false,
      assetGroupQueryFailed: false,
      adGroupQueryFailed: false,
      adQueryFailed: false,
      shoppingListingQueryFailed: false,
      errors,
    };

    const run = async (label: string, query: string, onFail: () => void): Promise<any[]> =>
      customer.query(query).catch((e: unknown) => {
        onFail();
        const reason = describeGoogleAdsError(e);
        errors.push(`${label}: ${reason}`);
        console.error(`⚠️ [CampaignNotServing] ${label} failed for ${customerId}: ${reason}`);
        return [] as any[];
      });

    const campaignRows = await run(
      'campaign query',
      `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.start_date_time,
        campaign.end_date_time,
        campaign.advertising_channel_type,
        campaign_budget.amount_micros
      FROM campaign
      WHERE campaign.status = 'ENABLED'
    `,
      () => {
        snapshot.campaignQueryFailed = true;
      },
    );

    for (const row of campaignRows) {
      const id = String(row.campaign?.id ?? '');
      if (!id) continue;
      snapshot.campaigns.push({
        campaignId: id,
        campaignName: String(row.campaign?.name ?? `Campaign ${id}`),
        channelType: enumName(enums.AdvertisingChannelType, row.campaign?.advertising_channel_type),
        startDate: datePart(row.campaign?.start_date_time),
        endDate: datePart(row.campaign?.end_date_time),
        dailyBudget: Number(row.campaign_budget?.amount_micros ?? 0) / 1_000_000,
      });
    }

    // Nothing below matters if we could not read the campaigns themselves.
    if (snapshot.campaignQueryFailed || snapshot.campaigns.length === 0) return snapshot;

    const hasPmax = snapshot.campaigns.some((c) => c.channelType === 'PERFORMANCE_MAX');
    const hasShopping = snapshot.campaigns.some((c) => c.channelType === 'SHOPPING');
    const hasAdGroupTypes = snapshot.campaigns.some(
      (c) => c.channelType !== 'PERFORMANCE_MAX' && EVALUATED_CHANNEL_TYPES.has(c.channelType),
    );

    if (hasPmax) {
      const assetGroupRows = await run(
        'asset group query',
        `
        SELECT campaign.id, asset_group.id, asset_group.status
        FROM asset_group
        WHERE campaign.status = 'ENABLED'
      `,
        () => {
          snapshot.assetGroupQueryFailed = true;
        },
      );
      for (const row of assetGroupRows) {
        const campaignId = String(row.campaign?.id ?? '');
        if (!campaignId) continue;
        const status = enumName(enums.AssetGroupStatus, row.asset_group?.status);
        if (status === 'REMOVED') continue;
        bump(snapshot.assetGroups, campaignId, status === 'ENABLED');
      }

      // No listing-group query for PMax. Excluding every product is how an assets-only PMax
      // campaign is built, and such a campaign still serves from its asset groups — the first live
      // run flagged three of them, all spending. Asset-group status is the whole PMax check.
    }

    if (hasAdGroupTypes || hasShopping) {
      const adGroupRows = await run(
        'ad group query',
        `
        SELECT campaign.id, ad_group.id, ad_group.status
        FROM ad_group
        WHERE campaign.status = 'ENABLED'
      `,
        () => {
          snapshot.adGroupQueryFailed = true;
        },
      );
      for (const row of adGroupRows) {
        const campaignId = String(row.campaign?.id ?? '');
        if (!campaignId) continue;
        const status = enumName(enums.AdGroupStatus, row.ad_group?.status);
        if (status === 'REMOVED') continue;
        bump(snapshot.adGroups, campaignId, status === 'ENABLED');
      }

      // Ads are only counted inside enabled ad groups — an enabled ad under a paused ad group is
      // not a serving path.
      const adRows = await run(
        'ad query',
        `
        SELECT campaign.id, ad_group.id, ad_group_ad.status
        FROM ad_group_ad
        WHERE campaign.status = 'ENABLED'
          AND ad_group.status = 'ENABLED'
          AND ad_group_ad.status = 'ENABLED'
      `,
        () => {
          snapshot.adQueryFailed = true;
        },
      );
      for (const row of adRows) {
        const campaignId = String(row.campaign?.id ?? '');
        if (!campaignId) continue;
        snapshot.adsInEnabledAdGroups.set(
          campaignId,
          (snapshot.adsInEnabledAdGroups.get(campaignId) ?? 0) + 1,
        );
      }
    }

    if (hasShopping) {
      // Product groups live on ad_group_criterion. Only a non-negative enabled UNIT can serve;
      // SUBDIVISION nodes are structure and negative units are exclusions.
      const shoppingListingRows = await run(
        'Shopping listing group query',
        `
        SELECT
          campaign.id,
          ad_group.id,
          ad_group_criterion.criterion_id,
          ad_group_criterion.status,
          ad_group_criterion.negative,
          ad_group_criterion.listing_group.type
        FROM ad_group_criterion
        WHERE campaign.status = 'ENABLED'
          AND campaign.advertising_channel_type = 'SHOPPING'
          AND ad_group.status = 'ENABLED'
          AND ad_group_criterion.type = 'LISTING_GROUP'
      `,
        () => {
          snapshot.shoppingListingQueryFailed = true;
        },
      );
      for (const row of shoppingListingRows) {
        const campaignId = String(row.campaign?.id ?? '');
        if (!campaignId) continue;
        const groupType = enumName(
          enums.ListingGroupType,
          row.ad_group_criterion?.listing_group?.type,
        );
        if (groupType !== 'UNIT') continue;
        const status = enumName(enums.AdGroupCriterionStatus, row.ad_group_criterion?.status);
        if (status === 'REMOVED') continue;
        const negative = row.ad_group_criterion?.negative === true;
        bump(snapshot.shoppingListingUnits, campaignId, status === 'ENABLED' && !negative);
      }
    }

    return snapshot;
  }

  /**
   * Last date each flagged campaign recorded spend, over the trailing window. Runs only on
   * campaigns already flagged, so the metrics cost is proportional to findings, not to portfolio
   * size. A campaign with no spend in the window is absent from the map.
   */
  async getLastSpendDates(
    customerId: string,
    campaignIds: string[],
    startDate: string,
    endDate: string,
  ): Promise<Map<string, string>> {
    const lastSpend = new Map<string, string>();
    if (campaignIds.length === 0) return lastSpend;

    const customer = this.getCustomer(customerId);
    const idList = campaignIds.map((id) => `'${id}'`).join(', ');
    const query = `
      SELECT campaign.id, segments.date, metrics.cost_micros
      FROM campaign
      WHERE campaign.id IN (${idList})
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
      ORDER BY segments.date
    `;

    const rows = await customer.query(query).catch((e: unknown) => {
      // Non-fatal: the finding still stands, it just loses the "last spent" line.
      console.error(
        `⚠️ [CampaignNotServing] last-spend query failed for ${customerId}: ${describeGoogleAdsError(e)}`,
      );
      return [] as any[];
    });

    for (const row of rows) {
      const campaignId = String(row.campaign?.id ?? '');
      const date = row.segments?.date ? String(row.segments.date) : null;
      const cost = Number(row.metrics?.cost_micros ?? 0);
      if (!campaignId || !date || cost <= 0) continue;
      const prev = lastSpend.get(campaignId);
      if (!prev || date > prev) lastSpend.set(campaignId, date);
    }

    return lastSpend;
  }
}

export const googleAdsService = new GoogleAdsService();
