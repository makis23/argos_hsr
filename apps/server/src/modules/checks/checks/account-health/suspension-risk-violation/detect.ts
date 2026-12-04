// apps/server/src/modules/checks/checks/account-health/suspension-risk-violation/detect.ts
//
// The five surface queries, the live filter, counts and severity (spec, Calculation Steps 5–9).
// Every surface reads every approval status except APPROVED, with live structure filtered in the
// query; GAQL needs each status field used in WHERE to be selected too. For the three
// linked-asset surfaces policy lives on the asset, not the link (customer_asset.policy_summary
// is rejected with INVALID_ARGUMENT).

import { enums } from 'google-ads-api';
import type {
  SuspensionRiskItem,
  SuspensionRiskPayload,
  SuspensionRiskSample,
  SuspensionRiskSurface,
  IssueSeverity,
} from '@argos/types';
import { describeGoogleAdsError, googleAdsCustomer } from '../../../services/google-ads';
import { LISTED_TOPICS, topicLabel } from './topics';

/** The GAQL fields this file reads. Enums arrive as numbers, ids as numbers or strings. */
interface PolicySummary {
  approval_status?: unknown;
  policy_topic_entries?: Array<{ topic?: string | null; type?: unknown }> | null;
}
interface Row {
  campaign?: { id?: unknown; name?: string | null };
  ad_group?: { id?: unknown; name?: string | null };
  asset_group?: { id?: unknown; name?: string | null };
  ad_group_ad?: { ad?: { id?: unknown }; policy_summary?: PolicySummary | null };
  asset_group_asset?: { resource_name?: string | null; policy_summary?: PolicySummary | null };
  customer_asset?: { resource_name?: string | null };
  campaign_asset?: { resource_name?: string | null };
  ad_group_asset?: { resource_name?: string | null };
  asset?: { policy_summary?: PolicySummary | null };
  label?: { name?: string | null };
}

interface Surface {
  surface: SuspensionRiskSurface;
  gaql: string;
  item(row: Row): Omit<SuspensionRiskItem, 'surface' | 'approvalStatus' | 'topics'> & { policy?: PolicySummary | null };
}

const NOT_APPROVED = (field: string) => `${field}.policy_summary.approval_status != 'APPROVED'`;

const str = (value: unknown) => (value === undefined || value === null || value === '' ? null : String(value));

export const SURFACES: Surface[] = [
  {
    surface: 'ad',
    gaql: `
      SELECT ad_group_ad.ad.id, ad_group_ad.ad_group, ad_group_ad.status,
             ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.policy_topic_entries,
             ad_group.id, ad_group.name, ad_group.status, campaign.id, campaign.name, campaign.status
        FROM ad_group_ad
       WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'
         AND ${NOT_APPROVED('ad_group_ad')}`,
    item: (row) => ({
      itemId: String(row.ad_group_ad?.ad?.id ?? ''),
      campaignId: str(row.campaign?.id),
      campaignName: str(row.campaign?.name),
      groupName: str(row.ad_group?.name),
      policy: row.ad_group_ad?.policy_summary,
    }),
  },
  {
    surface: 'pmax_asset',
    gaql: `
      SELECT asset_group_asset.resource_name, asset_group_asset.status, asset_group_asset.field_type,
             asset_group_asset.policy_summary.approval_status, asset_group_asset.policy_summary.policy_topic_entries,
             asset_group.id, asset_group.name, asset_group.status, campaign.id, campaign.name, campaign.status
        FROM asset_group_asset
       WHERE asset_group_asset.status = 'ENABLED' AND asset_group.status = 'ENABLED' AND campaign.status = 'ENABLED'
         AND ${NOT_APPROVED('asset_group_asset')}`,
    item: (row) => ({
      itemId: String(row.asset_group_asset?.resource_name ?? ''),
      campaignId: str(row.campaign?.id),
      campaignName: str(row.campaign?.name),
      groupName: str(row.asset_group?.name),
      policy: row.asset_group_asset?.policy_summary,
    }),
  },
  {
    surface: 'account_asset',
    gaql: `
      SELECT customer_asset.resource_name, customer_asset.status, customer_asset.field_type,
             asset.id, asset.policy_summary.approval_status, asset.policy_summary.policy_topic_entries
        FROM customer_asset
       WHERE customer_asset.status = 'ENABLED'
         AND ${NOT_APPROVED('asset')}`,
    item: (row) => ({
      itemId: String(row.customer_asset?.resource_name ?? ''),
      campaignId: null,
      campaignName: null,
      groupName: null,
      policy: row.asset?.policy_summary,
    }),
  },
  {
    surface: 'campaign_asset',
    gaql: `
      SELECT campaign_asset.resource_name, campaign_asset.status, campaign_asset.field_type,
             asset.id, asset.policy_summary.approval_status, asset.policy_summary.policy_topic_entries,
             campaign.id, campaign.name, campaign.status
        FROM campaign_asset
       WHERE campaign_asset.status = 'ENABLED' AND campaign.status = 'ENABLED'
         AND ${NOT_APPROVED('asset')}`,
    item: (row) => ({
      itemId: String(row.campaign_asset?.resource_name ?? ''),
      campaignId: str(row.campaign?.id),
      campaignName: str(row.campaign?.name),
      groupName: null,
      policy: row.asset?.policy_summary,
    }),
  },
  {
    surface: 'ad_group_asset',
    gaql: `
      SELECT ad_group_asset.resource_name, ad_group_asset.status, ad_group_asset.field_type,
             asset.id, asset.policy_summary.approval_status, asset.policy_summary.policy_topic_entries,
             ad_group.id, ad_group.name, ad_group.status, campaign.id, campaign.name, campaign.status
        FROM ad_group_asset
       WHERE ad_group_asset.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'
         AND ${NOT_APPROVED('asset')}`,
    item: (row) => ({
      itemId: String(row.ad_group_asset?.resource_name ?? ''),
      campaignId: str(row.campaign?.id),
      campaignName: str(row.campaign?.name),
      groupName: str(row.ad_group?.name),
      policy: row.asset?.policy_summary,
    }),
  },
];

