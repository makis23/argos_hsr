// apps/server/src/modules/dev-tools/ab-testing/segmentOptions.ts
/**
 * Cascading Campaign / Landing page / Product group (+ enum availability) for AB filters.
 * Each list is scoped to the before-period date window and the OTHER active filters (AND).
 */
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { GoogleAuth } from 'google-auth-library';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import env from '../../../config/env';
import type { AbSegmentAxes, AbSegmentOptionLists } from '@argos/types';
import {
  GA4_CHANNEL_GROUP_VALUES,
  adsCampaignTypesForDeliverySplit,
  adsDeliverySplitsForCampaignTypes,
  adsProductGroupsAllowed,
  adsSearchPartnersForCampaignTypes,
  adsSearchPartnersForDelivery,
  axisCampaignTypes,
} from '@argos/types';
import { buildGa4Filter } from './service';
import { googleAdsTimeSeriesService } from './googleAdsTimeSeries';
import { log } from '../../../utils/log';

const OPTION_LIMIT = 400;
const OPTIONS_LOOKBACK_MONTHS = 12;

function makeGa4Auth(): GoogleAuth {
  if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
    throw new Error('GA4 API credentials are not configured on the server.');
  }
  return new GoogleAuth({
    credentials: {
      client_id: env.GA4_CLIENT_ID,
      client_secret: env.GA4_CLIENT_SECRET,
      refresh_token: env.GA4_REFRESH_TOKEN,
      type: 'authorized_user',
    },
    scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
  });
}

async function getGa4PropertyId(websiteId: string): Promise<string> {
  const [rows] = await argosPool.query<RowDataPacket[]>(
    `SELECT ga4 FROM websites WHERE id = ? LIMIT 1`,
    [websiteId],
  );
  const ga4 = rows[0]?.ga4 ? String(rows[0].ga4) : '';
  if (!ga4) throw new Error('No GA4 property configured for this website.');
  return ga4.replace(/^properties\//, '');
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Before-period window when treatment+lookback given; otherwise trailing months through today. */
function resolveOptionWindow(params: {
  lookbackMonths?: number;
  treatmentDate?: string;
  startDate?: string;
  endDate?: string;
}): { startDate: string; endDate: string } {
  if (params.startDate && params.endDate) {
    return { startDate: params.startDate, endDate: params.endDate };
  }
  const months = Math.max(1, Math.min(36, params.lookbackMonths || OPTIONS_LOOKBACK_MONTHS));
  if (params.treatmentDate) {
    const treat = new Date(params.treatmentDate);
    const end = new Date(treat);
    end.setDate(end.getDate() - 1);
    const start = new Date(end);
    start.setMonth(start.getMonth() - months);
    return { startDate: isoDate(start), endDate: isoDate(end) };
  }
  const end = new Date();
  const start = new Date(end);
  start.setMonth(start.getMonth() - months);
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

function isBlankDim(v: string): boolean {
  const t = v.trim();
  return (
    !t ||
    t === '(not set)' ||
    t === '(not provided)' ||
    t === '(none)' ||
    t === '(data not available)'
  );
}

function axesWithout(
  axes: AbSegmentAxes | null | undefined,
  keys: (keyof AbSegmentAxes)[],
): AbSegmentAxes | undefined {
  if (!axes) return undefined;
  const next: AbSegmentAxes = { ...axes };
  for (const k of keys) delete next[k];
  return next;
}

async function ga4DimensionValues(
  propertyId: string,
  dimension: string,
  startDate: string,
  endDate: string,
  metric = 'sessions',
  dimensionFilter?: object,
): Promise<{ value: string; label: string }[]> {
  const client = new BetaAnalyticsDataClient({ auth: makeGa4Auth() });
  try {
    const [response] = await client.runReport({
      property: `properties/${propertyId}`,
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: dimension }],
      metrics: [{ name: metric }],
      orderBys: [{ metric: { metricName: metric }, desc: true }],
      limit: OPTION_LIMIT,
      ...(dimensionFilter ?? {}),
    });

    const out: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const row of response.rows ?? []) {
      const raw = String(row.dimensionValues?.[0]?.value ?? '').trim();
      if (isBlankDim(raw) || seen.has(raw)) continue;
      seen.add(raw);
      out.push({ value: raw, label: raw });
    }
    log.info('AB segment-options', `GA4 ${dimension} property=${propertyId} rows=${response.rows?.length ?? 0} kept=${out.length}`);
    return out;
  } catch (e: unknown) {
    log.error('AB segment-options', `GA4 ${dimension} failed:`, e instanceof Error ? e.message : String(e));
    return [];
  }
}

