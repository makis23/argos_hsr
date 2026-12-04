// packages/types/src/searchTermGrader/fact.ts

/**
 * One row in argos-31415.search_term_grader.search_terms_daily.
 * Field names match the BigQuery column names exactly so JSONL load files
 * can be written from these objects with no transformation.
 */
export interface SearchTermDailyFactRow {
  website_id: string;
  site_id: string | null;
  google_account_id: string;
  date: string;                 // 'YYYY-MM-DD'
  campaign_name: string;
  ad_group_name: string | null;
  search_term: string;
  match_type: string | null;
  impressions: number;
  clicks: number;
  conversions: number;
  cost: number;
  revenue: number;
  ingested_at: string;          // ISO timestamp
}


/**
 * A per-analysis destination table in BigQuery that holds the aggregated
 * n-gram result. Referenced by (websiteId, dateRangeLabel, ngramSize,
 * optionsHash) — same inputs = same table = cache hit.
 */
export interface AnalysisDescriptor {
  analysisId: string;         // stable id of this analysis run
  destinationTable: string;   // fully-qualified BQ table name
  totalRows: number;
  runTimestamp: number;
  websiteId: string;
  dateRangeLabel: string;
  ngramSize: number;
  createdAt: string;          // ISO
}

/**
 * A single aggregated n-gram row exactly as the UI expects it.
 * Field names match the existing AggregatedNgramRow contract so the
 * frontend does not change.
 */
export interface AggregatedNgramRow {
  ngram: string;
  impressions: number;
  clicks: number;
  conversions: number;
  revenue: number;
  cost: number;
  ctr: number;
  cpc: number;
  vpc: number;
  grossProfit: number;
  cos: number | null;
  campaigns: string[];
}
export interface GranularNgramData {
  ngram: string;
  sourceTerm: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  conversions: number;
  cost: number;
  revenue: number;
}

// Moved from apps/server/src/modules/dev-tools/search-term-grader/SearchTermGraderService.ts, apps/server/src/modules/dev-tools/search-term-grader/cron-runner.ts

export interface UploadParams {
  websiteName: string;
  dateRangeLabel: string;
  ngramSize: number;
}

export interface FetchOptions {
  campaignConcurrency?: number;
  flushTarget?: {
    runTimestamp: number;
    dateRangeLabel: string;
    ngramSize: number;
  };
}

export interface AggregateOptions {
  blacklist?: string[];
  selectedCampaigns?: string[] | null; // null/empty = no campaign filtering
  minClicks?: number;
  minCos?: number; // fraction (0.1 = 10%)
  previewSize?: number;
}

export interface PaginateOptions {
  blacklist?: string[];
  selectedCampaigns?: string[] | null;
  minClicks?: number;
  minCos?: number;
  ngramFilter?: string;
  numericFilters?: Partial<Record<
    'impressions' | 'clicks' | 'conversions' | 'revenue' | 'cost' |
    'ctr' | 'cpc' | 'vpc' | 'cos' | 'grossProfit',
    { min?: string; max?: string }
  >>;
  sortKey?: keyof AggregatedNgramRow | null;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface PaginateResult {
  rows: AggregatedNgramRow[];
  totalRows: number;
  page: number;
  pageSize: number;
  runTimestamp: number | null;
}

export interface CronRunOptions {
  jobType: 'backfill' | 'daily';
  windowDays: number;
  taskConcurrency: number;
  delayBetweenBatchesMs: number;
  freshnessSkipDays?: number;
}

export interface CronRunResult {
  totalAccounts: number;
  processedAccounts: number;
  skippedAccounts: number;
  failedAccounts: number;
  totalRowsIngested: number;
  executionTimeMs: number;
  targetedSiteIds: string[] | null;
  outcomes: AccountRunOutcome[];
}

export interface AccountRunOutcome {
  googleAccountId: string;
  websitesInAccount: number;
  status: 'success' | 'failed' | 'skipped';
  rowsIngested: number;
  campaignsScanned: number;
  campaignsFiltered: number;
  durationMs: number;
  errorMessage?: string;
}
