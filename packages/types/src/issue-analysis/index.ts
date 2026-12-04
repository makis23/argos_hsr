// packages/types/src/issue-analysis/index.ts
//
// Types for the Issue Analysis research tool (Dev Tools): browse stored issues, record the
// analyst's cause (issue_causes), and run models over an issue's context (issue_ai_analyses).

import type { IssueSeverity, IssueStatus } from '../jobs/issues';

// ── Enums ────────────────────────────────────────────────────────────────────

export type IssueAnalysisTask = 'explain_cause' | 'group_issues';

export type IssueAnalysisProvider = 'anthropic' | 'gemini' | 'deepseek';

export type IssueAnalysisRunStatus = 'succeeded' | 'failed';

export type IssueCauseRating = 'correct' | 'partial' | 'wrong';

export type IssueAnalysisConfidence = 'low' | 'medium' | 'high';

// ── Issue list ───────────────────────────────────────────────────────────────

export interface IssueListItem {
  fingerprint: string;
  checkKey: string;
  clientId: number;
  websiteId: number | null;
  websiteName: string | null;
  clientName: string | null;
  status: IssueStatus;
  severity: IssueSeverity;
  title: string;
  entityType: string;
  entityId: string | null;
  firstSeen: string;
  lastSeen: string;
  occurrenceCount: number;
  reopenCount: number;
  hasCause: boolean;
  analysisCount: number;
}

export interface IssueListFilters {
  checkKey?: string;
  websiteId?: number;
  status?: IssueStatus;
  search?: string;
}

export interface IssueListResponse {
  issues: IssueListItem[];
  /** Every check_key that has issues, for the filter. */
  checkKeys: string[];
  /** Websites that have issues, for the filter. */
  websites: Array<{ id: number; name: string }>;
  /** True when the list was capped. */
  truncated: boolean;
}

// ── Context given to a model ─────────────────────────────────────────────────

export interface IssueContextMeasure {
  key: string;
  value: number;
  prev: number | null;
}

export interface IssueContextIssue {
  fingerprint: string;
  checkKey: string;
  status: IssueStatus;
  severity: IssueSeverity;
  prevSeverity: IssueSeverity | null;
  title: string;
  rationale: string;
  entityType: string;
  entityId: string | null;
  firstSeen: string;
  lastSeen: string;
  closedAt: string | null;
  occurrenceCount: number;
  reopenCount: number;
  payload: unknown;
  measures: IssueContextMeasure[];
}

export interface IssueContextClient {
  clientId: number;
  clientName: string | null;
  websiteId: number | null;
  websiteName: string | null;
  domain: string | null;
}

/** The check's fixed definition, plus a plain description of its payload fields. */
export interface IssueContextCheck {
  checkKey: string;
  module: string;
  area: string;
  issueClass: string;
  grain: string;
  sourceSystem: string;
  primaryMeasureKey: string;
  nextStep: string;
  payloadNotes: string;
}

export interface IssueContextObservation {
  observedAt: string;
  severity: IssueSeverity;
  measures: Record<string, number>;
}

export interface IssueContextRelatedIssue {
  fingerprint: string;
  checkKey: string;
  status: IssueStatus;
  severity: IssueSeverity;
  title: string;
  entityType: string;
  entityId: string | null;
  firstSeen: string;
  lastSeen: string;
}

export interface IssueContextChange {
  /** As stored from the Google Ads change history. */
  changedAt: string;
  accountId: string | null;
  resourceType: string | null;
  operationType: string | null;
  campaignName: string | null;
  changedFields: string | null;
  description: string | null;
  oldValue: string | null;
  newValue: string | null;
  userEmail: string | null;
}

/** An analyst-written cause of another issue from the same check, used as an example. */
export interface IssueContextPastCause {
  checkKey: string;
  title: string;
  rationale: string;
  causeCategory: string | null;
  causeText: string;
}

/** A product attribute that differs between two snapshots. */
export interface IssueProductChange {
  attribute: string;
  before: string | null;
  after: string | null;
}

/** One Merchant Center item-level issue on a product. */
export interface IssueProductIssue {
  code: string;
  servability: string | null;
  attributeName: string | null;
  destination: string | null;
  shortDescription: string | null;
  detailedDescription: string | null;
  documentation: string | null;
  applicableCountries: string[];
}

