// apps/server/src/modules/checks/checks/empty-product-grouping/services/google-ads.ts
//
// Self-contained Google Ads queries for Product Groupings With No Eligible Products (ALT-029).
// Reads enabled Shopping and Performance Max campaigns, their listing group trees, the products
// each campaign includes (shopping_product in campaign scope), and 30-day node metrics. Rows are
// mapped to plain objects here; every decision about them lives in tree.ts / detect.ts.
// Own module-local client per the alert isolation rule.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/927367170
import { GoogleAdsApi, Customer, enums } from 'google-ads-api';
import type {
  EpgCampaign,
  EpgCaseValue,
  EpgListingNode,
  EpgNodeMetrics,
  EpgNodeType,
  EpgProduct,
  EpgProductStatus,
} from '@argos/types';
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
// is lost.
export function describeGoogleAdsError(e: unknown): string {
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

// Enums come back as numbers, and Shopping and PMax number the same names differently
// (condition NEW is 3 for one and 2 for the other), so every value goes through its own table.
function enumName(table: unknown, raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const n = Number(raw);
  const name = Number.isNaN(n) ? String(raw) : (table as Record<number, string>)[n];
  return !name || name === 'UNSPECIFIED' || name === 'UNKNOWN' ? null : name;
}

/** LEVEL1…LEVEL5 → 1…5, INDEX0…INDEX4 → 0…4. */
function levelNumber(table: unknown, raw: unknown): number | null {
  const name = enumName(table, raw);
  const m = name?.match(/^(?:LEVEL|INDEX)(\d)$/);
  return m ? Number(m[1]) : null;
}

const str = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

interface CaseValueTables {
  typeLevel: unknown;
  attributeIndex: unknown;
  categoryLevel: unknown;
  channel: unknown;
  condition: unknown;
}

const SHOPPING_TABLES: CaseValueTables = {
  typeLevel: enums.ProductTypeLevel,
  attributeIndex: enums.ProductCustomAttributeIndex,
  categoryLevel: enums.ProductCategoryLevel,
  channel: enums.ProductChannel,
  condition: enums.ProductCondition,
};

const PMAX_TABLES: CaseValueTables = {
  typeLevel: enums.ListingGroupFilterProductTypeLevel,
  attributeIndex: enums.ListingGroupFilterCustomAttributeIndex,
  categoryLevel: enums.ListingGroupFilterProductCategoryLevel,
  channel: enums.ListingGroupFilterProductChannel,
  condition: enums.ListingGroupFilterProductCondition,
};

/** The first dimension present on the row. A present dimension with no value is a catch-all. */
function mapCaseValue(cv: any, t: CaseValueTables): EpgCaseValue | null {
  if (!cv) return null;
  if (cv.webpage || cv.retail_filter_bundle) return { kind: 'unsupported', level: null, value: null };
  if (cv.product_brand) return { kind: 'brand', level: null, value: str(cv.product_brand.value) };
  if (cv.product_item_id) return { kind: 'item_id', level: null, value: str(cv.product_item_id.value) };
  if (cv.product_type) {
    return { kind: 'product_type', level: levelNumber(t.typeLevel, cv.product_type.level), value: str(cv.product_type.value) };
  }
  if (cv.product_custom_attribute) {
    const a = cv.product_custom_attribute;
    return { kind: 'custom_attribute', level: levelNumber(t.attributeIndex, a.index), value: str(a.value) };
  }
  if (cv.product_category) {
    const c = cv.product_category;
    return { kind: 'category', level: levelNumber(t.categoryLevel, c.level), value: str(c.category_id) };
  }
  if (cv.product_channel) return { kind: 'channel', level: null, value: enumName(t.channel, cv.product_channel.channel) };
  if (cv.product_channel_exclusivity) {
    return {
      kind: 'channel_exclusivity',
      level: null,
      value: enumName(enums.ProductChannelExclusivity, cv.product_channel_exclusivity.channel_exclusivity),
    };
  }
  if (cv.product_condition) return { kind: 'condition', level: null, value: enumName(t.condition, cv.product_condition.condition) };
  return null;
}

export function mapShoppingNodeRow(row: any): EpgListingNode {
  const c = row.ad_group_criterion ?? {};
  const lg = c.listing_group ?? {};
  let type: EpgNodeType;
  if (enumName(enums.ListingGroupType, lg.type) === 'SUBDIVISION') type = 'SUBDIVISION';
  else if (c.negative || enumName(enums.AdGroupCriterionStatus, c.status) !== 'ENABLED') type = 'UNIT_EXCLUDED';
  else type = 'UNIT_INCLUDED';

  return {
    resourceName: String(c.resource_name),
    parentResourceName: str(lg.parent_ad_group_criterion),
    source: 'shopping',
    campaignId: String(row.campaign?.id ?? ''),
    campaignName: String(row.campaign?.name ?? ''),
    groupId: String(row.ad_group?.id ?? ''),
    groupName: String(row.ad_group?.name ?? ''),
    type,
    caseValue: mapCaseValue(lg.case_value, SHOPPING_TABLES),
  };
}

export function mapPmaxNodeRow(row: any, campaignName = ''): EpgListingNode {
  const f = row.asset_group_listing_group_filter ?? {};
  const t = enumName(enums.ListingGroupFilterType, f.type);
  const campaignId = row.campaign?.id ?? campaignIdFrom(row.asset_group?.campaign);
  return {
    resourceName: String(f.resource_name),
    parentResourceName: str(f.parent_listing_group_filter),
    source: 'pmax',
    campaignId: String(campaignId ?? ''),
    campaignName: String(row.campaign?.name ?? campaignName),
    groupId: String(row.asset_group?.id ?? ''),
    groupName: String(row.asset_group?.name ?? ''),
    type: t === 'SUBDIVISION' ? 'SUBDIVISION' : t === 'UNIT_INCLUDED' ? 'UNIT_INCLUDED' : 'UNIT_EXCLUDED',
    caseValue: mapCaseValue(f.case_value, PMAX_TABLES),
  };
}

const campaignIdFrom = (resource: unknown): string | null => str(resource)?.match(/campaigns\/(\d+)$/)?.[1] ?? null;

const STATUSES: EpgProductStatus[] = ['ELIGIBLE', 'ELIGIBLE_LIMITED', 'NOT_ELIGIBLE'];

export function mapProductRow(row: any, campaignId: string): EpgProduct {
  const p = row.shopping_product ?? {};
  const status = enumName(enums.ProductStatus, p.status);
  const categoryIds: (string | null)[] = [null, null, null, null, null];
  for (let i = 1; i <= 5; i++) {
    // The API returns productCategoryConstants/LEVEL1~632 (the enum name, not a digit).
    const m = str(p[`category_level${i}`])?.match(/productCategoryConstants\/(?:LEVEL)?(\d)~(\d+)$/);
    if (m) categoryIds[Number(m[1]) - 1] = m[2]!;
  }
  const issues: any[] = Array.isArray(p.issues) ? p.issues : [];
  const top = issues.find((i) => enumName(enums.ProductIssueSeverity, i?.severity) === 'ERROR') ?? issues[0];

  return {
    itemId: String(p.item_id ?? ''),
    resourceName: str(p.resource_name) ?? '',
    campaignId,
    status: STATUSES.includes(status as EpgProductStatus) ? (status as EpgProductStatus) : 'UNKNOWN',
    brand: str(p.brand),
    productTypes: [1, 2, 3, 4, 5].map((i) => str(p[`product_type_level${i}`])),
    customAttributes: [0, 1, 2, 3, 4].map((i) => str(p[`custom_attribute${i}`])),
    categoryIds,
    channel: enumName(enums.ProductChannel, p.channel),
    channelExclusivity: enumName(enums.ProductChannelExclusivity, p.channel_exclusivity),
    condition: enumName(enums.ProductCondition, p.condition),
    topIssue: str(top?.description),
  };
}

/** productGroupViews/{ad_group}~{criterion} is keyed like the node it reports on. */
export function mapMetricKey(productGroupView: string): string {
  return productGroupView.replace('/productGroupViews/', '/adGroupCriteria/');
}

/**
 * One PMax metrics row, keyed by its listing group filter. Subdivision rows are dropped: their
 * metrics roll up their children, and counting them would inflate the account total that the
 * severity share divides by.
 */
export function mapPmaxMetricRow(row: any): { key: string; metrics: EpgNodeMetrics } | null {
  if (enumName(enums.ListingGroupFilterType, row.asset_group_listing_group_filter?.type) === 'SUBDIVISION') return null;
  const key = str(row.asset_group_product_group_view?.asset_group_listing_group_filter);
  if (!key) return null;
  return {
    key,
    metrics: { conversions: Number(row.metrics?.conversions ?? 0), costMicros: Number(row.metrics?.cost_micros ?? 0) },
  };
}

const SHOPPING_CASE_FIELDS = [
  'product_brand.value',
  'product_item_id.value',
  'product_type.level',
  'product_type.value',
  'product_custom_attribute.index',
  'product_custom_attribute.value',
  'product_category.level',
  'product_category.category_id',
  'product_channel.channel',
  'product_channel_exclusivity.channel_exclusivity',
  'product_condition.condition',
].map((f) => `ad_group_criterion.listing_group.case_value.${f}`);

const PMAX_CASE_FIELDS = [
  'product_brand.value',
  'product_item_id.value',
  'product_type.level',
  'product_type.value',
  'product_custom_attribute.index',
  'product_custom_attribute.value',
  'product_category.level',
  'product_category.category_id',
  'product_channel.channel',
  'product_condition.condition',
  'webpage.conditions',
  'retail_filter_bundle.shared_set',
].map((f) => `asset_group_listing_group_filter.case_value.${f}`);

/** Product attributes. Status is not here: it is per campaign, so it comes with the campaign join. */
const CATALOG_FIELDS = [
  'resource_name',
  'item_id',
  'brand',
  ...[1, 2, 3, 4, 5].map((i) => `product_type_level${i}`),
  ...[0, 1, 2, 3, 4].map((i) => `custom_attribute${i}`),
  ...[1, 2, 3, 4, 5].map((i) => `category_level${i}`),
  'channel',
  'channel_exclusivity',
  'condition',
].map((f) => `shopping_product.${f}`);

export class EpgGoogleAds {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.client_id!,
      client_secret: CONFIG.client_secret!,
      developer_token: CONFIG.developer_token!,
    });
  }

  private customer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId.replace(/-/g, ''),
      login_customer_id: CONFIG.login_customer_id!,
      refresh_token: CONFIG.refresh_token!,
    });
  }

  private async query(customerId: string, label: string, gaql: string): Promise<any[]> {
    try {
      return await this.customer(customerId).query(gaql);
    } catch (e) {
      throw new Error(`${label}: ${describeGoogleAdsError(e)}`);
    }
  }

  /** Query A: enabled Shopping and Performance Max campaigns. */
  async campaigns(customerId: string): Promise<EpgCampaign[]> {
    const rows = await this.query(customerId, 'campaigns', `
      SELECT campaign.id, campaign.resource_name, campaign.name, campaign.advertising_channel_type
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type IN ('SHOPPING', 'PERFORMANCE_MAX')`);
    // site_<websiteId> labels divide a shared account's campaigns between websites.
    const labelRows = await this.query(customerId, 'campaign labels', `
      SELECT campaign.id, label.name
      FROM campaign_label
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type IN ('SHOPPING', 'PERFORMANCE_MAX')`);
    const siteLabels = new Map<string, string>();
    for (const r of labelRows) {
      const name = str(r.label?.name);
      const id = String(r.campaign?.id ?? '');
      if (name?.startsWith('site_') && !siteLabels.has(id)) siteLabels.set(id, name.slice('site_'.length));
    }

    return rows.map((r) => ({
      id: String(r.campaign.id),
      resourceName: String(r.campaign.resource_name),
      name: String(r.campaign.name ?? ''),
      type: enumName(enums.AdvertisingChannelType, r.campaign.advertising_channel_type) === 'SHOPPING'
        ? 'SHOPPING' as const
        : 'PERFORMANCE_MAX' as const,
      siteLabel: siteLabels.get(String(r.campaign.id)) ?? null,
    }));
  }

  /** Query B: Shopping listing group trees in enabled campaigns and ad groups. */
  async shoppingNodes(customerId: string): Promise<EpgListingNode[]> {
    const rows = await this.query(customerId, 'shopping listing groups', `
      SELECT campaign.id, campaign.name, ad_group.id, ad_group.name,
             ad_group_criterion.resource_name, ad_group_criterion.status, ad_group_criterion.negative,
             ad_group_criterion.listing_group.type, ad_group_criterion.listing_group.parent_ad_group_criterion,
             ${SHOPPING_CASE_FIELDS.join(', ')}
      FROM ad_group_criterion
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type = 'SHOPPING'
        AND ad_group.status = 'ENABLED'
        AND ad_group_criterion.type = 'LISTING_GROUP'
        AND ad_group_criterion.status != 'REMOVED'`);
    return rows.map(mapShoppingNodeRow);
  }

  /**
   * Query C: PMax shopping listing group filters in enabled asset groups, kept only for the
   * enabled campaigns from query A (which also supply the campaign name).
   */
  async pmaxNodes(customerId: string, campaigns: EpgCampaign[]): Promise<EpgListingNode[]> {
    const enabled = new Map(campaigns.filter((c) => c.type === 'PERFORMANCE_MAX').map((c) => [c.id, c.name]));
    if (enabled.size === 0) return [];
    const rows = await this.query(customerId, 'pmax listing group filters', `
      SELECT asset_group.id, asset_group.name, asset_group.campaign,
             asset_group_listing_group_filter.resource_name, asset_group_listing_group_filter.type,
             asset_group_listing_group_filter.parent_listing_group_filter,
             asset_group_listing_group_filter.listing_source,
             ${PMAX_CASE_FIELDS.join(', ')}
      FROM asset_group_listing_group_filter
      WHERE asset_group.status = 'ENABLED'
        AND asset_group_listing_group_filter.listing_source = 'SHOPPING'`);
    return rows
      .map((r) => {
        const id = campaignIdFrom(r.asset_group?.campaign);
        return id && enabled.has(id) ? mapPmaxNodeRow(r, enabled.get(id)) : null;
      })
      .filter((n): n is EpgListingNode => n !== null);
  }

  /**
   * Query D: which products one campaign includes, with their status in that campaign (campaign
   * scope; status is per campaign). Attributes are fetched in the same campaign scope only when
   * the campaign includes products not yet in `cache`, so campaigns sharing a feed pay for the
   * attributes once. (Account scope is not used: it returns every product of every linked
   * Merchant Center, far more than the campaigns include.) Issues are not fetched here: a feed
   * can be almost entirely NOT_ELIGIBLE, so they come from topIssues() for sampled products only.
   * Everything streams, one row at a time.
   */
  async products(customerId: string, campaign: EpgCampaign, cache: Map<string, EpgProduct>): Promise<EpgProduct[]> {
    const scope = `shopping_product.campaign = '${campaign.resourceName}'`;
    try {
      const customer = this.customer(customerId);

      const statuses: [string, EpgProduct['status']][] = [];
      for await (const row of customer.queryStream(
        `SELECT shopping_product.resource_name, shopping_product.status FROM shopping_product WHERE ${scope}`,
      )) {
        const key = str((row as any).shopping_product?.resource_name);
        if (key) statuses.push([key, mapProductRow(row, campaign.id).status]);
      }

      if (statuses.some(([key]) => !cache.has(key))) {
        for await (const row of customer.queryStream(`SELECT ${CATALOG_FIELDS.join(', ')} FROM shopping_product WHERE ${scope}`)) {
          const key = str((row as any).shopping_product?.resource_name);
          if (key && !cache.has(key)) cache.set(key, mapProductRow(row, ''));
        }
      }

      const products: EpgProduct[] = [];
      const byKey = new Map<string, EpgProduct>();
      for (const [key, status] of statuses) {
        const base = cache.get(key);
        if (!base) continue; // left the campaign between the two queries
        const product: EpgProduct = { ...base, campaignId: campaign.id, status, topIssue: null };
        products.push(product);
        byKey.set(key, product);
      }

      return products;
    } catch (e) {
      throw new Error(`products for campaign ${campaign.id}: ${describeGoogleAdsError(e)}`);
    }
  }

  /** Top issue per product, for the sampled products only (chunks of 500 resource names). */
  async topIssues(customerId: string, campaign: EpgCampaign, resourceNames: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    if (resourceNames.length === 0) return out;
    try {
      const customer = this.customer(customerId);
      for (let i = 0; i < resourceNames.length; i += 500) {
        const list = resourceNames.slice(i, i + 500).map((r) => `'${r.replace(/'/g, "\\'")}'`).join(', ');
        for await (const row of customer.queryStream(`
          SELECT shopping_product.resource_name, shopping_product.issues
          FROM shopping_product
          WHERE shopping_product.campaign = '${campaign.resourceName}' AND shopping_product.resource_name IN (${list})`)) {
          const key = str((row as any).shopping_product?.resource_name);
          if (key) out.set(key, mapProductRow(row, campaign.id).topIssue);
        }
      }
      return out;
    } catch (e) {
      throw new Error(`issues for campaign ${campaign.id}: ${describeGoogleAdsError(e)}`);
    }
  }

  /**
   * Query E: 30-day conversions and cost per unit node, Shopping and PMax. Subdivision rows are
   * excluded on both sides (Shopping in the query, PMax in mapPmaxMetricRow): they roll up their
   * children and would double-count the account total.
   */
  async metrics(customerId: string): Promise<Map<string, EpgNodeMetrics>> {
    const out = new Map<string, EpgNodeMetrics>();
    const add = (key: string | null, r: any) => {
      if (!key) return;
      const cur = out.get(key) ?? { conversions: 0, costMicros: 0 };
      cur.conversions += Number(r.metrics?.conversions ?? 0);
      cur.costMicros += Number(r.metrics?.cost_micros ?? 0);
      out.set(key, cur);
    };

    const shopping = await this.query(customerId, 'shopping node metrics', `
      SELECT product_group_view.resource_name, metrics.conversions, metrics.cost_micros
      FROM product_group_view
      WHERE segments.date DURING LAST_30_DAYS
        AND ad_group_criterion.listing_group.type = 'UNIT'`);
    for (const r of shopping) add(str(r.product_group_view?.resource_name) && mapMetricKey(String(r.product_group_view.resource_name)), r);

    const pmax = await this.query(customerId, 'pmax node metrics', `
      SELECT asset_group_product_group_view.asset_group_listing_group_filter,
             asset_group_listing_group_filter.type, metrics.conversions, metrics.cost_micros
      FROM asset_group_product_group_view
      WHERE segments.date DURING LAST_30_DAYS`);
    for (const r of pmax) {
      const row = mapPmaxMetricRow(r);
      if (row) add(row.key, { metrics: { conversions: row.metrics.conversions, cost_micros: row.metrics.costMicros } });
    }

    return out;
  }
}
