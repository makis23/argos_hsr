// packages/types/src/checks/ad-disapproved.ts
//
// Types for the Ad Disapproved And Not Serving check (paid_search.ad_disapproved): one target per
// Google Ads account (GoogleAdsAccountTarget), one issue per live disapproved ad or Performance
// Max asset that served 100+ impressions in its window, or whose ad group has no approved ad left.

/** One policy topic on an item, as Google returns it. */
export interface AdDisapprovedTopic {
  /** e.g. 'DESTINATION_NOT_WORKING'. */
  topic: string;
  /** enums.PolicyTopicEntryType name, e.g. 'PROHIBITED'. */
  type: string;
}

/** One live (enabled all the way up) ad or Performance Max asset, from a surface read. */
export interface AdDisapprovedItem {
  kind: 'ad' | 'asset';
  /** customers/{id}/adGroupAds/{ad_group_id}~{ad_id} or customers/{id}/assetGroupAssets/{asset_group_id}~{asset_id}~{field_type}. */
  resourceName: string;
  /** Ad id or asset id. */
  itemId: string;
  /** Ad type or asset field type name, e.g. 'RESPONSIVE_SEARCH_AD', 'YOUTUBE_VIDEO'. */
  itemType: string;
  campaignId: string;
  campaignName: string;
  /** The website id from the campaign's site_<id> label, when it has one. */
  siteLabelWebsiteId: number | null;
  /** Ad group for an ad, asset group for an asset. */
  groupId: string;
  groupName: string;
  /** enums.PolicyApprovalStatus value. */
  approvalStatus: number;
  /** enums.PolicyReviewStatus value. */
  reviewStatus: number;
  topics: AdDisapprovedTopic[];
}

/** Metrics over the frozen window, per item. */
export interface AdDisapprovedMetrics {
  impressions: number;
  conversions: number;
  conversionValue: number;
}

/** One ad group's enabled ads: how many are approved (APPROVED, APPROVED_LIMITED, AREA_OF_INTEREST_ONLY) and disapproved. */
export interface AdDisapprovedGroupCounts {
  enabled: number;
  approved: number;
  disapproved: number;
}

/** What the rule decided for one candidate. */
export interface AdDisapprovedDecision {
  raise: boolean;
  /** The ad group rule: an ad whose ad group has no approved ad. Never applied to assets. */
  noApprovedAd: boolean;
  /** 100+ impressions in the window. False when metrics are unknown. */
  overThreshold: boolean;
  severity: 'high' | 'medium';
}

/** Stored as the ad_disapproved issue payload. */
export interface AdDisapprovedPayload {
  kind: 'ad' | 'asset';
  surface: 'ad_group_ad' | 'asset_group_asset';
  resourceName: string;
  itemId: string;
  itemType: string;
  /** 'Responsive search ad', 'Performance Max video'… */
  itemLabel: string;
  /** Formatted 123-456-7890. Policy Manager cannot be deep-linked (the ocid is not exposed). */
  accountId: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string | null;
  adGroupName: string | null;
  assetGroupId: string | null;
  assetGroupName: string | null;
  siteLabelWebsiteId: number | null;
  topics: AdDisapprovedTopic[];
  approvalStatus: string;
  reviewStatus: string;
  /** Why it raised: 'impressions' (100+ in the window) and/or 'no_approved_ad' (ad group rule). */
  raisedBy: Array<'impressions' | 'no_approved_ad'>;
  /** 'YYYY-MM-DD', inclusive: the 30 days before first seen. */
  windowStart: string;
  windowEnd: string;
  /** Null when the metrics query failed. */
  metrics: AdDisapprovedMetrics | null;
  metricsUnavailableReason: string | null;
  /** Ads only: enabled ads in the ad group, and how many of them are approved. */
  adGroupEnabledAds: number | null;
  adGroupApprovedAds: number | null;
}
