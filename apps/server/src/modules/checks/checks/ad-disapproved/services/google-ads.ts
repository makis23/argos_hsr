// apps/server/src/modules/checks/checks/ad-disapproved/services/google-ads.ts
//
// The GAQL reads this check makes per account: the two surfaces (every live ad, every live
// Performance Max asset) and the per-item metrics over a window. Every failure throws, and the
// check decides what a failure means for the run; NO_DATA_TO_DISPLAY reads as empty.

import { enums } from 'google-ads-api';
import type { AdDisapprovedItem, AdDisapprovedMetrics, AdDisapprovedTopic } from '@argos/types';
import { asError, describeGoogleAdsError, googleAdsCustomer } from '../../../services/google-ads';

/** The policy fields both surfaces carry. */
interface PolicySummary {
  approval_status?: unknown;
  review_status?: unknown;
  policy_topic_entries?: Array<{ topic?: string | null; type?: unknown }> | null;
}

/** The GAQL fields this file reads (ids and metrics may arrive as strings or Long-like values). */
interface Row {
  label?: { resource_name?: string | null; name?: string | null };
  campaign?: { id?: unknown; name?: string | null; labels?: string[] | null };
  ad_group?: { id?: unknown; name?: string | null };
  ad_group_ad?: { resource_name?: string | null; ad?: { id?: unknown; type?: unknown }; policy_summary?: PolicySummary };
  asset_group?: { id?: unknown; name?: string | null };
  asset_group_asset?: { resource_name?: string | null; field_type?: unknown; policy_summary?: PolicySummary };
  asset?: { id?: unknown };
  metrics?: { impressions?: unknown; conversions?: unknown; conversions_value?: unknown };
}

// Shopping ads carry no policy data (spec, Exclusions).
const SHOPPING_AD_TYPES = new Set<number>([
  enums.AdType.SHOPPING_PRODUCT_AD,
  enums.AdType.SHOPPING_SMART_AD,
  enums.AdType.SHOPPING_COMPARISON_LISTING_AD,
]);
const SITE_PREFIX = 'site_';
const CHUNK = 500;

async function query(customerId: string, gaql: string, what: string): Promise<Row[]> {
  try {
    return (await googleAdsCustomer(customerId).query(gaql)) as unknown as Row[];
  } catch (error) {
    if (describeGoogleAdsError(error).includes('NO_DATA_TO_DISPLAY')) return [];
    throw asError(error, `${what} query failed for ${customerId}`);
  }
}

const enumName = (map: object, value: number) => (map as Record<number, string>)[value] ?? `UNRECOGNISED_${value}`;

function topics(summary: PolicySummary | undefined): AdDisapprovedTopic[] {
  return (summary?.policy_topic_entries ?? [])
    .filter((entry) => entry?.topic)
    .map((entry) => ({ topic: String(entry.topic), type: enumName(enums.PolicyTopicEntryType, Number(entry.type)) }));
}

/** label resource name → website id, for site_<id> labels only. */
export async function siteLabels(customerId: string): Promise<Map<string, number>> {
  const rows = await query(customerId, 'SELECT label.resource_name, label.name FROM label', 'Label');
  const labels = new Map<string, number>();
  for (const row of rows) {
    const name = row.label?.name ?? '';
    const websiteId = Number(name.slice(SITE_PREFIX.length));
    if (row.label?.resource_name && name.startsWith(SITE_PREFIX) && Number.isInteger(websiteId)) {
      labels.set(row.label.resource_name, websiteId);
    }
  }
  return labels;
}

const siteOf = (row: Row, labels: Map<string, number>) =>
  (row.campaign?.labels ?? []).map((l) => labels.get(l)).find((id) => id !== undefined) ?? null;

