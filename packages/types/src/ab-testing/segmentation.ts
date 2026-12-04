// packages/types/src/ab-testing/segmentation.ts
/**
 * AB Testing segmentation filters (GA4 12 + Ads 10).
 * Display names shared across platforms where the cut is the same idea.
 */

export type SegmentDevice = 'all' | 'desktop' | 'mobile' | 'tablet';
export type SegmentNewVsReturning = 'all' | 'new' | 'returning';
export type SegmentBrand = 'all' | 'brand' | 'non_brand';

/** Ads campaign type scope (not delivery cut). */
export type AdsCampaignType =
  | 'all'
  | 'search'
  | 'shopping'
  | 'performance_max'
  | 'demand_gen'
  | 'display';

/** Search Partners cut on Ads Search. */
export type AdsSearchPartners = 'include' | 'search_only' | 'partners_only';

export type AdsConversionActionScope = 'all' | 'purchases';

/** Extra axes beyond the primary channel / delivery / campaign-type menu. */
export interface AbSegmentAxes {
  device?: SegmentDevice;
  newVsReturning?: SegmentNewVsReturning;
  /**
   * GA4 landing page(s) — exact dropdown value(s).
   * Multiple values = OR within this axis. Accepts a legacy single string.
   */
  landingPage?: string | string[];
  /**
   * Campaign name(s) — exact dropdown value(s).
   * Multiple values = OR within this axis. Accepts a legacy single string.
   */
  campaign?: string | string[];
  /**
   * Product group(s): dropdown value(s) (`category::X` / `brand::Y` / `type::Z` / raw).
   * Multiple values = OR within this axis. Accepts a legacy single string.
   */
  productGroup?: string | string[];
  brand?: SegmentBrand;
  /**
   * Ads campaign type(s) — OR within this axis.
   * Empty / `'all'` / omitted = no type filter. Accepts a legacy single string.
   */
  adsCampaignType?: AdsCampaignType | AdsCampaignType[];
  adsSearchPartners?: AdsSearchPartners;
  adsConversionAction?: AdsConversionActionScope;
}

