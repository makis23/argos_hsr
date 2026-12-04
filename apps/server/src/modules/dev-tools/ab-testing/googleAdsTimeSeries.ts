// apps/server/src/modules/dev-tools/ab-testing/googleAdsTimeSeries.ts
//
// Google Ads data source for the AB tool (#779 Tier-3). Returns a daily conversion-value /
// conversions / cost series for a website's Google Ads account, scoped to a segment. Only used
// when dataSource === 'google_ads' (never GA4). Module-local Google Ads client per the feature-
// isolation rule (mirrors the pattern used by the PMax alert).
//
// Delivery splits (Andrew 2026-08-26 — same axis for time-series + geo/product filters):
//   - whole_account / all: All Ads
//   - product:             Ads using product data — shopping_performance_view SEARCH network
//                          (traditional Shopping + PMax product-in-Search)
//   - non_product_search:  Search text ads (no products) = Search total − product
import { GoogleAdsApi, Customer, enums } from 'google-ads-api';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import env from '../../../config/env';
import type { AbSegmentAxes, GoogleAdsSegment, GoogleAdsSeriesRow } from '@argos/types';
import {
  ADS_CAMPAIGN_TYPE_GAQL,
  adsProductGroupsAllowedForCampaignTypes,
  axisCampaignTypes,
  axisValueList,
} from '@argos/types';
import { normalizeAdsDeliverySplit } from './adsDeliverySplit';
import { log } from '../../../utils/log';

export { normalizeAdsDeliverySplit } from './adsDeliverySplit';

const CONFIG = {
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
  client_id: env.GOOGLE_ADS_CLIENT_ID,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
  refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
};

const SEARCH_NETWORKS = new Set(['SEARCH', 'SEARCH_PARTNERS']);
const OPTION_LIMIT_ADS = 500;

function networkName(raw: unknown): string {
  const n = Number(raw);
  return (enums.AdNetworkType as Record<number, string>)[n] ?? String(raw ?? 'UNKNOWN');
}

function channelTypeName(raw: unknown): string {
  const n = Number(raw);
  return (enums.AdvertisingChannelType as Record<number, string>)[n] ?? String(raw ?? 'UNKNOWN');
}

function asBool(raw: unknown): boolean {
  return raw === true || raw === 'true' || raw === 1 || raw === '1';
}

interface DailyMetrics {
  convValue: number;
  conversions: number;
  cost: number;
  // Impressions and clicks ride along so the report can offer CTR and CPC. A feed or copy change
  // moves matching before it moves sales, and conversion value on these accounts is far too noisy
  // to decide a test -- so the upstream metrics are the ones most tests should be judged on.
  impressions: number;
  clicks: number;
}

function emptyDay(): DailyMetrics {
  return { convValue: 0, conversions: 0, cost: 0, impressions: 0, clicks: 0 };
}

function gaqlEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function deviceGaql(device: string): string | null {
  if (device === 'desktop') return 'DESKTOP';
  if (device === 'mobile') return 'MOBILE';
  if (device === 'tablet') return 'TABLET';
  return null;
}

/** Extra WHERE / post-filters from AB segmentation axes (AND across axes). */
type AdsAxisQuery = {
  where: string[];
  /** Campaign-name brand heuristic applied after fetch when brand axis is set. */
  brand?: 'brand' | 'non_brand';
  campaignNames?: string[];
  productBrands?: string[];
  productTypes?: string[];
  /**
   * advertising_channel_type enums (SEARCH, SHOPPING, …).
   * Also mirrored into `where` for campaign-resource queries. shopping_performance_view
   * cannot take that clause — callers must strip it and post-filter via this list.
   */
  channelTypeEnums?: string[];
};

function buildAdsAxisQuery(axes?: AbSegmentAxes | null): AdsAxisQuery {
  const where: string[] = [];
  if (!axes) return { where };

  const types = axisCampaignTypes(axes.adsCampaignType);
  const channelTypeEnums = types
    .map((t) => ADS_CAMPAIGN_TYPE_GAQL[t])
    .filter((ch): ch is string => !!ch);
  if (channelTypeEnums.length === 1) {
    where.push(`campaign.advertising_channel_type = '${channelTypeEnums[0]}'`);
  } else if (channelTypeEnums.length > 1) {
    where.push(
      `campaign.advertising_channel_type IN (${channelTypeEnums.map((ch) => `'${ch}'`).join(', ')})`,
    );
  }

  const device = axes.device && axes.device !== 'all' ? deviceGaql(axes.device) : null;
  if (device) where.push(`segments.device = '${device}'`);

  if (axes.adsSearchPartners === 'search_only') {
    where.push(`segments.ad_network_type = 'SEARCH'`);
  } else if (axes.adsSearchPartners === 'partners_only') {
    where.push(`segments.ad_network_type = 'SEARCH_PARTNERS'`);
  }

  const campaigns = axisValueList(axes.campaign);
  const singleCampaign = campaigns.length === 1 ? campaigns[0] : undefined;
  if (singleCampaign !== undefined) {
    where.push(`campaign.name = '${gaqlEscape(singleCampaign)}'`);
  } else if (campaigns.length > 1) {
    where.push(`campaign.name IN (${campaigns.map((c) => `'${gaqlEscape(c)}'`).join(', ')})`);
  }

  const productGroups = axisValueList(axes.productGroup);
  const productBrands: string[] = [];
  const productTypes: string[] = [];
  for (const raw of productGroups) {
    if (raw.startsWith('brand::')) productBrands.push(raw.slice('brand::'.length));
    else if (raw.startsWith('type::')) productTypes.push(raw.slice('type::'.length));
    else if (raw.startsWith('category::')) productTypes.push(raw.slice('category::'.length));
  }

  return {
    where,
    brand: axes.brand === 'brand' || axes.brand === 'non_brand' ? axes.brand : undefined,
    campaignNames: campaigns.length ? campaigns : undefined,
    productBrands: productBrands.length ? productBrands : undefined,
    productTypes: productTypes.length ? productTypes : undefined,
    channelTypeEnums: channelTypeEnums.length ? channelTypeEnums : undefined,
  };
}

