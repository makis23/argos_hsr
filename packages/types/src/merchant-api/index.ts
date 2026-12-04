// packages/types/src/merchant-api/index.ts
//
// Merchant API v1 resource shapes (merchantapi.googleapis.com), limited to the
// fields Argos reads. The Content API for Shopping v2.1 was sunset on
// 2026-08-18; these replace the googleapis `content_v2_1` schema types.
//
// int64 fields (counts, micros) arrive as JSON strings, exactly as Google
// serialises them, and are typed that way here.

/** Where a product or issue applies. `SHOPPING_ADS` is v2.1's online "Shopping" destination, `LOCAL_INVENTORY_ADS` its local one. */
export type MerchantApiReportingContext =
  | 'SHOPPING_ADS'
  | 'LOCAL_INVENTORY_ADS'
  | 'FREE_LISTINGS'
  | 'FREE_LOCAL_LISTINGS'
  | 'DISPLAY_ADS'
  | 'DEMAND_GEN_ADS'
  | 'DEMAND_GEN_ADS_DISCOVER_SURFACE'
  | 'VIDEO_ADS'
  | 'YOUTUBE_SHOPPING'
  | 'CLOUD_RETAIL'
  | 'LOCAL_CLOUD_RETAIL'
  | 'PRODUCT_REVIEWS'
  | 'MERCHANT_REVIEWS'
  | 'YOUTUBE_CHECKOUT'
  | string;

/** Replaces v2.1 `servability` ('disapproved' | 'demoted' | 'unaffected'). */
export type MerchantApiItemIssueSeverity = 'DISAPPROVED' | 'DEMOTED' | 'NOT_IMPACTED' | 'SEVERITY_UNSPECIFIED';

/** Replaces v2.1 account-issue severity ('critical' | 'error' | 'suggestion'). */
export type MerchantApiAccountIssueSeverity = 'CRITICAL' | 'ERROR' | 'SUGGESTION' | 'SEVERITY_UNSPECIFIED';

export interface MerchantApiPrice {
  /** Price in micros as a string: "349990000" is 349.99. */
  amountMicros?: string;
  currencyCode?: string;
}

export interface MerchantApiAccount {
  name: string;
  accountId: string;
  accountName?: string;
  adultContent?: boolean;
  testAccount?: boolean;
  homePageUri?: string;
  languageCode?: string;
}

export interface MerchantApiHomepage {
  name: string;
  uri?: string;
  /** Replaces v2.1 `accountstatuses.websiteClaimed`. */
  claimed?: boolean;
}

export interface MerchantApiAccountIssueImpact {
  regionCode?: string;
  severity?: MerchantApiAccountIssueSeverity;
}

export interface MerchantApiAccountIssue {
  /** `accounts/{account}/issues/{issue}` — the issue id is hyphenated (`merchant-image-rejected`), unlike v2.1's `merchant_image_rejected`. */
  name: string;
  title?: string;
  severity?: MerchantApiAccountIssueSeverity;
  impactedDestinations?: Array<{
    reportingContext?: MerchantApiReportingContext;
    impacts?: MerchantApiAccountIssueImpact[];
  }>;
  detail?: string;
  documentationUri?: string;
}

/** One row of `issueresolution/v1 aggregateProductStatuses` — the v2.1 `accountstatuses.products[]` equivalent. */
export interface MerchantApiAggregateProductStatus {
  /** `accounts/{account}/aggregateProductStatuses/{reportingContext}~{country}` */
  name: string;
  reportingContext: MerchantApiReportingContext;
  country: string;
  /** Zero-valued counts are omitted by the API. Counts can be negative (Google-side accounting). */
  stats?: {
    activeCount?: string;
    pendingCount?: string;
    disapprovedCount?: string;
    expiringCount?: string;
  };
  itemLevelIssues?: MerchantApiAggregateItemLevelIssue[];
}

export interface MerchantApiAggregateItemLevelIssue {
  code?: string;
  severity?: MerchantApiItemIssueSeverity;
  resolution?: 'MERCHANT_ACTION' | 'PENDING_PROCESSING' | string;
  /** Prefixed attribute name, e.g. `n:age_group` (v2.1 `attributeName` was `age group`). */
  attribute?: string;
  description?: string;
  detail?: string;
  documentationUri?: string;
  /** Replaces v2.1 `numItems`. */
  productCount?: string;
}

export interface MerchantApiProductItemLevelIssue {
  code?: string;
  severity?: MerchantApiItemIssueSeverity;
  resolution?: string;
  attribute?: string;
  reportingContext?: MerchantApiReportingContext;
  description?: string;
  detail?: string;
  documentation?: string;
  applicableCountries?: string[];
}

export interface MerchantApiProductStatus {
  destinationStatuses?: Array<{
    reportingContext?: MerchantApiReportingContext;
    approvedCountries?: string[];
    pendingCountries?: string[];
    disapprovedCountries?: string[];
  }>;
  itemLevelIssues?: MerchantApiProductItemLevelIssue[];
  creationDate?: string;
  lastUpdateDate?: string;
  googleExpirationDate?: string;
}

/**
 * Product attributes in their v1 form: enums are upper-case (`IN_STOCK`, `NEW`),
 * prices are micros, `gtins` is an array. Only commonly read fields are named;
 * the rest pass through untyped.
 */
export interface MerchantApiProductAttributes {
  title?: string;
  description?: string;
  link?: string;
  imageLink?: string;
  additionalImageLinks?: string[];
  availability?: string;
  brand?: string;
  condition?: string;
  mpn?: string;
  gtins?: string[];
  identifierExists?: boolean;
  googleProductCategory?: string;
  productTypes?: string[];
  itemGroupId?: string;
  color?: string;
  /** A single string in v1 (v2.1 had a `sizes` array). */
  size?: string;
  sizeTypes?: string[];
  gender?: string;
  ageGroup?: string;
  price?: MerchantApiPrice;
  salePrice?: MerchantApiPrice;
  shippingWeight?: { value?: number; unit?: string };
  [attribute: string]: unknown;
}

export interface MerchantApiProduct {
  /** `accounts/{account}/products/{contentLanguage}~{feedLabel}~{offerId}` (older products may carry a leading `{channel}~`). */
  name: string;
  offerId?: string;
  contentLanguage?: string;
  feedLabel?: string;
  dataSource?: string;
  productAttributes?: MerchantApiProductAttributes;
  customAttributes?: Array<{ name?: string; value?: string; groupValues?: unknown[] }>;
  productStatus?: MerchantApiProductStatus;
}

export interface MerchantApiShippingSettings {
  name: string;
  services?: unknown[];
  warehouses?: unknown[];
  etag?: string;
}