/** Normalize a single-or-multi axis field to a clean string list. */
export function axisValueList(v?: string | string[] | null): string[] {
  if (v == null) return [];
  const raw = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const t = String(item ?? '').trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

const CONCRETE_ADS_CAMPAIGN_TYPES: Exclude<AdsCampaignType, 'all'>[] = [
  'search',
  'shopping',
  'performance_max',
  'demand_gen',
  'display',
];

/**
 * Concrete campaign types selected on the axis (excludes `'all'`).
 * Empty list = no type filter (All Ads).
 */
export function axisCampaignTypes(
  v?: AdsCampaignType | AdsCampaignType[] | null,
): Exclude<AdsCampaignType, 'all'>[] {
  const raw = axisValueList(v as string | string[] | null | undefined);
  const out: Exclude<AdsCampaignType, 'all'>[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (item === 'all') continue;
    if (!(CONCRETE_ADS_CAMPAIGN_TYPES as string[]).includes(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item as Exclude<AdsCampaignType, 'all'>);
  }
  return out;
}

/** Intersect string lists; empty input lists are skipped. If none remain, return `fallback`. */
function intersectStringLists(lists: string[][], fallback: string[]): string[] {
  const usable = lists.filter((l) => l.length > 0);
  if (!usable.length) return [...fallback];
  let acc = new Set(usable[0]);
  for (let i = 1; i < usable.length; i++) {
    const next = new Set(usable[i]);
    acc = new Set([...acc].filter((x) => next.has(x)));
  }
  return [...acc];
}

export type AbSegmentOption = { value: string; label: string };

/** Payload for Campaign / Landing page / Product group dropdowns. */
export interface AbSegmentOptionLists {
  dataSource: 'ga4' | 'google_ads';
  campaigns: AbSegmentOption[];
  landingPages: AbSegmentOption[];
  productGroups: AbSegmentOption[];
  window: { startDate: string; endDate: string };
  warning?: string;
  /**
   * Values that still have traffic under the other active filters + date window.
   * UI should refuse / disable choices not in these lists (always allow "all" / include where noted).
   */
  availableDevices?: Exclude<SegmentDevice, 'all'>[];
  availableNewVsReturning?: Exclude<SegmentNewVsReturning, 'all'>[];
  /** GA4 channel option values (e.g. paid_search) with data; sitewide always allowed. */
  availableChannelValues?: string[];
  /** Ads campaign-type option values with data; "all" always allowed. */
  availableAdsCampaignTypes?: Exclude<AdsCampaignType, 'all'>[];
  /** Ads Search Partners button values with data (`include` / `search_only` / `partners_only`). */
  availableAdsSearchPartners?: AdsSearchPartners[];
  /** Brand / non-brand buckets present in campaign names under the current cut. */
  availableBrand?: Exclude<SegmentBrand, 'all'>[];
  /** Delivery-cut button values with data (`whole_account` always; plus product / non_product_search). */
  availableAdsDeliverySplits?: string[];
}

export type Ga4ChannelOption = {
  value: string;
  label: string;
  group?: string;
};

/**
 * GA4 primary channel menu (sessionDefaultChannelGroup).
 * Google vs Bing stay source/medium cuts under "Under Paid Search".
 */
export const GA4_CHANNEL_SEGMENT_OPTIONS: Ga4ChannelOption[] = [
  { value: 'sitewide', label: 'All store traffic' },
  { value: 'paid_search', label: 'Paid Search', group: 'Channel' },
  { value: 'paid_shopping', label: 'Paid Shopping', group: 'Channel' },
  { value: 'cross_network', label: 'Cross-network', group: 'Channel' },
  { value: 'email', label: 'Email', group: 'Channel' },
  { value: 'direct', label: 'Direct', group: 'Channel' },
  { value: 'organic_search', label: 'Organic Search', group: 'Channel' },
  { value: 'organic_shopping', label: 'Organic Shopping', group: 'Channel' },
  { value: 'paid_social', label: 'Paid Social', group: 'Channel' },
  { value: 'unassigned', label: 'Unassigned', group: 'Channel' },
  { value: 'referral', label: 'Referral', group: 'More…' },
  { value: 'organic_social', label: 'Organic Social', group: 'More…' },
  { value: 'display', label: 'Display', group: 'More…' },
  { value: 'sms', label: 'SMS', group: 'More…' },
  { value: 'google_search', label: 'Google (google / cpc)', group: 'Under Paid Search' },
  { value: 'bing_search', label: 'Bing (bing / cpc)', group: 'Under Paid Search' },
];

export const SEGMENT_DEVICE_OPTIONS: { value: SegmentDevice; label: string }[] = [
  { value: 'all', label: 'All devices' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'tablet', label: 'Tablet' },
];

export const SEGMENT_NEW_VS_RETURNING_OPTIONS: {
  value: SegmentNewVsReturning;
  label: string;
}[] = [
  { value: 'all', label: 'All users' },
  { value: 'new', label: 'New' },
  { value: 'returning', label: 'Returning' },
];

export const SEGMENT_BRAND_OPTIONS: { value: SegmentBrand; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'brand', label: 'Brand' },
  { value: 'non_brand', label: 'Non-brand' },
];

export const ADS_CAMPAIGN_TYPE_OPTIONS: {
  value: AdsCampaignType;
  label: string;
  group?: string;
}[] = [
  { value: 'all', label: 'All Ads' },
  { value: 'search', label: 'Search', group: 'Campaign type' },
  { value: 'shopping', label: 'Shopping', group: 'Campaign type' },
  { value: 'performance_max', label: 'Performance Max', group: 'Campaign type' },
  { value: 'demand_gen', label: 'Demand Gen', group: 'More…' },
  { value: 'display', label: 'Display', group: 'More…' },
];

export const ADS_DELIVERY_SPLIT_OPTIONS: { value: string; label: string }[] = [
  { value: 'whole_account', label: 'All Ads' },
  { value: 'product', label: 'Ads using product data' },
  { value: 'non_product_search', label: 'Search text ads (no products)' },
];

export const ADS_SEARCH_PARTNERS_OPTIONS: { value: AdsSearchPartners; label: string }[] = [
  { value: 'include', label: 'Search + Partners' },
  { value: 'search_only', label: 'Search only' },
  { value: 'partners_only', label: 'Search Partners only' },
];

export const ADS_CONVERSION_ACTION_OPTIONS: {
  value: AdsConversionActionScope;
  label: string;
}[] = [
  { value: 'all', label: 'All conversions' },
  { value: 'purchases', label: 'Purchases only' },
];

/** Map AdsCampaignType → Google Ads advertising_channel_type enum. */
export const ADS_CAMPAIGN_TYPE_GAQL: Record<Exclude<AdsCampaignType, 'all'>, string> = {
  search: 'SEARCH',
  shopping: 'SHOPPING',
  performance_max: 'PERFORMANCE_MAX',
  demand_gen: 'DEMAND_GEN',
  display: 'DISPLAY',
};

/**
 * Delivery cuts that can coexist with a campaign-type scope.
 * Shopping has no “Search text without products” inventory; Demand Gen / Display
 * are not Search-network delivery cuts.
 */
export function adsDeliverySplitsForCampaignType(campaignType?: AdsCampaignType | null): string[] {
  const t = campaignType || 'all';
  if (t === 'shopping') return ['whole_account', 'product'];
  if (t === 'search') return ['whole_account', 'non_product_search'];
  if (t === 'demand_gen' || t === 'display') return ['whole_account'];
  // all / performance_max — any delivery cut may apply
  return ['whole_account', 'product', 'non_product_search'];
}

/**
 * Delivery cuts allowed for a multi type selection = intersection across types.
 * Empty types (All Ads) → full delivery menu.
 */
export function adsDeliverySplitsForCampaignTypes(
  types?: AdsCampaignType | AdsCampaignType[] | null,
): string[] {
  const selected = axisCampaignTypes(types);
  if (!selected.length) return adsDeliverySplitsForCampaignType('all');
  return intersectStringLists(
    selected.map((t) => adsDeliverySplitsForCampaignType(t)),
    adsDeliverySplitsForCampaignType('all'),
  );
}

/** Campaign types that can coexist with a delivery cut (geo uses sitewide≈all). */
export function adsCampaignTypesForDeliverySplit(
  delivery?: string | null,
): Array<Exclude<AdsCampaignType, 'all'> | 'all'> {
  const d = delivery || 'whole_account';
  if (d === 'sitewide' || d === 'whole_account' || d === 'all') {
    return ['all', 'search', 'shopping', 'performance_max', 'demand_gen', 'display'];
  }
  if (d === 'product') {
    return ['all', 'shopping', 'performance_max'];
  }
  if (d === 'non_product_search') {
    return ['all', 'search', 'performance_max'];
  }
  return ['all', 'search', 'shopping', 'performance_max', 'demand_gen', 'display'];
}

export function isAdsCampaignTypeDeliveryCompatible(
  campaignType?: AdsCampaignType | AdsCampaignType[] | null,
  delivery?: string | null,
): boolean {
  let d = delivery || 'whole_account';
  if (d === 'sitewide' || d === 'all') d = 'whole_account';
  return adsDeliverySplitsForCampaignTypes(campaignType).includes(d);
}

/**
 * Search Partners is a Search-network cut. Shopping / Demand Gen / Display have no
 * SEARCH / SEARCH_PARTNERS inventory in the usual sense — only "include" (no filter).
 */
export function adsSearchPartnersForCampaignType(
  campaignType?: AdsCampaignType | null,
): AdsSearchPartners[] {
  const t = campaignType || 'all';
  if (t === 'shopping' || t === 'demand_gen' || t === 'display') return ['include'];
  return ['include', 'search_only', 'partners_only'];
}

/** Search Partners cuts allowed for multi type = intersection across types. */
export function adsSearchPartnersForCampaignTypes(
  types?: AdsCampaignType | AdsCampaignType[] | null,
): AdsSearchPartners[] {
  const selected = axisCampaignTypes(types);
  if (!selected.length) return adsSearchPartnersForCampaignType('all');
  return intersectStringLists(
    selected.map((t) => adsSearchPartnersForCampaignType(t)),
    adsSearchPartnersForCampaignType('all'),
  ) as AdsSearchPartners[];
}

/** Product-data delivery is shopping_performance (not Search Partners text). */
export function adsSearchPartnersForDelivery(delivery?: string | null): AdsSearchPartners[] {
  let d = delivery || 'whole_account';
  if (d === 'sitewide' || d === 'all') d = 'whole_account';
  if (d === 'product') return ['include'];
  return ['include', 'search_only', 'partners_only'];
}

export function isAdsSearchPartnersCompatible(
  partners?: AdsSearchPartners | null,
  campaignType?: AdsCampaignType | AdsCampaignType[] | null,
  delivery?: string | null,
): boolean {
  const p = partners || 'include';
  if (p === 'include') return true;
  return (
    adsSearchPartnersForCampaignTypes(campaignType).includes(p) &&
    adsSearchPartnersForDelivery(delivery).includes(p)
  );
}

/** Product brand/type lists are empty under Search-text delivery. */
export function adsProductGroupsAllowedForDelivery(delivery?: string | null): boolean {
  let d = delivery || 'whole_account';
  if (d === 'sitewide' || d === 'all') d = 'whole_account';
  return d !== 'non_product_search';
}

/**
 * Product attrs come from shopping_performance_view (Shopping + PMax product).
 * Search / Demand Gen / Display campaign-type scopes return empty product lists.
 */
export function adsProductGroupsAllowedForCampaignType(
  campaignType?: AdsCampaignType | null,
): boolean {
  const t = campaignType || 'all';
  return t === 'all' || t === 'shopping' || t === 'performance_max';
}

/**
 * Product groups for a multi type selection: allowed when no types (All) or
 * any selected type is Shopping / Performance Max.
 */
export function adsProductGroupsAllowedForCampaignTypes(
  types?: AdsCampaignType | AdsCampaignType[] | null,
): boolean {
  const selected = axisCampaignTypes(types);
  if (!selected.length) return true;
  return selected.some((t) => adsProductGroupsAllowedForCampaignType(t));
}

export function adsProductGroupsAllowed(
  campaignType?: AdsCampaignType | AdsCampaignType[] | null,
  delivery?: string | null,
): boolean {
  return (
    adsProductGroupsAllowedForDelivery(delivery) &&
    adsProductGroupsAllowedForCampaignTypes(campaignType)
  );
}

/** Map channelFilter key → GA4 sessionDefaultChannelGroup value(s). */
export const GA4_CHANNEL_GROUP_VALUES: Record<string, string[]> = {
  paid_search: ['Paid Search'],
  paid_shopping: ['Paid Shopping'],
  cross_network: ['Cross-network'],
  email: ['Email'],
  direct: ['Direct'],
  organic_search: ['Organic Search'],
  organic_shopping: ['Organic Shopping'],
  paid_social: ['Paid Social'],
  unassigned: ['Unassigned'],
  referral: ['Referral'],
  organic_social: ['Organic Social'],
  display: ['Display'],
  sms: ['SMS'],
  // legacy
  all_paid_search: ['Paid Search', 'Paid Shopping', 'Cross-network'],
  all_search: ['Organic Search', 'Paid Search'],
};
