// packages/types/src/alerts/empty-product-grouping/index.ts
// Types for the Product Groupings With No Eligible Products check (paid_search.empty_product_grouping).

export type EpgDimensionKind =
  | 'brand'
  | 'item_id'
  | 'product_type'
  | 'custom_attribute'
  | 'category'
  | 'channel'
  | 'channel_exclusivity'
  | 'condition';

export type EpgSource = 'shopping' | 'pmax';

export type EpgNodeType = 'SUBDIVISION' | 'UNIT_INCLUDED' | 'UNIT_EXCLUDED';

/** kind 'unsupported' = webpage, retail_filter_bundle or unrecognised. value null = no value on the row. */
export interface EpgCaseValue {
  kind: EpgDimensionKind | 'unsupported';
  level: number | null;
  value: string | null;
}

/** One listing group node, Shopping ad group criterion or PMax asset group listing group filter. */
export interface EpgListingNode {
  resourceName: string;
  parentResourceName: string | null;
  source: EpgSource;
  campaignId: string;
  campaignName: string;
  /** Ad group id (Shopping) or asset group id (PMax). */
  groupId: string;
  groupName: string;
  type: EpgNodeType;
  /** null = the row carried no dimension field (a root, or a catch-all). */
  caseValue: EpgCaseValue | null;
}

export interface EpgCondition {
  kind: EpgDimensionKind;
  level: number | null;
  op: 'eq' | 'not_in';
  /** Normalized values. */
  values: string[];
}

/** A condition prepared for matching: values in a Set for constant-time lookup. */
export interface EpgCompiledCondition {
  kind: EpgDimensionKind;
  level: number | null;
  op: 'eq' | 'not_in';
  values: Set<string>;
}

export interface EpgLeaf {
  node: EpgListingNode;
  conditions: EpgCondition[];
  isCatchAll: boolean;
  path: string;
}

export interface EpgTreeResult {
  leaves: EpgLeaf[];
  /** Included leaves whose path uses a dimension the product data can't evaluate. */
  skipped: number;
}

export type EpgProductStatus = 'ELIGIBLE' | 'ELIGIBLE_LIMITED' | 'NOT_ELIGIBLE' | 'UNKNOWN';

export interface EpgProduct {
  itemId: string;
  /** shopping_product resource name; '' when unknown. Used to fetch issues for samples. */
  resourceName: string;
  campaignId: string;
  status: EpgProductStatus;
  brand: string | null;
  /** Length 5, index = level - 1. */
  productTypes: (string | null)[];
  /** Length 5, index = custom attribute index 0-4. */
  customAttributes: (string | null)[];
  /** Length 5, index = level - 1; numeric category ids as strings. */
  categoryIds: (string | null)[];
  channel: string | null;
  channelExclusivity: string | null;
  condition: string | null;
  topIssue: string | null;
}

export interface EpgNodeMetrics {
  conversions: number;
  costMicros: number;
}

export interface EpgCampaign {
  id: string;
  resourceName: string;
  name: string;
  type: 'SHOPPING' | 'PERFORMANCE_MAX';
  /** Website id from the campaign's first `site_<websiteId>` label, or null. */
  siteLabel: string | null;
}

export type EpgCause = 'no_products_matched' | 'all_products_not_eligible';

export interface EpgSample {
  itemId: string;
  status: EpgProductStatus;
  topIssue: string | null;
}

export interface EpgPayload {
  kind: 'listing_group';
  cause: EpgCause;
  source: EpgSource;
  campaign: { id: string; name: string };
  group: { id: string; name: string };
  path: string;
  isCatchAll: boolean;
  /** Node conversions / account conversions; null when metrics were unavailable. */
  conversionShare: number | null;
  samples: EpgSample[];
}

/**
 * One issue for all the dead item ID nodes under one item ID split. SKU-level trees can hold
 * hundreds of item IDs that left the feed; one issue per node would bury everything else.
 */
export interface EpgItemGroupPayload {
  kind: 'item_id_group';
  source: EpgSource;
  campaign: { id: string; name: string };
  group: { id: string; name: string };
  /** Path of the split node (the parent of the item ID nodes). */
  path: string;
  itemIdsAffected: number;
  causes: Record<EpgCause, number>;
  conversionShare: number | null;
  /** Up to 50, sorted by item id. */
  itemIds: { itemId: string; cause: EpgCause }[];
  moreItemIds: number;
}

/** One row of the active Google Ads accounts query, before dedupe. */
export interface EpgAccountDbRow {
  google_account_id: string | number;
  client_id: number;
  site_id: number;
}

/** One writer run: an account, and the website its issues belong to. */
export interface EpgAccountRow {
  /** Google Ads customer id, digits only. */
  customerId: string;
  clientId: number;
  siteId: number;
  /**
   * The account is linked to more than one website, so its campaigns are divided between them by
   * `site_<websiteId>` labels (the SEM site attribution convention). One run per website.
   */
  sharedAccount: boolean;
}

/** One cron request's slice of the accounts: shard `shard` of `of` (0-based). */
export interface EpgShard {
  shard: number;
  of: number;
}

export interface EpgRunSite {
  siteId: number;
  sharedAccount: boolean;
}
