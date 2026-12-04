// packages/types/src/dev-tools/test-api-calls/index.ts

// Moved from apps/server/src/modules/dev-tools/test-api-calls/google-ads-change-history/asset-detail-extractor.ts, apps/server/src/modules/dev-tools/test-api-calls/google-ads-change-history/campaignId.ts, apps/server/src/modules/dev-tools/test-api-calls/google-ads-change-history/database.service.ts, apps/server/src/modules/dev-tools/test-api-calls/shopify-api/seo-rules.ts, apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/draft-store.ts, apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/resource-store.ts, apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/template.ts, apps/server/src/modules/dev-tools/test-api-calls/shopify-api/service/types.ts

export interface AssetDetails {
    assetType: string;
    assetName: string;
    changeDescription: string;
    changedFields: string[];
    oldValues: Record<string, any>;
    newValues: Record<string, any>;
  }

  export interface CachedAssetInfo {
    id: string;
    type: string;
    name: string;
    content: string;
    fieldType?: string;
  }

export interface TestApiCallsChangeRowCampaignInput {
  resource_type?: string | null;
  resource_id?: string | null;
  resource_name?: string | null;
}

export interface ChangeHistoryRecord {
  change_date_time: string;
  client_id?: number;
  client_name: string;
  website_id?: number;
  website_name: string;
  account_id: string;
  resource_type: string;
  resource_name: string;
  resource_id: string;
  operation_type: string;
  change_description: string;
  user_email: string;
  asset_type?: string;
  changed_fields?: string;
  old_value?: string;
  new_value?: string;
  /** Parent Google Ads campaign id when derivable at sync. */
  campaign_id?: number | null;
  /** Denormalized campaign name from Ads API cache at sync. */
  campaign_name?: string | null;
  /** advertising_channel_type e.g. SEARCH, SHOPPING, PERFORMANCE_MAX. */
  channel_type?: string | null;
}

export interface FetchFilters {
  startDate?: string;
  endDate?: string;
  clientId?: number;
  websiteId?: number;
  accountId?: string;
  resourceType?: string;
  operationType?: string;
  assetType?: string;
  userEmail?: string;
  limit?: number;
  offset?: number;
}

export type IssueKey =
  | 'missing_title'
  | 'missing_description'
  | 'missing_all'
  | 'title_too_short_or_long'
  | 'title_extreme_length'
  | 'title_name_mismatch'
  | 'description_too_short_or_long'
  | 'description_extreme_length'
  | 'duplicate_title'
  | 'duplicate_description'
  | 'good_title'
  | 'good_description';

export type Severity = 'critical' | 'needsWork' | 'good';

export interface IntrinsicClassification {
  /** Bits 0-4, 7, 8 only — never 5/6 (duplicates are not row-local). */
  issueMask: number;
  titleHash: number | null;
  descHash: number | null;
}