const enumName = (map: Record<number, string>, value: unknown) =>
  typeof value === 'number' ? map[value] ?? String(value) : String(value ?? 'UNSPECIFIED');

export function toItem(surface: Surface, row: Row): SuspensionRiskItem {
  const { policy, ...item } = surface.item(row);
  return {
    surface: surface.surface,
    ...item,
    approvalStatus: enumName(enums.PolicyApprovalStatus as unknown as Record<number, string>, policy?.approval_status),
    topics: (policy?.policy_topic_entries ?? [])
      .filter((entry) => entry?.topic)
      .map((entry) => ({
        topic: String(entry.topic),
        type: enumName(enums.PolicyTopicEntryType as unknown as Record<number, string>, entry.type),
      })),
  };
}

interface SurfaceRead {
  surface: SuspensionRiskSurface;
  items: SuspensionRiskItem[];
  /** Set when the query failed; rows streamed before the failure are kept in items. */
  error: string | null;
}

const isNoData = (error: unknown) => describeGoogleAdsError(error).includes('NO_DATA_TO_DISPLAY');

/** One surface, streamed with no row limit. NO_DATA_TO_DISPLAY reads as zero rows. */
export async function readSurface(customerId: string, surface: Surface): Promise<SurfaceRead> {
  const items: SuspensionRiskItem[] = [];
  try {
    for await (const row of googleAdsCustomer(customerId).queryStream(surface.gaql)) items.push(toItem(surface, row as Row));
    return { surface: surface.surface, items, error: null };
  } catch (error) {
    if (isNoData(error)) return { surface: surface.surface, items, error: null };
    return { surface: surface.surface, items, error: describeGoogleAdsError(error) };
  }
}

/** campaign id → website id, from site_<websiteId> campaign labels. Throws when the query fails. */
export async function readSiteLabels(customerId: string): Promise<Map<string, string>> {
  let rows: Row[];
  try {
    rows = (await googleAdsCustomer(customerId).query(
      `SELECT campaign.id, label.name FROM campaign_label WHERE label.name LIKE 'site_%'`,
    )) as unknown as Row[];
  } catch (error) {
    if (!isNoData(error)) throw error;
    rows = [];
  }
  const labels = new Map<string, string>();
  for (const row of rows) {
    const name = row.label?.name;
    const id = str(row.campaign?.id);
    if (id && name?.startsWith('site_') && !labels.has(id)) labels.set(id, name.slice('site_'.length));
  }
  return labels;
}

interface Detection {
  /** Live in-scope items carrying at least one listed topic. */
  qualifying: SuspensionRiskItem[];
  /** Listed topic → number of qualifying items carrying it. */
  topicCounts: Map<string, number>;
  /** Topics seen on in-scope items that are not on the list. */
  unlistedTopics: string[];
  severity: IssueSeverity;
}

/**
 * siteLabels is given for a shared account only: campaign-bound items then count only when their
 * campaign carries this website's site_ label, and an account-linked asset counts on every website.
 */