/** Every enabled, non-Shopping ad in an enabled ad group of an enabled campaign. */
export async function liveAds(customerId: string, labels: Map<string, number>): Promise<AdDisapprovedItem[]> {
  const rows = await query(
    customerId,
    `SELECT ad_group_ad.resource_name, ad_group_ad.ad.id, ad_group_ad.ad.type,
            ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status,
            ad_group_ad.policy_summary.policy_topic_entries,
            ad_group.id, ad_group.name, campaign.id, campaign.name, campaign.labels
       FROM ad_group_ad
      WHERE ad_group_ad.status = 'ENABLED'
        AND ad_group.status = 'ENABLED'
        AND campaign.status = 'ENABLED'`,
    'Ad surface',
  );
  return rows
    .filter((row) => row.ad_group_ad?.resource_name && !SHOPPING_AD_TYPES.has(Number(row.ad_group_ad.ad?.type)))
    .map((row) => {
      const ad = row.ad_group_ad!;
      return {
        kind: 'ad' as const,
        resourceName: String(ad.resource_name),
        itemId: String(ad.ad?.id ?? ''),
        itemType: enumName(enums.AdType, Number(ad.ad?.type)),
        campaignId: String(row.campaign?.id ?? ''),
        campaignName: String(row.campaign?.name ?? ''),
        siteLabelWebsiteId: siteOf(row, labels),
        groupId: String(row.ad_group?.id ?? ''),
        groupName: String(row.ad_group?.name ?? ''),
        approvalStatus: Number(ad.policy_summary?.approval_status ?? enums.PolicyApprovalStatus.UNSPECIFIED),
        reviewStatus: Number(ad.policy_summary?.review_status ?? enums.PolicyReviewStatus.UNSPECIFIED),
        topics: topics(ad.policy_summary),
      };
    });
}

/** Every enabled asset in an enabled asset group of an enabled (Performance Max) campaign. */
export async function liveAssets(customerId: string, labels: Map<string, number>): Promise<AdDisapprovedItem[]> {
  const rows = await query(
    customerId,
    `SELECT asset_group_asset.resource_name, asset_group_asset.field_type,
            asset_group_asset.policy_summary.approval_status, asset_group_asset.policy_summary.review_status,
            asset_group_asset.policy_summary.policy_topic_entries,
            asset.id, asset_group.id, asset_group.name, campaign.id, campaign.name, campaign.labels
       FROM asset_group_asset
      WHERE asset_group_asset.status = 'ENABLED'
        AND asset_group.status = 'ENABLED'
        AND campaign.status = 'ENABLED'`,
    'Asset surface',
  );
  return rows
    .filter((row) => row.asset_group_asset?.resource_name)
    .map((row) => {
      const link = row.asset_group_asset!;
      return {
        kind: 'asset' as const,
        resourceName: String(link.resource_name),
        itemId: String(row.asset?.id ?? ''),
        itemType: enumName(enums.AssetFieldType, Number(link.field_type)),
        campaignId: String(row.campaign?.id ?? ''),
        campaignName: String(row.campaign?.name ?? ''),
        siteLabelWebsiteId: siteOf(row, labels),
        groupId: String(row.asset_group?.id ?? ''),
        groupName: String(row.asset_group?.name ?? ''),
        approvalStatus: Number(link.policy_summary?.approval_status ?? enums.PolicyApprovalStatus.UNSPECIFIED),
        reviewStatus: Number(link.policy_summary?.review_status ?? enums.PolicyReviewStatus.UNSPECIFIED),
        topics: topics(link.policy_summary),
      };
    });
}

/**
 * Impressions, conversions and conversion value per resource name, from `from` to `to`
 * ('YYYY-MM-DD', inclusive). An item with no rows in the window is absent from the map.
 */
export async function itemMetrics(
  customerId: string,
  kind: 'ad' | 'asset',
  resourceNames: string[],
  from: string,
  to: string,
): Promise<Map<string, AdDisapprovedMetrics>> {
  const resource = kind === 'ad' ? 'ad_group_ad' : 'asset_group_asset';
  const metrics = new Map<string, AdDisapprovedMetrics>();
  for (let i = 0; i < resourceNames.length; i += CHUNK) {
    // Resource names come from the API, never from user input.
    const names = resourceNames.slice(i, i + CHUNK).map((n) => `'${n}'`).join(', ');
    const rows = await query(
      customerId,
      `SELECT ${resource}.resource_name, metrics.impressions, metrics.conversions, metrics.conversions_value
         FROM ${resource}
        WHERE ${resource}.resource_name IN (${names})
          AND segments.date BETWEEN '${from}' AND '${to}'`,
      `${kind === 'ad' ? 'Ad' : 'Asset'} metrics`,
    );
    for (const row of rows) {
      const name = row[resource]?.resource_name;
      if (!name) continue;
      const sum = metrics.get(name) ?? { impressions: 0, conversions: 0, conversionValue: 0 };
      sum.impressions += Number(row.metrics?.impressions ?? 0);
      sum.conversions += Number(row.metrics?.conversions ?? 0);
      sum.conversionValue += Number(row.metrics?.conversions_value ?? 0);
      metrics.set(name, sum);
    }
  }
  return metrics;
}