/** A product from the Merchant Center BigQuery export, as of the latest snapshot. */
export interface IssueAffectedProduct {
  productId: string;
  offerId: string;
  title: string | null;
  link: string | null;
  imageLink: string | null;
  targetCountry: string | null;
  feedLabel: string | null;
  channel: string | null;
  availability: string | null;
  price: string | null;
  salePrice: string | null;
  salePriceStart: string | null;
  salePriceEnd: string | null;
  brand: string | null;
  gtin: string | null;
  productType: string | null;
  issues: IssueProductIssue[];
  /** Codes that disapprove it for Shopping. */
  disapprovedCodes: string[];
  /** First snapshot date of the current disapproval streak; null when it predates the history. */
  disapprovedSince: string | null;
  /** Attributes that changed between the day before disapprovedSince and that day. */
  changesBeforeDisapproval: IssueProductChange[];
  /** Attributes that changed on any day of the history window. */
  attributesChangedInHistory: string[];
}

export interface CheckLandingPageRequest {
  productId: string;
}

export interface IssueProductsResponse {
  merchantId: string;
  /** 'YYYY-MM-DD' of the latest BigQuery snapshot. */
  snapshotDate: string;
  /** How many days of history the onset and changes were computed from. */
  historyDays: number;
  /** 'disapproved': every product disapproved for Shopping. 'listed': the products named in the issue payload. */
  mode: 'disapproved' | 'listed';
  total: number;
  products: IssueAffectedProduct[];
  truncated: boolean;
}

/**
 * A product's landing page compared with its feed price: the price in the page HTML (markup)
 * and the prices visible after JavaScript runs (rendered, what shoppers and Google's crawler see).
 */
export interface IssueLandingPageCheck {
  productId: string;
  offerId: string;
  url: string;
  checkedAt: string;
  /** Sale price when the feed has one, else the price. */
  feedPrice: string | null;
  httpStatus: number | null;
  /** From JSON-LD offers, itemprop="price" or product:price:amount meta tags. */
  markupPrices: string[];
  /** Amounts visible on the rendered page, from price elements first; null when rendering was unavailable. */
  renderedPrices: string[] | null;
  /** Short labelled texts around rendered prices, e.g. "Kit Price: $3,101.97". */
  renderedPriceLabels: string[];
  markupMatchesFeed: boolean | null;
  renderedShowsFeedPrice: boolean | null;
  error: string | null;
}

export interface IssueLandingPageSummary {
  checked: number;
  markupMatchesFeed: number;
  renderedShowsFeedPrice: number;
  renderedDiffers: number;
  failed: number;
  /** Set when headless rendering is not available on this server. */
  renderingUnavailable: string | null;
}

/** GET /issues/:fingerprint/products — null products with a note when there are none to show. */
export interface IssueProductsResult {
  products: IssueProductsResponse | null;
  note: string | null;
}

export interface IssueContextProductIssueCount {
  code: string;
  description: string | null;
  attributeName: string | null;
  products: number;
  countries: string[];
}

/** Product-level evidence from the Merchant Center BigQuery export. */
export interface IssueContextProducts {
  merchantId: string;
  snapshotDate: string;
  historyDays: number;
  mode: 'disapproved' | 'listed';
  total: number;
  byIssueCode: IssueContextProductIssueCount[];
  /** How many of the products became disapproved on each date (from the daily snapshots). */
  onset: Array<{ date: string; products: number }>;
  /** Products whose disapproval started before the history window. */
  onsetBeforeHistory: number;
  /**
   * Attributes that changed between the day before and the first day of each product's
   * disapproval — only that one-day step, not the whole history.
   */
  changedOnDayBeforeDisapproval: Array<{ attribute: string; products: number }>;
  /** Attributes that changed on any day of the history window, per number of affected products. */
  changedAnytimeInHistory: Array<{ attribute: string; products: number }>;
  /** Landing pages of the examples compared with the feed; null when not checked. */
  landingPageChecks: IssueLandingPageCheck[] | null;
  landingPageSummary: IssueLandingPageSummary | null;
  /** A few products per top issue code, with what changed before each was disapproved. */
  examples: Array<Pick<IssueAffectedProduct,
    'offerId' | 'title' | 'link' | 'targetCountry' | 'availability' | 'price' | 'salePrice' |
    'salePriceStart' | 'salePriceEnd' | 'disapprovedCodes' | 'disapprovedSince' | 'changesBeforeDisapproval'>>;
}