function channelKeysForGroups(groups: Set<string>): string[] {
  const out: string[] = [];
  for (const [key, vals] of Object.entries(GA4_CHANNEL_GROUP_VALUES)) {
    if (vals.some((v) => groups.has(v))) out.push(key);
  }
  if (groups.has('Paid Search')) {
    out.push('google_search', 'bing_search');
  }
  return [...new Set(out)];
}

async function listGa4SegmentOptions(params: {
  websiteId: string;
  channelFilter?: string;
  segmentAxes?: AbSegmentAxes | null;
  startDate: string;
  endDate: string;
}): Promise<AbSegmentOptionLists> {
  const propertyId = await getGa4PropertyId(params.websiteId);
  const { startDate, endDate } = params;
  const axes = params.segmentAxes ?? undefined;
  const channel = params.channelFilter;

  const filterFor = (...omit: (keyof AbSegmentAxes)[]) =>
    // productGroup uses item dims — never mix into session-scoped option probes (GA4 rejects → []).
    buildGa4Filter(null, channel, axesWithout(axes, [...omit, 'productGroup']));

  const [
    campaignsA,
    campaignsB,
    landingA,
    landingB,
    categoriesRev,
    brandsRev,
    devices,
    nvr,
    channelGroups,
  ] = await Promise.all([
    ga4DimensionValues(
      propertyId,
      'sessionCampaignName',
      startDate,
      endDate,
      'sessions',
      filterFor('campaign'),
    ),
    ga4DimensionValues(
      propertyId,
      'sessionManualCampaignName',
      startDate,
      endDate,
      'sessions',
      filterFor('campaign'),
    ),
    ga4DimensionValues(
      propertyId,
      'landingPage',
      startDate,
      endDate,
      'sessions',
      filterFor('landingPage'),
    ),
    ga4DimensionValues(
      propertyId,
      'landingPagePlusQueryString',
      startDate,
      endDate,
      'sessions',
      filterFor('landingPage'),
    ),
    // Item-scoped dims cannot mix with session filters in one GA4 report — date window only.
    ga4DimensionValues(propertyId, 'itemCategory', startDate, endDate, 'itemRevenue'),
    ga4DimensionValues(propertyId, 'itemBrand', startDate, endDate, 'itemRevenue'),
    ga4DimensionValues(
      propertyId,
      'deviceCategory',
      startDate,
      endDate,
      'sessions',
      filterFor('device'),
    ),
    ga4DimensionValues(
      propertyId,
      'newVsReturning',
      startDate,
      endDate,
      'sessions',
      filterFor('newVsReturning'),
    ),
    ga4DimensionValues(
      propertyId,
      'sessionDefaultChannelGroup',
      startDate,
      endDate,
      'sessions',
      buildGa4Filter(null, undefined, axesWithout(axes, ['productGroup'])),
    ),
  ]);

  const campaignMap = new Map<string, string>();
  for (const c of [...campaignsA, ...campaignsB]) {
    if (!campaignMap.has(c.value)) campaignMap.set(c.value, c.label);
  }
  const landingMap = new Map<string, string>();
  for (const c of landingA) landingMap.set(c.value, c.label);
  if (landingMap.size < 20) {
    for (const c of landingB) {
      if (!landingMap.has(c.value)) landingMap.set(c.value, c.label);
    }
  }

  const productGroups: { value: string; label: string }[] = [];
  let categories = categoriesRev;
  let brands = brandsRev;
  // Some properties report purchases but little itemRevenue in the window — retry once.
  if (!categories.length && !brands.length) {
    const [cat2, brand2] = await Promise.all([
      ga4DimensionValues(propertyId, 'itemCategory', startDate, endDate, 'itemsPurchased'),
      ga4DimensionValues(propertyId, 'itemBrand', startDate, endDate, 'itemsPurchased'),
    ]);
    categories = cat2;
    brands = brand2;
  }
  for (const c of categories) {
    productGroups.push({ value: `category::${c.value}`, label: `Category: ${c.label}` });
  }
  for (const b of brands) {
    productGroups.push({ value: `brand::${b.value}`, label: `Brand: ${b.label}` });
  }

  const campaigns = [...campaignMap.entries()].map(([value, label]) => ({ value, label }));
  const landingPages = [...landingMap.entries()].map(([value, label]) => ({ value, label }));

  // Empty probe → undefined so the UI enables all cuts (same soft rule as Ads devices).
  const availableDevicesRaw = devices
    .map((d) => d.value.toLowerCase())
    .filter(
      (d): d is 'desktop' | 'mobile' | 'tablet' =>
        d === 'desktop' || d === 'mobile' || d === 'tablet',
    );
  const availableDevices = availableDevicesRaw.length ? availableDevicesRaw : undefined;

  const availableNewVsReturningRaw = nvr
    .map((d) => d.value.toLowerCase())
    .filter((d): d is 'new' | 'returning' => d === 'new' || d === 'returning');
  const availableNewVsReturning = availableNewVsReturningRaw.length
    ? availableNewVsReturningRaw
    : undefined;

  const groupSet = new Set(channelGroups.map((c) => c.value));
  const availableChannelValuesRaw = channelKeysForGroups(groupSet);
  const availableChannelValues = availableChannelValuesRaw.length
    ? availableChannelValuesRaw
    : undefined;

  const warnings: string[] = [];
  if (!campaigns.length) warnings.push('No campaigns match the current filters/date window.');
  if (!landingPages.length)
    warnings.push('No landing pages match the current filters/date window.');
  if (!productGroups.length) {
    warnings.push(
      'No GA4 item category/brand values in the date window (ecommerce item reports). Product group stays empty until the property has item data.',
    );
  }

  return {
    dataSource: 'ga4',
    campaigns,
    landingPages,
    productGroups,
    window: { startDate, endDate },
    warning: warnings.length ? warnings.join(' ') : undefined,
    availableDevices,
    availableNewVsReturning,
    availableChannelValues,
  };
}