export interface PublishRunSummary {
  /** Newest `published_at` in the run (ISO); null for legacy undated rows. */
  at: string | null;
  /** Oldest `published_at` in the run (ISO); null when `at` is null. */
  from: string | null;
  counts: Partial<Record<SeoResourceType, number>>;
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------
export interface RowFilter {
  storeId: number;
  resourceType?: SeoResourceType | 'all';
  severity?: Severity | 'all';
  /** OR-ed together, matching scan-query's multi-select behaviour. */
  issueKeys?: IssueKey[];
  status?: 'live' | 'inactive' | 'all';
  resolution?: 'unresolved' | 'published' | 'all';
  search?: string;
}

/** Exactly the row shape scan-query returned before the migration. */
export interface EnrichedRow extends SeoRow {
  issues: IssueKey[];
  severity: Severity;
  isDuplicateTitle: boolean;
  isDuplicateDescription: boolean;
}

export interface CountsByType {
  products: number;
  collections: number;
  pages: number;
  articles: number;
}

export interface StoreRollup {
  severityCounts: { critical: number; needsWork: number; good: number; total: number };
  statusCounts: { live: number; inactive: number; total: number };
  totalsByType: CountsByType;
  issueTotals: Record<IssueKey, CountsByType & { total: number }>;
}

export interface ScanState {
  shopDomain: string;
  scannedAt: string;
  expiresAt: string;
  scanEpoch: number;
  updatedAt: string;
  isStale: boolean;
}

/** A scanned row on its way into the tables. SeoRow already carries the
 *  optional blogHandle, so this is purely a naming alias for intent. */
export type UpsertRow = SeoRowFull;

/**
 * How a title's ` {separator} {brand}` tail behaves. Products read
 * "Name | Brand" and give the brand up when the total exceeds the budget;
 * pages read "Name - Domain" and keep the domain at any length, because the
 * suffix IS the merchant's house pattern.
 */
export interface TitleShapeOptions {
  /** Total-length budget (default {@link TITLE_HARD_MAX}). */
  max?: number;
  /** Separator between the name and the brand. */
  separator?: string;
  /** Never drop the suffix, whatever the total length. */
  keepSuffix?: boolean;
}

export interface ShopifyApiResponse {
  success: boolean;
  data?: any;
  error?: { message: string; status?: number };
  meta?: { endpoint: string; timestamp: string };
  /** Paged list responses (GET /activity-log with `limit`). */
  page?: { total: number; hasMore: boolean };
}

// ---------------------------------------------------------------------------
// SEO scan result shapes — mirror the frontend SeoScanService so the Shopify
// app (statbid-meta-seo) can drop the direct-to-Shopify GraphQL scan and
// consume these endpoints instead for the "Published activity log view" page.
// ---------------------------------------------------------------------------
export type SeoResourceType = 'product' | 'collection' | 'page' | 'article';

/**
 * Whether the resource is currently live on the storefront:
 *   • product    — Shopify `status` is ACTIVE
 *   • collection — listed on the Online Store sales channel (REST
 *                  `published_at` is set)
 *   • page       — visible, i.e. `isPublished` is true
 *   • article    — visible, i.e. `isPublished` is true
 *
 * The consumer rule is deliberately binary: `isLive = liveStatus === 'live'`.
 * Anything that is not exactly 'live' counts as inactive — including
 * 'unknown' (a Shopify lookup failed) and a MISSING key on rows deserialized
 * from cache blobs written before this field existed. Those legacy rows read
 * as inactive until the scan cache refreshes.
 */
export type SeoLiveStatus = 'live' | 'inactive' | 'unknown';

export interface SeoRow {
  id: string;
  type: SeoResourceType;
  name: string;
  handle: string;
  url: string;
  metaTitle: string;
  metaDescription: string;
  updatedAt: string;
  /**
   * ADDITIVE + OPTIONAL on purpose: rows deserialized from cache blobs
   * written before this field existed have no key at all, so every consumer
   * must read `row.liveStatus ?? 'unknown'`. Making it required would
   * compile (the cache stores `any[]`) and then break at runtime.
   */
  liveStatus?: SeoLiveStatus;
  /**
   * ARTICLES ONLY, additive. The scanners already fetch `blog { handle }` to
   * build the article URL; carrying it on the row lets the per-record tables
   * persist it, so a stored article's URL can be rebuilt without re-scanning.
   * Absent on every other resource type.
   */
  blogHandle?: string;
}

export interface SeoScanResult {
  products: SeoRow[];
  collections: SeoRow[];
  pages: SeoRow[];
  /** Blog articles — optional so older cached blobs (pre-Articles) still parse. */
  articles?: SeoRow[];
  shopDomain: string;
  scannedAt: string;
}

/**
 * Extended row that also includes the body/vendor/type fields needed to
 * generate SEO drafts. Populated by the "full detail" scan used by
 * bulkGenerateDrafts — NOT returned by the public /seo-scan endpoint.
 */
export interface SeoRowFull extends SeoRow {
  bodyHtml?: string;
  vendor?: string;
  productType?: string;
}

// ---------------------------------------------------------------------------
// Draft generation tuning — mirrors the Generate-drafts modal in
// statbid-meta-seo. All fields are optional; unset fields are skipped in the
// prompt so existing callers see unchanged behaviour.
// ---------------------------------------------------------------------------
export interface GenerateSeoOptions {
  tone?: string;
  writingSample?: string;
  targetAudience?: string;
  keywords?: string[];
  /** Arbitrary free-form extra info the caller wants to include. */
  extraInfo?: string;
  /**
   * Human-readable issue labels this run is trying to fix (e.g.
   * `["Missing meta title"]`). When present the generation context is
   * extended with the matching rule definitions from `ISSUE_RULES`
   * (see prompts.ts) so the model understands *what problem it's solving*
   * and the length / uniqueness constraints that apply. Mirrors the tooltip
   * copy shown to the user on the dashboard's Issues-found table.
   */
  issueTypes?: string[];
  /**
   * Display name for the store, injected into fallback prompts so the
   * LLM doesn't write copy referring to a hardcoded brand. When omitted,
   * `generateSEO` falls back to deriving one from `shopify_store.shop`.
   * Bulk callers populate this once to avoid an extra DB lookup per row.
   */
  shopBrand?: string;
  /**
   * Raw primary-domain URL from shop meta (e.g. "https://www.mybinding.com").
   * Collections use it to build the customer-facing "| MyBinding.com" title
   * suffix (see `displaySiteDomain` in support.ts) - merchants suffix meta
   * titles with the storefront DOMAIN, not the store name. When omitted,
   * `generateSEO` resolves it from shop meta alongside the brand. Bulk
   * callers populate it once to avoid an extra lookup per row.
   */
  shopDomain?: string;
  /**
   * Brand string appended to every generated TITLE (e.g. " | Poolaroo
   * Australia"). Applied deterministically AFTER the LLM call (see
   * `applyBrandSuffix` in support.ts) so the exact suffix and the 60-char
   * title budget are both guaranteed. Never applied to descriptions.
   */
  brandSuffix?: string;
  /**
   * Merchant-typed value proposition from the Generate modal — free text
   * (service perks, guarantees, anything the store wants woven in).
   * Products consume it via the template description lead (templateBase);
   * Collections weave it into the AI description as trusted store facts
   * (see the Collection prompt). Never invented when absent.
   */
  valueProposition?: string;
  /**
   * Deterministic template output for this item (see template.ts) —
   * products only. When present the Product prompt embeds it as the
   * baseline the LLM must improve on, and the returned title is re-shaped
   * via `ensureTemplateTitleShape` so the "Name | Brand" format survives
   * regardless of what the model returns (unless an explicit `brandSuffix`
   * was supplied — that path keeps applyBrandSuffix).
   */
  templateBase?: { title: string; description: string };
}

// ---------------------------------------------------------------------------
// Activity log — one row per "Generate drafts" run (saved, in-review,
// partially-published, or fully-published). The per-item drafts are stored
// inline as JSON to avoid a second table for now.
// ---------------------------------------------------------------------------
export type ActivityLogStatus =
  | 'in_progress' // draft-generation is actively running; cleaned up on finalize
  | 'saved'
  | 'in_review'
  | 'partially_published'
  | 'published';

export interface ActivityLogDraftItem {
  /** Shopify GID, e.g. gid://shopify/Product/123 */
  resourceId: string;
  resourceType: SeoResourceType;
  name: string;
  url?: string;
  currentTitle?: string;
  currentDescription?: string;
  suggestedTitle: string;
  suggestedDescription: string;
  /**
   * Subset of the parent activity-log entry's `issueTypes` that this specific
   * draft was generated to fix. Human-readable labels (e.g. "Missing meta
   * title", "Description too short or too long"), casing matches the parent
   * entry exactly because both are sourced from `ISSUE_LABELS`.
   *
   * Optional — older entries persisted before this field existed will lack
   * it; the frontend falls back to client-side rule-based classification in
   * that case.
   */
  issueTypes?: string[];
  /** True once the draft has been pushed to Shopify. */
  published?: boolean;
  publishedAt?: string;
}

export interface TestApiCallsActivityLogEntry {
  id?: number;
  storeId: number;
  issueTypes: string[];
  pageTypes: string;
  tone?: string;
  writingSample?: string;
  targetAudience?: string;
  keywords?: string[];
  extraInfo?: string;
  draftsCount: number;
  publishedCount: number;
  status: ActivityLogStatus;
  drafts?: ActivityLogDraftItem[];
  createdAt?: string;
  updatedAt?: string;
}