export interface IssueContextFeedExport {
  exportId: number;
  collectionName: string;
  exportName: string;
  merchantId: string;
  isEnabled: boolean;
  lastRunStatus: string | null;
  lastRunAt: string | null;
}

export interface IssueContextFeedEvent {
  at: string;
  collectionName: string;
  type: string;
  description: string;
  status: string;
}

export interface IssueContextTransformerChange {
  collectionName: string;
  name: string;
  isEnabled: boolean;
  updatedAt: string;
  condition: string | null;
  actions: string | null;
}

/** The Feed Data Tool pipeline that pushes this website's products to Merchant Center. */
export interface IssueContextFeedPipeline {
  exports: IssueContextFeedExport[];
  /** Export runs per day in the window. */
  exportRunsByDay: Array<{ date: string; runs: number; failed: number; rowsUpserted: number; rowsDeleted: number }>;
  /** Transformer changes, schema changes, deletions and failures; routine completions are only counted. */
  events: IssueContextFeedEvent[];
  routineRunsInWindow: number;
  /** Transformer activity per day, so bulk imports stand out even when the lists are capped. */
  transformerChangesByDay: Array<{ date: string; created: number; modified: number; deleted: number }>;
  /** Transformers created or edited in the window, with their rules. */
  transformersChanged: IssueContextTransformerChange[];
}

export interface IssueAnalysisContext {
  issue: IssueContextIssue;
  client: IssueContextClient;
  check: IssueContextCheck | null;
  /** Oldest first. */
  observations: IssueContextObservation[];
  relatedIssues: IssueContextRelatedIssue[];
  /** Newest first, capped. */
  changeHistory: IssueContextChange[];
  /** Rows in the window, before the cap and the check's resource-type filter. */
  changeHistoryTotal: number;
  /** Resource types kept for this check; null = all. */
  changeHistoryResourceTypes: string[] | null;
  /** Every change in the window counted by resource type, including filtered-out ones. */
  changeHistoryByType: Array<{ resourceType: string; changes: number }>;
  /** Merchant Center products behind the issue; null when not applicable or unavailable. */
  products: IssueContextProducts | null;
  /** The feed pipeline into this website's Merchant Center accounts; null when none is linked. */
  feedPipeline: IssueContextFeedPipeline | null;
  /** Why a data source is missing or partial, so the model doesn't read absence as evidence. */
  dataNotes: string[];
  pastCauses: IssueContextPastCause[];
  /** The window used for related issues, change history and the feed pipeline, 'YYYY-MM-DD'. */
  window: { from: string; to: string };
}

// ── Aliasing ─────────────────────────────────────────────────────────────────

export type IssueAliasKind = 'client' | 'website' | 'domain' | 'account' | 'person';

export interface IssueAliasEntry {
  kind: IssueAliasKind;
  real: string;
  alias: string;
}

/** Something to alias: `key` is what the alias is derived from (an id), `values` the texts to replace. */
export interface IssueAliasSeed {
  kind: IssueAliasKind;
  key: string;
  values: string[];
}

/** What the context builder returns: the context plus everything in it that must be aliased. */
export interface IssueContextBuild {
  context: IssueAnalysisContext;
  seeds: IssueAliasSeed[];
}

// ── Cause (the analyst textbox) ──────────────────────────────────────────────

export interface IssueCause {
  fingerprint: string;
  causeCategory: string | null;
  causeText: string;
  updatedBy: number | null;
  updatedByName: string | null;
  updatedAt: string;
}

export interface SaveIssueCauseRequest {
  causeCategory?: string | null;
  causeText: string;
}

// ── Model output ─────────────────────────────────────────────────────────────

export interface IssueAnalysisEvidence {
  /** Which part of the context it comes from, e.g. "observations" or "changeHistory". */
  source: string;
  detail: string;
}

/** Where in the chain the cause sits. */
export type IssueCauseLayer =
  | 'website'
  | 'feed_source'
  | 'feed_pipeline'
  | 'merchant_center'
  | 'google_ads'
  | 'tracking'
  | 'unknown';

export interface IssueAnalysisTimelineEntry {
  /** A date or date-time as it appears in the data. */
  at: string;
  event: string;
  source: string;
}

export interface IssueAnalysisRuledOut {
  source: string;
  reason: string;
}

