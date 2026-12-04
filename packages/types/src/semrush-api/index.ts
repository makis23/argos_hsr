// packages/types/src/semrush-api/index.ts
//
// SEMrush API shapes, limited to the reports Argos reads. SEMrush runs two API
// versions, each with its own key:
//
//   v3 (api.semrush.com/)          domain reports; semicolon-delimited text
//   v4 (api.semrush.com/apis/v4/)  keyword metrics and backlinks; JSON
//
// The raw v4 shapes mirror the JSON; the Semrush* records below them are what
// the resource functions return.

export type SemrushQueryValue = string | number | boolean | undefined | null;

export type SemrushQueryParams = Record<string, SemrushQueryValue>;

/** v3 regional database code, e.g. `us`, `uk`, `ca`. */
export type SemrushDatabase = string;

/** v4 two-letter country code (ISO 3166-1 alpha-2), e.g. `US`. */
export type SemrushCountry = string;

/** Which part of the target a v4 backlinks report covers. */
export type SemrushBacklinksScope = 'ROOT_DOMAIN' | 'SUBDOMAIN' | 'SUBFOLDER' | 'PAGE';

export type SemrushSearchIntent = 'INFORMATIONAL' | 'NAVIGATIONAL' | 'COMMERCIAL' | 'TRANSACTIONAL' | string;

// ─── v4 raw responses ────────────────────────────────────────────────

export interface SemrushV4Meta {
  success: boolean;
  status_code: number;
  request_id: string;
  [key: string]: unknown;
}

export interface SemrushV4Response<T> {
  meta: SemrushV4Meta;
  data: T;
}

export interface SemrushV4ErrorBody {
  meta?: SemrushV4Meta;
  error?: {
    code: number;
    message: string;
    retryable?: boolean;
    details?: unknown;
  };
}

/** `keywords/v1/metrics` data. SEMrush documents cpc, number_of_results and search_volume as strings but sends numbers; both are accepted. */
export interface SemrushV4KeywordMetrics {
  competitive_density: number | null;
  /** USD cents. */
  cpc: number | string | null;
  intents: SemrushSearchIntent[] | null;
  keyword_difficulty: number | null;
  number_of_results: number | string | null;
  search_volume: number | string | null;
  serp_features: string[] | null;
  trends: number[] | null;
}

/** `backlinks/v1/overview` data. */
export interface SemrushV4BacklinksOverview {
  backlinks_count: number;
  domains_count: number;
  urls_count: number;
  follows_count: number;
  nofollows_count: number;
  sponsored_count: number;
  ugc_count: number;
  texts_count: number;
  images_count: number;
  forms_count: number;
  frames_count: number;
  ips_count: number;
  ip_class_c_count: number;
  new_count: number;
  lost_count: number;
  score: number;
}

// ─── Records returned by the resource functions ──────────────────────

/** v3 `domain_rank`: a domain's organic and paid footprint in one database. */
export interface SemrushDomainOverview {
  domain: string;
  /** SEMrush Rank, by organic traffic across the database. */
  rank: number;
  organicKeywords: number;
  organicTraffic: number;
  /** Estimated monthly cost of the organic traffic, in USD. */
  organicCost: number;
  adwordsKeywords: number;
  adwordsTraffic: number;
  adwordsCost: number;
}

/** One row of v3 `domain_organic`: a keyword the domain ranks for in the top 100. */
export interface SemrushOrganicKeyword {
  keyword: string;
  position: number;
  previousPosition: number;
  positionDifference: number;
  searchVolume: number;
  cpc: number;
  url: string;
  /** Share of the domain's organic traffic from this keyword, as a percentage. */
  trafficPercent: number;
  trafficCostPercent: number;
  /** Paid-search competition, 0 to 1. */
  competition: number;
  numberOfResults: number;
}

/** v4 keyword metrics for one keyword in one country. Null where SEMrush has not calculated the metric. */
export interface SemrushKeywordOverview {
  keyword: string;
  country: SemrushCountry;
  searchVolume: number | null;
  /** USD. */
  cpc: number | null;
  /** Paid-search competition, 0 to 100. */
  competitiveDensity: number | null;
  /** 0 to 100. */
  keywordDifficulty: number | null;
  numberOfResults: number | null;
  intents: SemrushSearchIntent[];
  serpFeatures: string[];
  /** Last 12 months of search interest, each 0 to 100 relative to the peak month. */
  trends: number[];
}

/** v4 backlinks overview for a target. */
export interface SemrushBacklinksOverview {
  /** Authority Score, 0 to 100. */
  authorityScore: number;
  totalBacklinks: number;
  referringDomains: number;
  referringUrls: number;
  followBacklinks: number;
  nofollowBacklinks: number;
  newBacklinks: number;
  lostBacklinks: number;
}

// ── Projects API (Site Audit) ───────────────────────────────────────────
// management/v1 and reports/v1 endpoints. They take the v3 key as `key` and answer in JSON.
// Raw shapes as SEMrush returns them (checked against live responses 2026-10-02); only the
// fields Argos reads are typed.

/** One project from `management/v1/projects`. */
export interface SemrushProject {
  project_id: number;
  project_name: string;
  /** The project's domain, e.g. `grovemade.com` or `www.golfdiscount.com`. */
  url: string;
  domain_unicode?: string;
  /** Enabled tools, e.g. `[{ tool: 'siteaudit' }]`. */
  tools: Array<{ tool: string }>;
}

/** Documented values are RUNNING, FINISHED, CHECKING and SAVING. */
export type SemrushSiteAuditStatus = string;

/** One issue type in a Site Audit snapshot. Every type is listed, including zeros. */
export interface SemrushSiteAuditIssueCount {
  id: number;
  count: number;
  /** Change since the previous audit. */
  delta: number;
  /** Pages or items checked (sometimes a comparison count, not pages). */
  checks: number;
  new_count: number;
  is_new: boolean;
}

export interface SemrushSiteAuditSnapshot {
  snapshot_id: string;
  isPagesLimitReached: boolean;
  errors: SemrushSiteAuditIssueCount[];
  warnings: SemrushSiteAuditIssueCount[];
  notices: SemrushSiteAuditIssueCount[];
}

/** `reports/v1/projects/{id}/siteaudit/info`. While an audit runs, every field still describes the last finished one. */
export interface SemrushSiteAuditInfo {
  id: number;
  url: string;
  status: SemrushSiteAuditStatus;
  /** Totals per level for the last finished audit. */
  errors: number;
  warnings: number;
  notices: number;
  /** 1 to 7 is the audit weekday; 0 is manual. */
  scheduleDay: number;
  /** Unix ms of the last finished audit; 0 when there is none. */
  last_audit: number;
  /** Unix ms of the last failed audit; 0 when there is none. */
  last_failed_audit: number;
  pages_crawled: number;
  pages_limit: number;
  /** Not in SEMrush's documentation, but returned on every project tested. */
  pages_crawled_delta?: number;
  current_snapshot: SemrushSiteAuditSnapshot | null;
}

/** One affected page from `siteaudit/snapshot/{snapshot}/issue/{issue}`. */
export interface SemrushSiteAuditIssuePage {
  source_url: string;
  target_url: string;
  /** The issue's value for the page, e.g. an HTTP code or a load time in ms. */
  info: string | number | null;
}

export interface SemrushSiteAuditIssuePages {
  total: number;
  issue_id: number;
  data: SemrushSiteAuditIssuePage[];
}
