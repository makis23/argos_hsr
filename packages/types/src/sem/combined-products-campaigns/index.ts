// packages/types/src/sem/combined-products-campaigns/index.ts
import { Operator } from '../pivot-tables';

/** The product attributes this report can group by. Each maps to one GAQL segments column. */
export type CombinedAttributeId =
  | 'custom_label_0'
  | 'custom_label_1'
  | 'custom_label_2'
  | 'custom_label_3'
  | 'custom_label_4'
  | 'product_type_l1'
  | 'product_brand';

/** The human-readable name of each attribute. The control, the table header and the CSV
 * header all read from this one map, so the page cannot disagree with itself about the name
 * of the thing it is grouping by. */
export const COMBINED_ATTRIBUTE_LABELS: Record<CombinedAttributeId, string> = {
  custom_label_0: 'Custom label 0',
  custom_label_1: 'Custom label 1',
  custom_label_2: 'Custom label 2',
  custom_label_3: 'Custom label 3',
  custom_label_4: 'Custom label 4',
  product_type_l1: 'Product type (L1)',
  product_brand: 'Product brand',
};

/** Full shows campaign totals as Google Ads reports them. Net shows non-product residual. */
export type CombinedMode = 'full' | 'net';

/** Attribute values are never blank in a row key. Blank ones collect here. */
export const COMBINED_NO_VALUE = '(no value)';

/** Raw additive metrics. Everything else is derived from these after summation. */
export interface CombinedMetrics {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
}

/** Additive metrics plus the ratios, computed only after all summation is done. */
export interface CombinedDerivedMetrics extends CombinedMetrics {
  ctr: number;
  cpc: number;
  convRate: number;
  cpa: number;
  roas: number;
  aov: number;
  cos: number;
}

/** One row of Q1: shopping_performance_view, segmented by attribute value and campaign. */
export interface ProductRowInput {
  attributeValue: string;
  campaignId: string;
  metrics: CombinedMetrics;
}

/** One row of Q2: the campaign resource. */
export interface CampaignRowInput {
  campaignId: string;
  campaignName: string;
  advertisingChannelType: string;
  metrics: CombinedMetrics;
}

/** Matching classifies a campaign's RESIDUAL only. Its product spend is always exact. */
export type CampaignMatchClass = 'matched' | 'ambiguous' | 'unmatched';

export interface ClassifiedCampaign {
  campaignId: string;
  campaignName: string;
  advertisingChannelType: string;
  /** Every attribute value this campaign's name matched, in the order they were tested. */
  matchedValues: string[];
  /**
   * The single value this campaign's residual is assigned to, or null when it has none.
   *
   * With one match this is that value. With several it is the most complete one — the value
   * that contains all the others, e.g. `vigor lt` over `vigor`. When the matches are not nested
   * (`clearance` and `core` on one campaign) there is no most complete value, this is null, and
   * the campaign is ambiguous.
   */
  resolvedValue: string | null;
  matchClass: CampaignMatchClass;
  /** Q2 totals for this campaign. */
  full: CombinedMetrics;
  /** Q1 for this campaign, folded across attribute values. */
  productPortion: CombinedMetrics;
  /** full minus productPortion, floored at zero per component. */
  residual: CombinedMetrics;
}

export interface CombinedCampaignDetail {
  campaignId: string;
  campaignName: string;
  advertisingChannelType: string;
  full: CombinedDerivedMetrics;
  residual: CombinedDerivedMetrics;
}

export interface CombinedReportRow {
  attributeValue: string;
  /** True for the COMBINED_NO_VALUE bucket, which never matches campaigns. */
  isNoValueBucket: boolean;
  product: CombinedDerivedMetrics;
  campaignFull: CombinedDerivedMetrics;
  campaignResidual: CombinedDerivedMetrics;
  /** product.cost / campaignFull.cost. Null when campaignFull.cost is zero. */
  coverage: number | null;
  campaigns: CombinedCampaignDetail[];
}

/** Ambiguous and unmatched sections carry non-product residual only. */
export interface CombinedResidualSection {
  campaigns: CombinedCampaignDetail[];
  subtotal: CombinedDerivedMetrics;
}

export interface CombinedReportTotals {
  /** Sum over rows of product + matched residual. Disjoint, so this sums honestly. */
  netRows: CombinedDerivedMetrics;
  ambiguousResidual: CombinedDerivedMetrics;
  unmatchedResidual: CombinedDerivedMetrics;
  /**
   * Q2 total across every campaign in scope.
   * netRows + ambiguousResidual + unmatchedResidual === accountTotal + unattributedProduct.
   */
  accountTotal: CombinedDerivedMetrics;
  /** Full-mode grand total: each MATCHED campaign's Q2 totals, counted once. */
  campaignFull: CombinedDerivedMetrics;
  /** Product spend whose campaign is absent from the campaign set (e.g. filtered out by cost > 0). */
  unattributedProduct: CombinedDerivedMetrics;
}

export interface CombinedReportResponse {
  attribute: CombinedAttributeId;
  startDate: string;
  endDate: string;
  rows: CombinedReportRow[];
  ambiguous: CombinedResidualSection;
  unmatched: CombinedResidualSection;
  totals: CombinedReportTotals;
  accountsQueried: number;
  /**
   * Accounts whose product or campaign query failed and returned nothing. Above zero, the
   * figures are incomplete and the reconciliation identity does not hold — a failed query is
   * otherwise indistinguishable from an account that spent nothing.
   */
  failedAccounts: number;
}

export interface CombinedReportRequest {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  attribute: CombinedAttributeId;
}

/**
 * The columns the results table can be sorted by.
 *
 * `campaignCost` and `campaignRevenue` follow the active mode: they read campaignResidual in net
 * mode and campaignFull in full mode, so sorting always orders by what is on screen.
 */
export type CombinedSortKey =
  | 'attributeValue'
  | 'productCost'
  | 'productRevenue'
  | 'campaignCost'
  | 'campaignRevenue'
  | 'totalCost'
  | 'totalRevenue'
  | 'totalCos'
  | 'coverage';

export type CombinedSortDirection = 'asc' | 'desc';

export interface CombinedSort {
  key: CombinedSortKey;
  direction: CombinedSortDirection;
}

/** The report opens ordered the way the server already returns rows. */
export const COMBINED_DEFAULT_SORT: CombinedSort = { key: 'productCost', direction: 'desc' };

/** A numeric column filter. `value2` is used only by the `between` operator. */
export interface CombinedNumericFilter {
  operator: Operator;
  value1: number | null;
  value2?: number | null;
}

/**
 * Active column filters. Absent keys are unfiltered.
 *
 * `attributeValues` is an exact-match allow list chosen from the values present in the report.
 * An empty array counts as unfiltered, so clearing the selection shows everything rather than
 * nothing.
 */
export interface CombinedColumnFilters {
  attributeValues?: string[];
  productCost?: CombinedNumericFilter;
  productRevenue?: CombinedNumericFilter;
  campaignCost?: CombinedNumericFilter;
  campaignRevenue?: CombinedNumericFilter;
  totalCost?: CombinedNumericFilter;
  totalRevenue?: CombinedNumericFilter;
  /** Stored as a ratio, like coverage: 0.5 is 50%. */
  totalCos?: CombinedNumericFilter;
  coverage?: CombinedNumericFilter;
}