async function listAdsSegmentOptions(params: {
  websiteId: string;
  segmentAxes?: AbSegmentAxes | null;
  startDate: string;
  endDate: string;
  deliverySegment?: string;
}): Promise<AbSegmentOptionLists> {
  const { startDate, endDate } = params;
  const customerIds = await googleAdsTimeSeriesService.getCustomerIds(params.websiteId);
  if (!customerIds.length) {
    return {
      dataSource: 'google_ads',
      campaigns: [],
      landingPages: [],
      productGroups: [],
      window: { startDate, endDate },
      warning: 'No Google Ads accounts linked to this website.',
    };
  }

  const campaignMap = new Map<string, string>();
  const productMap = new Map<string, string>();
  const channelTypes = new Set<string>();
  const devices = new Set<'desktop' | 'mobile' | 'tablet'>();
  const networks = new Set<'SEARCH' | 'SEARCH_PARTNERS'>();
  const brandBuckets = new Set<'brand' | 'non_brand'>();
  let hasProductDelivery = false;
  let hasSearchNetwork = false;
  let facetImpressionRows = 0;

  for (const cid of customerIds) {
    try {
      const listed = await googleAdsTimeSeriesService.listSegmentFilterOptions(
        cid,
        startDate,
        endDate,
        params.segmentAxes,
      );
      log.info('AB segment-options', `Ads cid=${cid} campaigns=${listed.campaigns.length} products=${listed.productGroups.length} devices=${listed.devices.length} nets=${listed.networks.length}`);
      for (const c of listed.campaigns) {
        if (!campaignMap.has(c.value)) campaignMap.set(c.value, c.label);
      }
      for (const p of listed.productGroups) {
        if (!productMap.has(p.value)) productMap.set(p.value, p.label);
      }
      for (const t of listed.campaignTypes ?? []) channelTypes.add(t);
      for (const d of listed.devices ?? []) devices.add(d);
      for (const n of listed.networks ?? []) networks.add(n);
      for (const b of listed.brandBuckets ?? []) brandBuckets.add(b);
      if (listed.hasProductDelivery) hasProductDelivery = true;
      if (listed.hasSearchNetwork) hasSearchNetwork = true;
      facetImpressionRows += listed.facetImpressionRows ?? 0;
    } catch (e: unknown) {
      log.error('AB segment-options', `Ads list failed for ${cid}:`, e instanceof Error ? e.message : String(e));
    }
  }

  const campaigns = [...campaignMap.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const campaignTypes = axisCampaignTypes(params.segmentAxes?.adsCampaignType);
  const deliveryRaw = params.deliverySegment || 'whole_account';
  const deliveryKey =
    deliveryRaw === 'sitewide' || deliveryRaw === 'all' ? 'whole_account' : deliveryRaw;

  const productGroupsRaw = [...productMap.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const productGroups = adsProductGroupsAllowed(campaignTypes, deliveryKey) ? productGroupsRaw : [];

  const typeMap: Record<string, Exclude<import('@argos/types').AdsCampaignType, 'all'>> = {
    SEARCH: 'search',
    SHOPPING: 'shopping',
    PERFORMANCE_MAX: 'performance_max',
    DEMAND_GEN: 'demand_gen',
    DISPLAY: 'display',
  };

  // Presence ∩ campaign-type compatibility (Shopping × Search-text is impossible).
  const searchCapableType =
    !campaignTypes.length || campaignTypes.some((t) => t === 'search' || t === 'performance_max');
  // Empty network set = inconclusive probe (API miss / parse miss). Do not lock Search-network cuts.
  const networkProbeInconclusive = networks.size === 0;
  const softEnableSearchNetworkCuts = searchCapableType && networkProbeInconclusive;

  const deliveryAllowedByType = new Set(adsDeliverySplitsForCampaignTypes(campaignTypes));
  const availableAdsDeliverySplits = ['whole_account', 'product', 'non_product_search'].filter(
    (d) => {
      if (!deliveryAllowedByType.has(d)) return false;
      if (d === 'whole_account') return true;
      // Shopping / PMax imply product-data inventory even if the shopping_performance probe is thin.
      if (d === 'product') {
        return (
          hasProductDelivery ||
          !campaignTypes.length ||
          campaignTypes.some((t) => t === 'shopping' || t === 'performance_max')
        );
      }
      if (d === 'non_product_search') {
        return hasSearchNetwork || softEnableSearchNetworkCuts;
      }
      return false;
    },
  );

  // Presence ∩ delivery compatibility (Search-text delivery cannot keep Shopping selected).
  const typesAllowedByDelivery = new Set(adsCampaignTypesForDeliverySplit(deliveryKey));
  const availableAdsCampaignTypes = [...channelTypes]
    .map((t) => typeMap[t])
    .filter((t): t is NonNullable<typeof t> => !!t)
    .filter((t) => typesAllowedByDelivery.has(t) || typesAllowedByDelivery.has('all'));

  const availableBrand = [...brandBuckets];

  // Search Partners: intersection across selected types + delivery.
  // Presence gate: only disable a cut when we positively saw Search-network traffic and that
  // cut's network was absent. Empty network probes on Search/PMax (API miss) must not lock the UI.
  const partnersCompat = new Set(
    adsSearchPartnersForCampaignTypes(campaignTypes).filter((p) =>
      adsSearchPartnersForDelivery(deliveryKey).includes(p),
    ),
  );
  const availableAdsSearchPartners: import('@argos/types').AdsSearchPartners[] = [];
  if (partnersCompat.has('include')) availableAdsSearchPartners.push('include');
  if (partnersCompat.has('search_only')) {
    if (networks.has('SEARCH') || softEnableSearchNetworkCuts) {
      availableAdsSearchPartners.push('search_only');
    }
  }
  if (partnersCompat.has('partners_only')) {
    if (networks.has('SEARCH_PARTNERS') || softEnableSearchNetworkCuts) {
      availableAdsSearchPartners.push('partners_only');
    }
  }

  // Devices: only gate when we parsed at least one device. Empty parse → leave undefined (UI enables all).
  const availableDevices = devices.size > 0 ? [...devices] : undefined;

  const warnings: string[] = [];
  if (!campaigns.length) warnings.push('No campaigns match the current Ads filters/date window.');
  if (!productGroups.length) {
    if (!adsProductGroupsAllowed(campaignTypes, deliveryKey)) {
      warnings.push(
        'Product brand/type needs Shopping or Performance Max (or All) and All Ads / product-data delivery.',
      );
    } else {
      warnings.push('No product brand/type values match the current filters.');
    }
  }
  if (softEnableSearchNetworkCuts && facetImpressionRows > 0) {
    log.info('AB segment-options', `Ads soft-enabled Search-network cuts (facet rows=${facetImpressionRows}, networks empty)`);
  }

  return {
    dataSource: 'google_ads',
    campaigns,
    landingPages: [],
    productGroups,
    window: { startDate, endDate },
    warning: warnings.length ? warnings.join(' ') : undefined,
    availableDevices,
    availableAdsCampaignTypes: availableAdsCampaignTypes.length
      ? availableAdsCampaignTypes
      : undefined,
    availableAdsSearchPartners: availableAdsSearchPartners.length
      ? availableAdsSearchPartners
      : undefined,
    availableBrand: availableBrand.length ? availableBrand : undefined,
    availableAdsDeliverySplits,
  };
}

export async function listSegmentOptions(params: {
  websiteId: string;
  dataSource?: string;
  lookbackMonths?: number;
  treatmentDate?: string;
  startDate?: string;
  endDate?: string;
  channelFilter?: string;
  segmentAxes?: AbSegmentAxes | null;
  googleAdsSegment?: string;
}): Promise<AbSegmentOptionLists> {
  const window = resolveOptionWindow(params);
  const ds = params.dataSource === 'google_ads' ? 'google_ads' : 'ga4';
  if (ds === 'google_ads') {
    return listAdsSegmentOptions({
      websiteId: params.websiteId,
      segmentAxes: params.segmentAxes,
      startDate: window.startDate,
      endDate: window.endDate,
      deliverySegment: params.googleAdsSegment,
    });
  }
  return listGa4SegmentOptions({
    websiteId: params.websiteId,
    channelFilter: params.channelFilter,
    segmentAxes: params.segmentAxes,
    startDate: window.startDate,
    endDate: window.endDate,
  });
}