/**
 * Brand vs non-brand from campaign naming conventions used in reporting.
 * - brand: name has a Brand token, but not NonBrand / non-brand
 * - non_brand: everything else (explicit NonBrand, or no Brand label at all)
 *
 * Prior bug: non_brand required an explicit "NonBrand" substring, so typical
 * Shopping campaigns like "[SB] Tier B: Shopping - US" matched neither bucket
 * and Non-brand stayed disabled while Brand could still light up from other rows.
 */
function isBrandLabeledCampaignName(name: string): boolean {
  const n = name.toLowerCase();
  if (/non[\s_-]?brand/.test(n)) return false;
  return /\bbrand\b/.test(n);
}

function matchesBrandName(name: string, brand: 'brand' | 'non_brand'): boolean {
  const isBrand = isBrandLabeledCampaignName(name);
  return brand === 'brand' ? isBrand : !isBrand;
}

class GoogleAdsTimeSeriesService {
  private client: GoogleAdsApi;
  // geoTargetConstant id → { name, country code, target type, parent id }. Cached across calls
  // (these constants are static reference data). targetType/parentId drive the sub-state rollup.
  private geoNameCache = new Map<
    string,
    { name: string; cc: string; targetType: string; parentId: string | null }
  >();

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

  // Distinct Google Ads customer IDs for a website (site_id). Not status-filtered: a time-series
  // spans months and should capture delivery from campaigns that are now paused/removed.
  async getCustomerIds(websiteId: string): Promise<string[]> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT DISTINCT ga.id AS google_account_id
         FROM google_accounts ga
         WHERE ga.site_id = ? AND ga.id IS NOT NULL`,
        [websiteId],
      );
      return rows.map((r) => String(r.google_account_id)).filter(Boolean);
    } finally {
      connection.release();
    }
  }

  // Daily metrics from the `campaign` resource. `searchOnly` restricts to Search-network delivery
  // (for the non-product denominator); otherwise all networks (whole account).
  private async campaignDaily(
    customerId: string,
    startDate: string,
    endDate: string,
    searchOnly: boolean,
    axis?: AdsAxisQuery,
  ): Promise<Map<string, DailyMetrics>> {
    const customer = this.getCustomer(customerId);
    const extra = (axis?.where ?? []).map((w) => ` AND ${w}`).join('');
    const query = `
      SELECT segments.date, segments.ad_network_type, segments.device,
             campaign.name, campaign.advertising_channel_type,
             metrics.conversions, metrics.conversions_value, metrics.cost_micros,
             metrics.impressions, metrics.clicks
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${extra}
    `;
    const rows = await customer.query(query).catch((e: unknown) => {
      log.error('ABGoogleAds', `⚠️ campaign query failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
      return [] as any[];
    });
    const byDate = new Map<string, DailyMetrics>();
    for (const row of rows) {
      if (searchOnly && !SEARCH_NETWORKS.has(networkName((row as any).segments?.ad_network_type)))
        continue;
      const name = String((row as any).campaign?.name ?? '');
      if (axis?.brand && !matchesBrandName(name, axis.brand)) continue;
      const date = String((row as any).segments?.date || '');
      if (!date) continue;
      const d = byDate.get(date) ?? emptyDay();
      d.convValue += Number((row as any).metrics?.conversions_value || 0);
      d.conversions += Number((row as any).metrics?.conversions || 0);
      d.cost += Number((row as any).metrics?.cost_micros || 0) / 1e6;
      d.impressions += Number((row as any).metrics?.impressions || 0);
      d.clicks += Number((row as any).metrics?.clicks || 0);
      byDate.set(date, d);
    }
    return byDate;
  }

  // Daily Search-network product metrics from shopping_performance_view (Shopping + PMax product).
  private async productSearchDaily(
    customerId: string,
    startDate: string,
    endDate: string,
    axis?: AdsAxisQuery,
  ): Promise<Map<string, DailyMetrics>> {
    const customer = this.getCustomer(customerId);
    // shopping_performance_view rejects campaign.advertising_channel_type — strip it and
    // post-filter by the selected enums (same pattern as the product-group options list).
    const where = [...(axis?.where ?? [])].filter((w) => !/advertising_channel_type/i.test(w));
    const typeAllow =
      axis?.channelTypeEnums && axis.channelTypeEnums.length
        ? new Set(axis.channelTypeEnums)
        : null;
    const singleBrand = axis?.productBrands?.length === 1 ? axis.productBrands[0] : undefined;
    if (singleBrand !== undefined) {
      where.push(`segments.product_brand = '${gaqlEscape(singleBrand)}'`);
    } else if (axis?.productBrands && axis.productBrands.length > 1) {
      where.push(
        `segments.product_brand IN (${axis.productBrands.map((b) => `'${gaqlEscape(b)}'`).join(', ')})`,
      );
    }
    const singleType = axis?.productTypes?.length === 1 ? axis.productTypes[0] : undefined;
    if (singleType !== undefined) {
      where.push(`segments.product_type_l1 = '${gaqlEscape(singleType)}'`);
    } else if (axis?.productTypes && axis.productTypes.length > 1) {
      where.push(
        `segments.product_type_l1 IN (${axis.productTypes.map((t) => `'${gaqlEscape(t)}'`).join(', ')})`,
      );
    }
    const extra = where.map((w) => ` AND ${w}`).join('');
    const query = `
      SELECT segments.date, segments.ad_network_type, segments.device,
             segments.product_brand, segments.product_type_l1,
             campaign.name, campaign.advertising_channel_type,
             metrics.conversions, metrics.conversions_value, metrics.cost_micros,
             metrics.impressions, metrics.clicks
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${extra}
    `;
    const rows = await customer.query(query).catch((e: unknown) => {
      log.error('ABGoogleAds', `⚠️ shopping_performance_view query failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
      return [] as any[];
    });
    const byDate = new Map<string, DailyMetrics>();
    for (const row of rows) {
      if (!SEARCH_NETWORKS.has(networkName((row as any).segments?.ad_network_type))) continue;
      const name = String((row as any).campaign?.name ?? '');
      if (axis?.brand && !matchesBrandName(name, axis.brand)) continue;
      if (typeAllow) {
        const ch = channelTypeName((row as any).campaign?.advertising_channel_type);
        if (!typeAllow.has(ch)) continue;
      }
      const date = String((row as any).segments?.date || '');
      if (!date) continue;
      const d = byDate.get(date) ?? emptyDay();
      d.convValue += Number((row as any).metrics?.conversions_value || 0);
      d.conversions += Number((row as any).metrics?.conversions || 0);
      d.cost += Number((row as any).metrics?.cost_micros || 0) / 1e6;
      d.impressions += Number((row as any).metrics?.impressions || 0);
      d.clicks += Number((row as any).metrics?.clicks || 0);
      byDate.set(date, d);
    }
    return byDate;
  }

  /**
   * Daily series for a website's Google Ads account, scoped to `segment`, summed across all of the
   * site's customer IDs. Returns rows sorted by date; days with no delivery are omitted.
   * Optional `axes` further AND-filter campaign type / name / device / partners / product attrs.
   */
  async fetchSeries(
    websiteId: string,
    startDate: string,
    endDate: string,
    segment: GoogleAdsSegment,
    axes?: AbSegmentAxes | null,
  ): Promise<GoogleAdsSeriesRow[]> {
    const customerIds = await this.getCustomerIds(websiteId);
    if (customerIds.length === 0) {
      throw new Error(`No Google Ads account is linked to this website (site_id ${websiteId}).`);
    }

    const axis = buildAdsAxisQuery(axes);
    // Product brand/type cuts only exist on shopping_performance_view — force product delivery path.
    const forceProduct =
      (axis.productBrands?.length ?? 0) > 0 || (axis.productTypes?.length ?? 0) > 0;
    const effectiveSegment: GoogleAdsSegment = forceProduct ? 'product' : segment;

    const merged = new Map<string, DailyMetrics>();
    const add = (byDate: Map<string, DailyMetrics>, sign: 1 | -1) => {
      for (const [date, m] of byDate) {
        const d = merged.get(date) ?? emptyDay();
        d.convValue += sign * m.convValue;
        d.conversions += sign * m.conversions;
        d.cost += sign * m.cost;
        d.impressions += sign * m.impressions;
        d.clicks += sign * m.clicks;
        merged.set(date, d);
      }
    };

    for (const cid of customerIds) {
      if (effectiveSegment === 'whole_account') {
        add(await this.campaignDaily(cid, startDate, endDate, false, axis), 1);
      } else if (effectiveSegment === 'product') {
        add(await this.productSearchDaily(cid, startDate, endDate, axis), 1);
      } else {
        // non_product_search = Search total − product, per day (clamped ≥ 0 below).
        add(await this.campaignDaily(cid, startDate, endDate, true, axis), 1);
        add(await this.productSearchDaily(cid, startDate, endDate, axis), -1);
      }
    }

    return (
      [...merged.entries()]
        .map(([date, m]) => ({
          date,
          convValue: Math.max(0, m.convValue),
          conversions: Math.max(0, m.conversions),
          cost: Math.max(0, m.cost),
          impressions: Math.max(0, m.impressions),
          clicks: Math.max(0, m.clicks),
        }))
        // A day with impressions but no spend is still a real day for CTR, so it has to survive
        // this filter -- otherwise the upstream metrics lose exactly the quiet days that make
        // their baseline steady.
        .filter((r) => r.convValue > 0 || r.conversions > 0 || r.cost > 0 || r.impressions > 0)
        .sort((a, b) => a.date.localeCompare(b.date))
    );
  }

  /**
   * Per-product daily rows for a Google Ads PRODUCT split (#779 Tier-3, Phase 3b). Search-network
   * product delivery (Shopping + PMax product) from shopping_performance_view — i.e. "Ads using
   * product data". `deliverySplit` of non_product_search has no product units → empty. Same
   * {date,itemName,itemRevenue,itemsPurchased} shape the Python /split optimizer already consumes.
   */
  async fetchProductSplitData(
    websiteId: string,
    startDate: string,
    endDate: string,
    deliverySplit?: string | null,
    axes?: AbSegmentAxes | null,
  ): Promise<{ date: string; itemName: string; itemRevenue: number; itemsPurchased: number }[]> {
    const split = normalizeAdsDeliverySplit(deliverySplit);
    // Text ads have no product grain — nothing to split on.
    if (split === 'non_product_search') return [];

    const customerIds = await this.getCustomerIds(websiteId);
    if (customerIds.length === 0) {
      throw new Error(`No Google Ads account is linked to this website (site_id ${websiteId}).`);
    }

    const axis = buildAdsAxisQuery(axes);
    // shopping_performance_view rejects campaign.advertising_channel_type — strip + post-filter.
    const where = [...axis.where].filter((w) => !/advertising_channel_type/i.test(w));
    const typeAllow =
      axis.channelTypeEnums && axis.channelTypeEnums.length ? new Set(axis.channelTypeEnums) : null;
    const singleBrand = axis.productBrands?.length === 1 ? axis.productBrands[0] : undefined;
    if (singleBrand !== undefined) {
      where.push(`segments.product_brand = '${gaqlEscape(singleBrand)}'`);
    } else if (axis.productBrands && axis.productBrands.length > 1) {
      where.push(
        `segments.product_brand IN (${axis.productBrands.map((b) => `'${gaqlEscape(b)}'`).join(', ')})`,
      );
    }
    const singleType = axis.productTypes?.length === 1 ? axis.productTypes[0] : undefined;
    if (singleType !== undefined) {
      where.push(`segments.product_type_l1 = '${gaqlEscape(singleType)}'`);
    } else if (axis.productTypes && axis.productTypes.length > 1) {
      where.push(
        `segments.product_type_l1 IN (${axis.productTypes.map((t) => `'${gaqlEscape(t)}'`).join(', ')})`,
      );
    }
    const extra = where.map((w) => ` AND ${w}`).join('');

    // (itemId|date) → summed metrics; titleById keeps the latest non-empty title per offer.
    const byKey = new Map<
      string,
      { itemId: string; date: string; itemRevenue: number; itemsPurchased: number }
    >();
    const titleById = new Map<string, string>();

    for (const cid of customerIds) {
      const customer = this.getCustomer(cid);
      const query = `
        SELECT
          segments.product_item_id,
          segments.product_title,
          segments.date,
          segments.ad_network_type,
          segments.device,
          segments.product_brand,
          segments.product_type_l1,
          campaign.name,
          campaign.advertising_channel_type,
          metrics.conversions,
          metrics.conversions_value
        FROM shopping_performance_view
        WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${extra}
      `;
      const rows = await customer.query(query).catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ product-split query failed for ${cid}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });
      for (const row of rows) {
        if (!SEARCH_NETWORKS.has(networkName((row as any).segments?.ad_network_type))) continue;
        const name = String((row as any).campaign?.name ?? '');
        if (axis.brand && !matchesBrandName(name, axis.brand)) continue;
        if (typeAllow) {
          const ch = channelTypeName((row as any).campaign?.advertising_channel_type);
          if (!typeAllow.has(ch)) continue;
        }
        const itemId = String((row as any).segments?.product_item_id || '');
        const date = String((row as any).segments?.date || '');
        if (!itemId || !date) continue;
        const title = String((row as any).segments?.product_title || '');
        if (title) titleById.set(itemId, title);
        const key = `${itemId}|${date}`;
        const cur = byKey.get(key) ?? { itemId, date, itemRevenue: 0, itemsPurchased: 0 };
        cur.itemRevenue += Number((row as any).metrics?.conversions_value || 0);
        cur.itemsPurchased += Number((row as any).metrics?.conversions || 0);
        byKey.set(key, cur);
      }
    }

    // The unit is the item id. It used to be the product title, which breaks a split two ways.
    // Titles change: over one 90-day gap 17.3% of Dungarees items, 12.4% of Weaver's and 7.3% of
    // Taylor Toolworks' were renamed, and a renamed item stops matching its stored unit and is
    // dropped from its arm without a trace. Titles also are not unique: 42.7% of HockeyMonkey's
    // items share a title with another item, so distinct products collapsed into one unit and
    // could never be assigned to opposite arms. A title test would have renamed every treated
    // item on day one and lost the whole treatment group.
    return [...byKey.values()].map((v) => ({
      date: v.date,
      itemName: v.itemId,
      itemLabel: titleById.get(v.itemId) || undefined,
      itemRevenue: v.itemRevenue,
      itemsPurchased: v.itemsPurchased,
    }));
  }

  /**
   * Per-region daily rows for a Google Ads GEO split (#779 Tier-3, Phase 3c).
   * Delivery split (Andrew): All Ads | Ads using product data | Search text ads (no products).
   *
   * Geo cannot join shopping_performance_view or ad_using_product_data (API prohibited). Product
   * / search-text geo therefore use geographic_view by campaign type, with PMax scaled by the
   * account's daily ad_using_product_data share (campaign resource, no geo).
   */
  async fetchGeoSplitData(
    websiteId: string,
    startDate: string,
    endDate: string,
    countryCodes: string[],
    deliverySplit?: string | null,
    axes?: AbSegmentAxes | null,
  ): Promise<{ date: string; itemName: string; itemRevenue: number; itemsPurchased: number }[]> {
    const customerIds = await this.getCustomerIds(websiteId);
    if (customerIds.length === 0) {
      throw new Error(`No Google Ads account is linked to this website (site_id ${websiteId}).`);
    }
    const wanted = new Set(countryCodes.map((c) => c.toUpperCase()));
    const split = normalizeAdsDeliverySplit(deliverySplit);
    const axis = buildAdsAxisQuery(axes);
    // Product brand/type only exist on shopping_performance_view — not applied on geo.
    const extra = axis.where.map((w) => ` AND ${w}`).join('');

    // regionId → { date → {rev, conv} }
    const byRegionDate = new Map<string, Map<string, { rev: number; conv: number }>>();
    const regionIds = new Set<string>();

    const addRow = (regionRes: string, date: string, rev: number, conv: number) => {
      if (!regionRes || !date) return;
      if (rev === 0 && conv === 0) return;
      const regionId = regionRes.split('/').pop()!;
      regionIds.add(regionId);
      if (!byRegionDate.has(regionId)) byRegionDate.set(regionId, new Map());
      const m = byRegionDate.get(regionId)!;
      const cur = m.get(date) ?? { rev: 0, conv: 0 };
      cur.rev += rev;
      cur.conv += conv;
      m.set(date, cur);
    };

    for (const cid of customerIds) {
      const customer = this.getCustomer(cid);
      const pmaxProductShare =
        split === 'product' || split === 'non_product_search'
          ? await this.pmaxProductShareByDate(cid, startDate, endDate)
          : null;

      const geoRows = await customer
        .query(
          `SELECT campaign.advertising_channel_type, campaign.name,
                  segments.geo_target_region, segments.date, segments.ad_network_type,
                  segments.device,
                  metrics.conversions, metrics.conversions_value
           FROM geographic_view
           WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
             AND geographic_view.location_type = 'LOCATION_OF_PRESENCE'${extra}`,
        )
        .catch((e: unknown) => {
          log.error('ABGoogleAds', `⚠️ geographic_view query failed for ${cid}:`, e instanceof Error ? e.message : String(e));
          return [] as any[];
        });

      for (const row of geoRows) {
        const campName = String((row as any).campaign?.name ?? '');
        if (axis.brand && !matchesBrandName(campName, axis.brand)) continue;

        const channel = channelTypeName((row as any).campaign?.advertising_channel_type);
        const date = String((row as any).segments?.date || '');
        const regionRes = String((row as any).segments?.geo_target_region || '');
        const rev = Number((row as any).metrics?.conversions_value || 0);
        const conv = Number((row as any).metrics?.conversions || 0);
        if (!date || !regionRes) continue;

        if (split === 'all') {
          addRow(regionRes, date, rev, conv);
          continue;
        }

        if (split === 'product') {
          // Traditional Shopping (full) + PMax × daily product-data share.
          if (channel === 'SHOPPING') {
            addRow(regionRes, date, rev, conv);
          } else if (channel === 'PERFORMANCE_MAX') {
            const share = pmaxProductShare?.get(date) ?? 0;
            addRow(regionRes, date, rev * share, conv * share);
          }
          continue;
        }

        // non_product_search: traditional Search (full) + PMax Search-network × (1 − product share).
        if (channel === 'SEARCH') {
          addRow(regionRes, date, rev, conv);
        } else if (channel === 'PERFORMANCE_MAX') {
          const net = networkName((row as any).segments?.ad_network_type);
          if (!SEARCH_NETWORKS.has(net)) continue;
          const share = pmaxProductShare?.get(date) ?? 0;
          const textShare = Math.max(0, 1 - share);
          addRow(regionRes, date, rev * textShare, conv * textShare);
        }
      }
    }

    // Resolve every region id → { name, cc, targetType, parentId }, then walk parent chains so we
    // also resolve ancestors (a sub-state region like "San Francisco Bay Area" rolls up to its
    // state parent "California"). geo_target_constant is account-independent, so any customer's
    // client can resolve it — use the first.
    if (customerIds[0] && regionIds.size > 0) {
      const resolver = this.getCustomer(customerIds[0]);
      let toResolve = [...regionIds].filter((id) => !this.geoNameCache.has(id));
      for (let hop = 0; hop < 5 && toResolve.length > 0; hop++) {
        await this.resolveGeoConstants(resolver, toResolve);
        // Queue any parents we learned about but haven't resolved yet (for the next hop).
        const parents = new Set<string>();
        for (const id of toResolve) {
          const p = this.geoNameCache.get(id)?.parentId;
          if (p && !this.geoNameCache.has(p)) parents.add(p);
        }
        toResolve = [...parents];
      }
    }

    // For each region, fold its metrics into its state-level bucket (itself if already a State,
    // otherwise the ancestor whose parent is a Country). Non-US / unresolved regions are dropped.
    const out: { date: string; itemName: string; itemRevenue: number; itemsPurchased: number }[] =
      [];
    for (const [regionId, byDate] of byRegionDate) {
      const stateId = this.rollUpToState(regionId);
      const meta = stateId ? this.geoNameCache.get(stateId) : undefined;
      if (!meta || !wanted.has(meta.cc)) continue; // drop unresolved / out-of-country regions
      for (const [date, v] of byDate) {
        if (v.rev === 0 && v.conv === 0) continue;
        out.push({ date, itemName: meta.name, itemRevenue: v.rev, itemsPurchased: v.conv });
      }
    }
    return out;
  }

  /**
   * Daily PMax conversion-value share that used product data (campaign + ad_using_product_data).
   * Used to allocate PERFORMANCE_MAX geographic_view rows — product×geo is not queryable directly.
   */
  private async pmaxProductShareByDate(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Map<string, number>> {
    const customer = this.getCustomer(customerId);
    const rows = await customer
      .query(
        `SELECT segments.date, segments.ad_using_product_data,
                metrics.conversions_value
         FROM campaign
         WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
           AND segments.date BETWEEN '${startDate}' AND '${endDate}'`,
      )
      .catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ PMax product-share query failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });

    const byDate = new Map<string, { product: number; total: number }>();
    for (const row of rows) {
      const date = String((row as any).segments?.date || '');
      if (!date) continue;
      const value = Number((row as any).metrics?.conversions_value || 0);
      const cur = byDate.get(date) ?? { product: 0, total: 0 };
      cur.total += value;
      if (asBool((row as any).segments?.ad_using_product_data)) cur.product += value;
      byDate.set(date, cur);
    }

    const share = new Map<string, number>();
    for (const [date, v] of byDate) {
      share.set(date, v.total > 0 ? v.product / v.total : 0);
    }
    return share;
  }

  // Populate geoNameCache for a batch of geoTargetConstant ids (name, country, target type, parent).
  private async resolveGeoConstants(customer: Customer, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const gc = await customer
      .query(
        `SELECT geo_target_constant.id, geo_target_constant.name,
                geo_target_constant.country_code, geo_target_constant.target_type,
                geo_target_constant.parent_geo_target
         FROM geo_target_constant
         WHERE geo_target_constant.id IN (${ids.join(',')})`,
      )
      .catch(() => [] as any[]);
    for (const x of gc) {
      const c = (x as any).geo_target_constant || {};
      const id = String(c.id || '');
      const name = String(c.name || '');
      if (!id || !name) continue;
      const parentRes = String(c.parent_geo_target || '');
      this.geoNameCache.set(id, {
        name,
        cc: String(c.country_code || '').toUpperCase(),
        targetType: String(c.target_type || ''),
        parentId: parentRes ? parentRes.split('/').pop()! : null,
      });
    }
  }

  // Walk a region's parent chain up to (but not including) its Country ancestor, so sub-state
  // regions (Metro/Region/City/County…) fold into their enclosing State. Returns the state-level
  // id, or the original id if it is already a State (or the chain can't be resolved further).
  private rollUpToState(regionId: string): string | null {
    let cur = regionId;
    for (let hop = 0; hop < 6; hop++) {
      const meta = this.geoNameCache.get(cur);
      if (!meta) return hop === 0 ? null : cur;
      if (meta.targetType === 'State' || meta.targetType === 'Country' || !meta.parentId)
        return cur;
      const parent = this.geoNameCache.get(meta.parentId);
      // Stop one below Country: the current node is the state-level unit.
      if (!parent || parent.targetType === 'Country') return cur;
      cur = meta.parentId;
    }
    return cur;
  }

  /**
   * Distinct campaign names + product brand/type values for segmentation dropdowns.
   * When `axes` is set, lists are constrained by the OTHER axes (cascading menus).
   */
  async listSegmentFilterOptions(
    customerId: string,
    startDate: string,
    endDate: string,
    axes?: AbSegmentAxes | null,
  ): Promise<{
    campaigns: { value: string; label: string }[];
    productGroups: { value: string; label: string }[];
    campaignTypes: string[];
    devices: ('desktop' | 'mobile' | 'tablet')[];
    networks: ('SEARCH' | 'SEARCH_PARTNERS')[];
    brandBuckets: ('brand' | 'non_brand')[];
    hasProductDelivery: boolean;
    hasSearchNetwork: boolean;
    /** Facet rows with impressions — used to soften false “no network/device” disables. */
    facetImpressionRows: number;
  }> {
    const customer = this.getCustomer(customerId);
    const campaigns: { value: string; label: string }[] = [];
    const productGroups: { value: string; label: string }[] = [];
    const campaignTypes = new Set<string>();
    const devices = new Set<'desktop' | 'mobile' | 'tablet'>();
    const networks = new Set<'SEARCH' | 'SEARCH_PARTNERS'>();
    const brandBuckets = new Set<'brand' | 'non_brand'>();
    let hasProductDelivery = false;
    let hasSearchNetwork = false;
    let facetImpressionRows = 0;

    // Campaign list: apply all axes except campaign name itself.
    const campAxis = buildAdsAxisQuery(axes ? { ...axes, campaign: undefined } : undefined);
    const campExtra = campAxis.where.map((w) => ` AND ${w}`).join('');

    const campRows = await customer
      .query(
        `
      SELECT campaign.name, campaign.advertising_channel_type, metrics.impressions
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.status != 'REMOVED'${campExtra}
    `,
      )
      .catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ campaign list failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });

    const campImpr = new Map<string, number>();
    for (const row of campRows) {
      const name = String((row as any).campaign?.name ?? '').trim();
      if (!name) continue;
      if (campAxis.brand && !matchesBrandName(name, campAxis.brand)) continue;
      campImpr.set(
        name,
        (campImpr.get(name) ?? 0) + Number((row as any).metrics?.impressions || 0),
      );
    }
    const campSorted = [...campImpr.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, OPTION_LIMIT_ADS);
    for (const [name] of campSorted) {
      campaigns.push({ value: name, label: name });
    }

    // Campaign-type presence must NOT filter by adsCampaignType itself — otherwise picking
    // Shopping makes Search/PMax look like "no data" and blocks multi-select.
    const typePresenceAxis = buildAdsAxisQuery(
      axes ? { ...axes, adsCampaignType: undefined, campaign: undefined } : undefined,
    );
    const typePresenceExtra = typePresenceAxis.where.map((w) => ` AND ${w}`).join('');
    const typePresenceRows = await customer
      .query(
        `
      SELECT campaign.name, campaign.advertising_channel_type, metrics.impressions
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.status != 'REMOVED'${typePresenceExtra}
    `,
      )
      .catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ campaign-type presence failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });
    for (const row of typePresenceRows) {
      const impr = Number((row as any).metrics?.impressions || 0);
      if (impr <= 0) continue;
      const name = String((row as any).campaign?.name ?? '');
      if (typePresenceAxis.brand && !matchesBrandName(name, typePresenceAxis.brand)) continue;
      const ch = channelTypeName((row as any).campaign?.advertising_channel_type);
      if (ch && ch !== 'UNKNOWN') campaignTypes.add(ch);
    }

    // Button-filter facets: complementary axes without device / partners / brand / campaign type
    // so those menus can cascade (and type multi-select is not self-gated).
    const facetAxis = buildAdsAxisQuery(
      axes
        ? {
            ...axes,
            device: undefined,
            adsSearchPartners: undefined,
            brand: undefined,
            adsCampaignType: undefined,
          }
        : undefined,
    );
    const facetExtra = facetAxis.where.map((w) => ` AND ${w}`).join('');
    const facetRows = await customer
      .query(
        `
      SELECT segments.device, segments.ad_network_type, campaign.name, metrics.impressions
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.status != 'REMOVED'${facetExtra}
    `,
      )
      .catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ facet probe failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });

    for (const row of facetRows) {
      const impr = Number((row as any).metrics?.impressions || 0);
      if (impr <= 0) continue;
      facetImpressionRows += 1;
      const name = String((row as any).campaign?.name ?? '');
      if (matchesBrandName(name, 'brand')) brandBuckets.add('brand');
      if (matchesBrandName(name, 'non_brand')) brandBuckets.add('non_brand');
      const dev = String((row as any).segments?.device ?? '').toUpperCase();
      if (dev === 'DESKTOP') devices.add('desktop');
      else if (dev === 'MOBILE') devices.add('mobile');
      else if (dev === 'TABLET') devices.add('tablet');
      // google.ads.googleads.v*.enums.DeviceEnum.Device
      // MOBILE=2, TABLET=3, DESKTOP=4 (was swapped desktop/tablet before).
      const devNum = Number((row as any).segments?.device);
      if (devNum === 2) devices.add('mobile');
      else if (devNum === 3) devices.add('tablet');
      else if (devNum === 4) devices.add('desktop');
      const netRaw = (row as any).segments?.ad_network_type;
      const net = networkName(netRaw);
      const netStr = String(netRaw ?? '').toUpperCase();
      // AdNetworkType: SEARCH=2, SEARCH_PARTNERS=3 (string name or numeric).
      const netNum = Number(netRaw);
      if (net === 'SEARCH' || netStr === 'SEARCH' || netNum === 2) {
        networks.add('SEARCH');
        hasSearchNetwork = true;
      } else if (
        net === 'SEARCH_PARTNERS' ||
        netStr === 'SEARCH_PARTNERS' ||
        netStr === 'SEARCH_PARTNER' ||
        netNum === 3
      ) {
        networks.add('SEARCH_PARTNERS');
        hasSearchNetwork = true;
      }
    }

    // Product list: apply axes except the product self-filter AND except campaign type.
    //
    // shopping_performance_view does not accept campaign.advertising_channel_type — injecting it
    // makes the query throw and the catch returns [], which zeros product groups whenever a type
    // is selected (including Shopping / PMax). Restrict by campaign name afterwards instead.
    //
    // Critical: an *empty* name Set must not be used as a restrict filter — Set.has on empty
    // rejects every shopping row and falsely zeros groups when the typed campaign probe is thin.
    const prodAxisBase = buildAdsAxisQuery(
      axes ? { ...axes, productGroup: undefined, adsCampaignType: undefined } : undefined,
    );
    const prodWhere = [...prodAxisBase.where];
    const selectedTypes = axisCampaignTypes(axes?.adsCampaignType);
    const typeNames = selectedTypes.length ? new Set(campImpr.keys()) : null;
    const restrictToTypeNames = typeNames && typeNames.size > 0 ? typeNames : null;
    if (selectedTypes.length && typeNames && typeNames.size === 0) {
      if (adsProductGroupsAllowedForCampaignTypes(selectedTypes)) {
        log.warn('ABGoogleAds', `product attr list: typed campaign probe empty for ${customerId} types=${selectedTypes.join(',')}; listing shopping_performance without name restrict`);
      }
    }
    const prodExtra = prodWhere.map((w) => ` AND ${w}`).join('');

    const shopRows = await customer
      .query(
        `
      SELECT segments.product_brand, segments.product_type_l1, campaign.name, metrics.impressions
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${prodExtra}
    `,
      )
      .catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ product attr list failed for ${customerId}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });

    const prodImpr = new Map<string, { label: string; impr: number }>();
    for (const row of shopRows) {
      const name = String((row as any).campaign?.name ?? '');
      // Stands in for the channel-type clause the view cannot take.
      if (restrictToTypeNames && !restrictToTypeNames.has(name.trim())) continue;
      if (prodAxisBase.brand && !matchesBrandName(name, prodAxisBase.brand)) continue;
      const brand = String((row as any).segments?.product_brand ?? '').trim();
      const ptype = String((row as any).segments?.product_type_l1 ?? '').trim();
      const impr = Number((row as any).metrics?.impressions || 0);
      if (impr > 0) hasProductDelivery = true;
      if (brand && brand !== 'null') {
        const key = `brand::${brand}`;
        const cur = prodImpr.get(key) ?? { label: `Brand: ${brand}`, impr: 0 };
        cur.impr += impr;
        prodImpr.set(key, cur);
      }
      if (ptype && ptype !== 'null') {
        const key = `type::${ptype}`;
        const cur = prodImpr.get(key) ?? { label: `Product type: ${ptype}`, impr: 0 };
        cur.impr += impr;
        prodImpr.set(key, cur);
      }
    }
    const prodSorted = [...prodImpr.entries()]
      .sort((a, b) => b[1].impr - a[1].impr)
      .slice(0, OPTION_LIMIT_ADS);
    for (const [value, meta] of prodSorted) {
      productGroups.push({ value, label: meta.label });
    }

    return {
      campaigns,
      productGroups,
      campaignTypes: [...campaignTypes],
      devices: [...devices],
      networks: [...networks],
      brandBuckets: [...brandBuckets],
      hasProductDelivery,
      hasSearchNetwork,
      facetImpressionRows,
    };
  }

  /**
   * Campaign × date metrics for touched-vs-untouched contrast (whole account, all networks).
   * Summed across the website's Google Ads customer IDs.
   */
  async fetchCampaignGrainDaily(
    websiteId: string,
    startDate: string,
    endDate: string,
  ): Promise<
    {
      campaignId: string;
      campaignName: string;
      channelType: string;
      date: string;
      convValue: number;
      conversions: number;
      cost: number;
      clicks: number;
    }[]
  > {
    const customerIds = await this.getCustomerIds(websiteId);
    if (customerIds.length === 0) {
      throw new Error(`No Google Ads account is linked to this website (site_id ${websiteId}).`);
    }

    type Agg = {
      campaignId: string;
      campaignName: string;
      channelType: string;
      date: string;
      convValue: number;
      conversions: number;
      cost: number;
      clicks: number;
    };
    const byKey = new Map<string, Agg>();

    for (const cid of customerIds) {
      const customer = this.getCustomer(cid);
      const query = `
        SELECT campaign.id, campaign.name, campaign.advertising_channel_type,
               segments.date,
               metrics.conversions, metrics.conversions_value,
               metrics.cost_micros, metrics.clicks
        FROM campaign
        WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      `;
      const rows = await customer.query(query).catch((e: unknown) => {
        log.error('ABGoogleAds', `⚠️ campaign-grain query failed for ${cid}:`, e instanceof Error ? e.message : String(e));
        return [] as any[];
      });

      for (const row of rows) {
        const campaignId = String((row as any).campaign?.id ?? '');
        const date = String((row as any).segments?.date || '');
        if (!campaignId || !date) continue;
        const key = `${campaignId}|${date}`;
        const prev = byKey.get(key);
        const convValue = Number((row as any).metrics?.conversions_value || 0);
        const conversions = Number((row as any).metrics?.conversions || 0);
        const cost = Number((row as any).metrics?.cost_micros || 0) / 1e6;
        const clicks = Number((row as any).metrics?.clicks || 0);
        const campaignName = String((row as any).campaign?.name || '');
        const channelType = channelTypeName((row as any).campaign?.advertising_channel_type);
        if (prev) {
          prev.convValue += convValue;
          prev.conversions += conversions;
          prev.cost += cost;
          prev.clicks += clicks;
          if (campaignName) prev.campaignName = campaignName;
          if (channelType && channelType !== 'UNKNOWN') prev.channelType = channelType;
        } else {
          byKey.set(key, {
            campaignId,
            campaignName,
            channelType,
            date,
            convValue,
            conversions,
            cost,
            clicks,
          });
        }
      }
    }

    return [...byKey.values()].sort((a, b) =>
      a.date === b.date ? a.campaignId.localeCompare(b.campaignId) : a.date.localeCompare(b.date),
    );
  }
}

export const googleAdsTimeSeriesService = new GoogleAdsTimeSeriesService();