/** The structured answer every provider is asked for (explain_cause). */
export interface IssueAnalysisAnswer {
  summary: string;
  likelyCause: string;
  causeCategory: string;
  confidence: IssueAnalysisConfidence;
  evidence: IssueAnalysisEvidence[];
  alternativeCauses: string[];
  suggestedChecks: string[];
  dataGaps: string[];
  /** v2+. Missing on runs from explain_cause.v1. */
  layer?: IssueCauseLayer;
  timeline?: IssueAnalysisTimelineEntry[];
  ruledOut?: IssueAnalysisRuledOut[];
}

export interface IssueAnalysisRating {
  cause: IssueCauseRating | null;
  grounded: boolean | null;
  /** 1-5. */
  useful: number | null;
  notes: string | null;
  ratedBy: number | null;
  ratedAt: string | null;
}

export interface IssueAnalysisRecord {
  analysisId: number;
  task: IssueAnalysisTask;
  fingerprint: string | null;
  provider: IssueAnalysisProvider;
  model: string;
  promptVersion: string;
  status: IssueAnalysisRunStatus;
  errorMessage: string | null;
  /** Decoded (real names). Null when the run failed or the answer didn't parse. */
  answer: IssueAnalysisAnswer | null;
  /** Decoded raw text of the model's reply. */
  responseText: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Null when this provider/model has no price in the table. */
  costUsd: number | null;
  latencyMs: number | null;
  rating: IssueAnalysisRating;
  createdBy: number | null;
  createdAt: string;
}

export interface IssueAnalysisDetail {
  /** Real values, for the analyst. */
  context: IssueAnalysisContext;
  /** Exactly what a model receives: the same context with aliases applied. Null without an alias secret. */
  aliasedContext: IssueAnalysisContext | null;
  aliases: IssueAliasEntry[];
  /** Why aliasing is unavailable (and runs are refused), when it is. */
  aliasError: string | null;
  cause: IssueCause | null;
  analyses: IssueAnalysisRecord[];
}

export interface RunIssueAnalysisRequest {
  provider: IssueAnalysisProvider;
  model: string;
}

export interface RateIssueAnalysisRequest {
  cause?: IssueCauseRating | null;
  grounded?: boolean | null;
  useful?: number | null;
  notes?: string | null;
}

// ── Providers ────────────────────────────────────────────────────────────────

export interface IssueAnalysisModelOption {
  id: string;
  label: string;
}

export interface IssueAnalysisProviderInfo {
  provider: IssueAnalysisProvider;
  label: string;
  /** False when its API key is not set on this server. */
  configured: boolean;
  models: IssueAnalysisModelOption[];
  /** Set when the model list could not be loaded. */
  error: string | null;
}

// ── Enrichment (server internals; types live here per CLAUDE.md) ─────────────

/** How the analysis treats one check: what to tell the model and which data to add. */
export interface IssueAnalysisCheckProfile {
  payloadNotes: string;
  /** Change history resource types worth showing for this check; null = all. */
  changeResourceTypes: string[] | null;
  /** Which Merchant Center products to load: all Shopping-disapproved ones, those listed in the payload, or none. */
  products: 'disapproved' | 'listed' | null;
}

/** One product in one daily snapshot of the BigQuery export. */
export interface IssueProductSnapshot {
  date: string;
  productId: string;
  /** The attributes compared across days, as display strings. */
  attributes: Record<string, string | null>;
  disapprovedCodes: string[];
}

/** USD per million tokens. Output includes thinking tokens. */
export interface IssueAnalysisModelPrice {
  input: number;
  output: number;
  /** A higher rate for the whole request when the prompt is longer than `above` tokens. */
  longContext?: { above: number; input: number; output: number };
}

// ── Provider adapters (server internals; types live here per CLAUDE.md) ──────

export interface IssueAnalysisProviderRequest {
  model: string;
  system: string;
  user: string;
  /** JSON schema for the answer. */
  schema: Record<string, unknown>;
}

export interface IssueAnalysisProviderResult {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface IssueAnalysisProviderAdapter {
  provider: IssueAnalysisProvider;
  label: string;
  configured(): boolean;
  listModels(): Promise<IssueAnalysisModelOption[]>;
  /** Throws on API errors, refusals and truncated output. */
  run(request: IssueAnalysisProviderRequest): Promise<IssueAnalysisProviderResult>;
}