export function detect(items: SuspensionRiskItem[], websiteId: number, siteLabels: Map<string, string> | null): Detection {
  const inScope = siteLabels
    ? items.filter((item) => item.campaignId === null || siteLabels.get(item.campaignId) === String(websiteId))
    : items;

  const qualifying: SuspensionRiskItem[] = [];
  const topicCounts = new Map<string, number>();
  const unlisted = new Set<string>();
  for (const item of inScope) {
    const listed = new Set(item.topics.map((t) => t.topic).filter((topic) => LISTED_TOPICS[topic]));
    for (const t of item.topics) if (!LISTED_TOPICS[t.topic]) unlisted.add(t.topic);
    if (listed.size === 0) continue;
    qualifying.push(item);
    for (const topic of listed) topicCounts.set(topic, (topicCounts.get(topic) ?? 0) + 1);
  }

  // High: any egregious topic, or two or more items. Medium: one item, three-strikes only.
  const egregious = [...topicCounts.keys()].some((topic) => LISTED_TOPICS[topic]!.tier === 'egregious');
  const severity: IssueSeverity = egregious || qualifying.length >= 2 ? 'high' : 'medium';
  return { qualifying, topicCounts, unlistedTopics: [...unlisted].sort(), severity };
}

const NOUN: Record<SuspensionRiskSurface, string> = {
  ad: 'ad',
  pmax_asset: 'Performance Max asset',
  account_asset: 'asset',
  campaign_asset: 'asset',
  ad_group_asset: 'asset',
};

const joinWords = (words: string[]) =>
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

export function describe(detection: Detection, websiteName: string, partial: boolean): { title: string; rationale: string } {
  const n = detection.qualifying.length;
  const nouns = new Set(detection.qualifying.map((item) => NOUN[item.surface]));
  const noun = nouns.size === 1 ? [...nouns][0]! : 'item';
  const nounN = `${noun}${n === 1 ? '' : 's'}`;
  const topics = [...detection.topicCounts.keys()].sort();
  const policy = topics.length === 1 ? `the ${topicLabel(topics[0]!)} policy` : `${topics.length} suspension-risk policies`;

  const title = `${websiteName}: ${n.toLocaleString('en-US')} live ${nounN} ${n === 1 ? 'breaks' : 'break'} ${policy}`;

  const egregious = topics.filter((topic) => LISTED_TOPICS[topic]!.tier === 'egregious');
  const strikes = topics.filter((topic) => LISTED_TOPICS[topic]!.tier === 'three_strikes');
  const these = (list: string[]) => (list.length === 1 ? 'this policy' : 'these policies');
  const sentences = [
    `${n === 1 ? 'One' : n.toLocaleString('en-US')} ${nounN} ${n === 1 ? 'is' : 'are'} live and ${n === 1 ? 'carries' : 'carry'} ${joinWords(topics.map(topicLabel))}.`,
  ];
  if (egregious.length > 0) {
    sentences.push(
      `Google suspends accounts for ${egregious.length === topics.length ? these(egregious) : joinWords(egregious.map(topicLabel))} on detection, without prior warning.`,
    );
  }
  if (strikes.length > 0) {
    sentences.push(
      `Google issues strikes for ${egregious.length === 0 ? these(strikes) : joinWords(strikes.map(topicLabel))}, and three strikes suspend the account.`,
    );
  }
  if (partial) sentences.push('Some surfaces could not be read in full, so this count is a floor.');
  return { title, rationale: sentences.join(' ') };
}

const SAMPLE_LIMIT = 20;

export const formatCustomerId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');

export function buildPayload(
  detection: Detection,
  customerId: string,
  descriptiveName: string | null,
  failedSurfaces: SuspensionRiskSurface[],
): SuspensionRiskPayload {
  const rows: SuspensionRiskSample[] = detection.qualifying.flatMap((item) =>
    item.topics
      .filter((t, i, all) => LISTED_TOPICS[t.topic] && all.findIndex((other) => other.topic === t.topic) === i)
      .map((t) => ({
        surface: item.surface,
        campaignName: item.campaignName,
        groupName: item.groupName,
        itemId: item.itemId,
        topic: t.topic,
        entryType: t.type,
        approvalStatus: item.approvalStatus,
      })),
  );
  return {
    customerId: formatCustomerId(customerId),
    descriptiveName,
    topics: [...detection.topicCounts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([topic, liveItems]) => ({ topic, ...LISTED_TOPICS[topic]!, liveItems })),
    samples: rows.slice(0, SAMPLE_LIMIT),
    rowsBeyondSample: Math.max(0, rows.length - SAMPLE_LIMIT),
    unlistedTopics: detection.unlistedTopics,
    failedSurfaces,
  };
}
