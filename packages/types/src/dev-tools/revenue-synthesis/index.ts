// packages/types/src/dev-tools/revenue-synthesis/index.ts

// Moved from apps/server/src/modules/dev-tools/revenue-synthesis/campaignId.ts, apps/server/src/modules/dev-tools/revenue-synthesis/changeConfirmation.ts, apps/server/src/modules/dev-tools/revenue-synthesis/ga4DailyPull.ts, apps/server/src/modules/dev-tools/revenue-synthesis/ga4DailyStore.ts, apps/server/src/modules/dev-tools/revenue-synthesis/ga4PeriodChannels.ts, apps/server/src/modules/dev-tools/revenue-synthesis/periodLiveSpine.ts, apps/server/src/modules/dev-tools/revenue-synthesis/regimeChanges.ts

export interface ChangeRowCampaignInput {
  campaign_id?: number | string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  resource_name?: string | null;
  /** Optional — many rows encode "Campaign ID: …" only in the description. */
  change_description?: string | null;
  // Callers pass raw mysql2 rows, which carry columns beyond the four read here.
  // Without this the all-optional shape is a weak type and a RowDataPacket is rejected.
  [column: string]: unknown;
}

/** Daily campaign-grain row, as `fetchCampaignGrainDaily` returns it. */
export interface GrainDay {
  campaignId: string;
  date: string;
  convValue: number;
  cost: number;
}

export interface RegimeConfirmation {
  /** Return on ad spend after the date against before it, in percent. */
  stepPct: number | null;
  /** Week-to-week variation of the before-period, as a percentage of its mean. */
  cvPct: number | null;
  /**
   * The smallest step these two windows could have told apart from noise. Carried out to the
   * proposal as the test's target lift, so a test is sized to what the account can resolve rather
   * than to the 10% default.
   */
  mdePct: number | null;
  weeksBefore: number;
  weeksAfter: number;
  verdict: 'moved' | 'below_noise' | 'not_enough_data';
  /** One line for the UI, in the reader's language. */
  plain: string;
}

export type Ga4DailyPullSite = {
  websiteId: number;
  websiteName: string;
  ga4Property: string;
};

export type Ga4DailyPullResult = {
  sitesAttempted: number;
  sitesOk: number;
  sitesFailed: number;
  rowsUpserted: number;
  errors: string[];
};

export type Ga4DailyRow = {
  websiteId: number;
  reportDate: string;
  channel: string;
  revenue: number;
  transactions: number;
  sessions: number;
  ga4PropertyId: string | null;
};

/** How a channel’s share relates to the sitewide gap (always positive magnitude in shareOfGapPct). */
export type Ga4ChannelShareRole = 'driver' | 'offset' | 'lift' | 'drag' | 'movement';

export type Ga4ChannelRow = {
  channel: string;
  tyRevenue: number;
  lyRevenue: number;
  deltaUsd: number;
  yoyPct: number | null;
  /** Magnitude as % of |sitewide Δ| — never negative. */
  shareOfGapPct: number | null;
  shareGapRole: Ga4ChannelShareRole | null;
};

export type Ga4PeriodBridge = {
  channels: Ga4ChannelRow[];
  sitewideTy: number;
  sitewideLy: number;
  sitewideDelta: number;
  sitewideYoyPct: number | null;
  source: 'ga4_daily_cache' | 'live_ga4';
};

export type WeeklyChannelLogDiff = {
  week: string;
  ga4SitewideLogdiff: number | null;
  chPaidSearchLogdiff: number | null;
  chDirectLogdiff: number | null;
  chPaidShoppingLogdiff: number | null;
};

export type Ga4DrillDiagnostic = {
  kind: Ga4DrillDiagnosticKind;
  message: string;
  dollarsUsd: number | null;
};

export type Ga4ChannelSourceMediumDrill = {
  channel: string;
  ga4ChannelFilter: string;
  window: { from: string; to: string };
  channelTyRevenue: number;
  channelLyRevenue: number;
  channelDeltaUsd: number;
  rows: Array<{
    sourceMedium: string;
    tyRevenue: number;
    lyRevenue: number;
    deltaUsd: number;
    yoyPct: number | null;
    shareOfChannelGapPct: number | null;
    shareGapRole: Ga4ChannelShareRole | null;
  }>;
  diagnostics: Ga4DrillDiagnostic[];
};

/** Matrix-shaped Ads week row used by periodAttribution. */
export type LiveMatrixRow = {
  website_id: number;
  week_start: string;
  ads_cv: number | null;
  ads_cost: number | null;
  ads_clicks: number | null;
  ads_cvr: number | null;
  ads_cv_yoy_pct: number | null;
  ads_cv_delta: number | null;
  ga4_revenue: number | null;
  ga4_revenue_yoy_pct: number | null;
  ga4_revenue_delta: number | null;
};

export type RegimeField = 'target_roas' | 'budget' | 'cpc_bid' | 'status' | 'spend' | 'launch';

export interface RegimeChange {
  /** YYYY-MM-DD. Use directly as a time-series treatment date. */
  date: string;
  kind: 'edit_cluster' | 'spend_step' | 'campaign_launch';
  field: RegimeField;
  /** One-line description for the UI. */
  label: string;
  /** Campaigns moved together (edit clusters only). */
  campaignsAffected: number | null;
  /**
   * Which campaigns moved, so the outcome can be read on those and not on the account.
   *
   * Empty means the change was account-wide -- a spend step, or a launch, whose campaigns have no
   * before-period by definition. Both are read across everything instead.
   */
  campaignIds: string[];
  /**
   * The same campaigns by name, which is what the A/B tool's campaign filter matches on
   * (`campaign.name IN (...)`). Empty when any one of them could not be named: filtering on a
   * partial list would measure some of the change and report it as all of it.
   */
  campaignNames: string[];
  /**
   * Whether anything actually moved after this date, measured before the ranking rather than
   * reported under it. Null when the Ads grain was unavailable.
   */
  confirmation: RegimeConfirmation | null;
  /** Step size vs the prior run-rate, percent (spend steps only). */
  magnitudePct: number | null;
  /**
   * Same week last year, percent (spend steps only). This is what separates a decision from a
   * season: a Q4 ramp steps off its own run-rate every year, so it moves against the trailing
   * weeks but not against last year. Null when there is no prior-year week to compare.
   */
  yoyPct: number | null;
  /** Weeks the step held in the same direction (spend steps only). */
  sustainedWeeks: number | null;
  /** Days of data after the date — a treatment date needs enough after-period to measure. */
  afterDays: number;
  /** False when the after-period is too short to run a time series on yet. */
  measurable: boolean;
  /** Rank score — higher is a better treatment date. */
  score: number;
  /**
   * Days until the next intervention lands. A seasonal check measures everything that happened
   * after its date, so a second change arriving three weeks later gets measured as part of the
   * first and the report cannot separate them. Null when nothing follows.
   */
  cleanWindowDays: number | null;
  /** The intervention that ends the clean window, when there is one. */
  contaminatedBy: { date: string; label: string } | null;
  /** Ads segment the affected campaigns sit in, from their channel types. */
  adsSegment: 'whole_account' | 'product' | 'non_product_search' | null;
  /** Campaign types seen, most common first. */
  channelTypes: string[];
}

export type Ga4DrillDiagnosticKind =
  | 'case_variants'
  | 'self_referral'
  | 'unattributed_growth'
  | 'platform_split'
  | 'single_source';
