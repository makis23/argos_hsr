// packages/types/src/ab-testing/index.ts
import type { AbSegmentOptionLists } from '../index';

import type { AbSegmentAxes } from './segmentation';

export interface TestDraft {
  client: string;
  website: string;
  websiteId: number | null;
  testType: string;
  testName: string;
  dataSource: string;
  granularity: string;
  productListType: string;
  productIds: string[];
  country: string;
  /** GA4 channel key, or Ads delivery split when dataSource is google_ads (geo/product). */
  channelFilter: string;
  splitMetric: string;
  numGroups: number;
  holdout: number;
  targetLift: number;
  slackDays: string[];
  slackChannel: string;
  startDate?: string;
  launchedAt?: string;
  powerEstDays?: number | null;
  // Time Series specific fields
  treatmentDate?: string;
  beforeLookbackMonths?: number;
  forecastEnabled?: boolean;
  /**
   * The metric the verdict is judged on, chosen at setup. Stored in
   * `ab_tests.optimization_metric`, which has existed all along and was never read.
   */
  primaryMetric?: string;
  /** Supporting metrics shown as context. The verdict never depends on them. */
  supportingMetrics?: string[];
  /**
   * The size of change worth detecting, in percent. Stored in `ab_tests.target_lift_pct`, which
   * is currently written as a literal 0 for every time-series test. It is what turns "inconclusive"
   * into either "nothing there" or "not yet", and it is what an expected call date is computed from.
   */
  targetLiftPct?: number;
  tsSegmentFilterType?: string;
  tsSegmentFilterValue?: string;
  tsEndDate?: string;
  /**
   * Per-metric end dates, keyed by metric. Absent entries fall back to tsEndDate.
   *
   * One end date for the whole test forces every metric to the length the slowest one needs. On
   * Dungarees click-through is likely to settle in about 48 days while conversion value needs over
   * 300, so a single date either calls click-through months after it was readable or reads
   * conversion value long before it can say anything. They are pre-registered per metric for the
   * same reason the test has an end date at all: a stopping point chosen after seeing the numbers
   * is not a stopping point.
   *
   * Persisted at launch in the before_periods JSON envelope (alongside supportingMetrics). Legacy
   * rows without that map are seeded from the single end_date on reopen.
   */
  tsMetricEndDates?: Record<string, string>;
  /**
   * Per-metric target lift, keyed by metric. Absent entries fall back to targetLiftPct.
   *
   * The size worth acting on is not one number across metrics: 5% on click-through rate is a
   * routine feed result, while 5% on conversion value is beyond what most of these accounts can
   * resolve at all. A single target forced the same bar onto both, which either made the rate test
   * needlessly long or made the revenue test impossible and only said so after it was configured.
   */
  tsMetricTargetLifts?: Record<string, number>;
  // Gap handling: the before-period date ranges (usable segments from validation) the user chose as
  // the baseline. Sent to the run so days outside them (gaps / unselected segments) are dropped.
  // undefined = no gap scan yet / use the whole lookback window unchanged.
  tsSelectedPeriods?: TimeSeriesBeforePeriod[];
  /** Multi-axis segment cuts (Device, Campaign, Brand, Ads campaign type, …). */
  segmentAxes?: AbSegmentAxes;
  dbTestId?: number;
  // Set when opening Split Preview to review a launched/completed test from its report.
  // Suppresses all mutating actions (launch, save, alternate split, unit exclude/restore)
  // and the new-analysis fallback — the split is frozen after launch.
  readOnly?: boolean;
}

export interface TestRow {
  id: number;
  name: string;
  client: string;
  website: string;
  type: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  groups?: number;
  powerEstDays?: number;
  _apiId?: number;
  draft?: TestDraft;
  dataSource?: string; // 'ga4' | 'google_ads' — carried from the list so reports relabel (#779 3b)
  websiteId?: number;
  // Time-series config, carried so a launched TS report can be re-viewed from the list.
  treatmentDate?: string | null;
  lookbackMonths?: number | null;
  forecastEnabled?: boolean;
  channelValue?: string | null;
  tsEndDate?: string | null;
  /** Gap-trimmed baseline segments frozen at launch (time_series only). */
  beforePeriods?: TimeSeriesBeforePeriod[] | null;
}

export interface AbTestListItem {
  id: number;
  name: string;
  clientName: string;
  websiteId: number;
  websiteName: string;
  testType: 'geo' | 'product' | 'time_series';
  dataSource: string;
  numGroups: number;
  status: string;
  startDate: string | null;
  launchedAt: string | null;
  generationId: number | null;
  powerEstDays: number | null;
  compositeRmse: number | null;
  analysisStartDate: string | null;
  analysisEndDate: string | null;
  // Time-series config (null for geo/product) — used to rebuild the draft when re-opening a
  // launched time-series test from the list.
  treatmentDate?: string | null;
  lookbackMonths?: number | null;
  forecastEnabled?: boolean | null;
  channelValue?: string | null;
  tsEndDate?: string | null;
  beforePeriods?: TimeSeriesBeforePeriod[] | null;
  /**
   * Device / brand / campaign-type cuts the test was built with, when the database stores them.
   * Undefined on rows written before the column existed, which reads the same as "no cuts".
   */
  segmentAxes?: AbSegmentAxes | null;
  /**
   * What the test is judged on, chosen at setup. Null on rows launched before the setup screen
   * asked for them, which the report reads as "use the default for this source".
   */
  primaryMetric?: string | null;
  /**
   * Supporting metrics chosen at setup. `null` on legacy launches (before they were persisted);
   * `[]` means primary only. Stored in the before_periods JSON envelope.
   */
  supportingMetrics?: string[] | null;
  /**
   * Per-metric measured-through dates from setup, when persisted. Absent on legacy launches —
   * View Report then seeds from `tsEndDate`.
   */
  tsMetricEndDates?: Record<string, string> | null;
  targetLiftPct?: number | null;
}

export interface AbTestGroup {
  id: number;
  groupIndex: number;
  groupRole: 'control' | 'test' | 'holdout';
  groupLabel: string;
  unitCount: number;
  baselineSessions: number;
  baselineTransactions: number;
  baselineRevenue: number;
}

export interface AbTestMoe {
  horizonDays: number;
  metric: string;
  moePct: number;
}

export interface AbTestSplitUnit {
  unitValue: string;
  groupRole: 'control' | 'test' | 'holdout';
  baselineRevenue: number;
  baselineTransactions: number;
}

export interface AbTestSplitPreview {
  testId: number;
  generationId: number;
  powerEstDays: number | null;
  analysisStartDate: string;
  analysisEndDate: string;
  groups: AbTestGroup[];
  moe: AbTestMoe[];
  balanceScore: number;
  revenueDiffPct: number;
  purchasesDiffPct: number;
  totalRevenue: number;
  totalUnits: number;
  units: AbTestSplitUnit[];
  clusterWarning: string | null;
  autoExcludedUnits: string[];
}

export interface AbTestSnapshot {
  date: string;
  groupId: number;
  sessions: number;
  transactions: number;
  revenue: number;
  unitsReporting: number;
  unitsTotal: number;
}

export interface AbTestStatResult {
  groupId: number;
  metric: string;
  controlTotal: number;
  testTotal: number;
  liftPct: number;
  /**
   * Control's own change against its baseline, %. `liftPct` is the gap between the two groups'
   * growth rates; dividing it by (1 + controlGrowthPct/100) gives the lift over the counterfactual.
   * Null on rows written before the column existed, or by a Python build that predates it.
   */
  controlGrowthPct: number | null;
  ciLowerPct: number;
  ciUpperPct: number;
  statusLabel: string;
  isSignificant: boolean;
  daysInTest: number;
}

export interface AbTestReport {
  testId: number;
  generationId: number;
  powerEstDays: number | null;
  groups: Omit<AbTestGroup, 'unitCount'>[];
  snapshots: AbTestSnapshot[];
  results: AbTestStatResult[];
}

export interface AbTestYoySnapshot {
  date: string;
  groupId: number;
  revenue: number;
  transactions: number;
  sessions: number;
}

export interface AbTestYoyData {
  testId: number;
  testType: 'geo' | 'product';
  testStartDate: string;
  groups: { groupId: number; groupRole: string; groupLabel: string }[];
  snapshots: AbTestYoySnapshot[];
}

export interface AbTestValidationResult {
  supported: boolean;
  reason?: string;
  monthsAvailable?: number | null;
  unitCount?: number | null;
  totalRevenue?: number | null;
  totalTransactions?: number | null;
  totalSessions?: number | null;
  dominantUnit?: { name: string; pct: number } | null;
  lastDataMonth?: string | null;
  zeroBaselineCount?: number | null;
  parallelTrendsScore?: number | null;
  // Detected site-wide data gaps in the baseline (tracking outages). Informational for splits: a
  // gap cancels out of the difference-in-differences lift, so it does not bias the result — it only
  // affects the recommended-duration/power estimate. Empty/absent = none detected.
  gapPeriods?: TimeSeriesGapPeriod[];
}

export interface TimeSeriesSpikeDay {
  date: string;
  revenue: number;
  zScore: number;
}

export interface TimeSeriesGapPeriod {
  startDate: string;
  endDate: string;
  days: number;
}

// A contiguous run of usable (non-gap) days in the before-period, separated from other segments by
// a detected data gap. The user picks which segment(s) to use as the baseline.
export interface TimeSeriesSegment {
  index: number;
  startDate: string;
  endDate: string;
  days: number;
  months: number;
}

/** Usable before-period date range — persisted on time-series launch for View Report parity. */
export type TimeSeriesBeforePeriod = Pick<TimeSeriesSegment, 'startDate' | 'endDate'>;

/**
 * The after-period against the same calendar window a year earlier (shifted 364 days so weekdays
 * align). This is the honest fallback when the forecast is unreliable: the raw before → after
 * change compares a whole-lookback daily average against a short window, which on a seasonal
 * business reads as growth that is really just the season.
 */
export interface TimeSeriesYoyMatched {
  available: boolean;
  /** Why it is unavailable — always null when available. */
  reason: string | null;
  window: { from: string; to: string; days: number };
  lyWindow: { from: string; to: string; days: number };
  metrics: Record<
    string,
    {
      tyPerDay: number;
      lyPerDay: number;
      /** Null when the prior-year window had no volume to divide by. */
      deltaPct: number | null;
    }
  >;
}

/**
 * A stretch where visits surged but almost nobody bought.
 *
 * Sessions climbing while conversion collapses is not how demand grows, and it is not how a
 * promotion behaves either -- a discount keeps conversion and cuts order value, so the two are
 * distinguishable. It is how automated traffic looks. Dungarees ran four months of it in 2026:
 * Direct sessions went from ~120k a month to 839k at their peak while revenue per session fell
 * from $3.44 to $0.36, and the reports of the day duly announced that conversion had halved.
 *
 * Nothing here says the traffic IS bots -- that needs server logs. It says the conversion-rate
 * reading over this window cannot be trusted, which is the part that misleads.
 */
export interface TimeSeriesTrafficAnomaly {
  from: string;
  to: string;
  days: number;
  /** Daily sessions inside the stretch, against the series' own normal level. */
  sessionsPerDay: number;
  normalSessionsPerDay: number;
  /** Conversion rate inside the stretch, against normal. Percentages, not fractions. */
  conversionRatePct: number;
  normalConversionRatePct: number;
  /** Sessions above what the normal level would have produced over these days. */
  excessSessions: number;
  /** True when the stretch overlaps the measured after-period -- the case that distorts a result. */
  hitsAfterPeriod: boolean;
}

export interface TimeSeriesTrafficQuality {
  /** False when the series is too short or has no purchases to compare against. */
  checked: boolean;
  /** Why it could not be checked. Null when it was. */
  reason: string | null;
  anomalies: TimeSeriesTrafficAnomaly[];
  /** One plain sentence, ready to show. Null when nothing was found. */
  plain: string | null;
}

export interface TimeSeriesValidationResult {
  supported: boolean;
  reason?: string;
  beforePeriodStart: string;
  beforePeriodEnd: string;
  daysAvailable: number;
  // Absolute history available before the treatment date (earliest data point → treatment),
  // independent of the chosen lookback. Used to cap the lookback stepper. 0 when unknown.
  maxLookbackMonths: number;
  lastDataDate: string | null;
  staleData: boolean;
  staleDays: number;
  meanDailyRevenue: number;
  totalRevenue: number;
  spikeDays: TimeSeriesSpikeDay[];
  gapPeriods: TimeSeriesGapPeriod[];
  // Usable periods between detected gaps. Present (length ≥ 1) when the series was gap-scanned;
  // length > 1 means a gap split the before-period and the user should choose which periods to use.
  segments?: TimeSeriesSegment[];
  /**
   * True when channel/axis filters made the series sparse: gap rules ignore
   * “sessions but $0” (normal for thin segments) and only flag very long zero runs.
   */
  gapDetectionRelaxed?: boolean;
  /**
   * Day-to-day variation of the before-period, per metric, so setup can say how long a test on
   * that metric would need — and say up front when the effect being looked for is smaller than
   * the account's own noise will ever resolve.
   *
   * `cvPct` is the coefficient of variation: daily standard deviation as a percentage of the daily
   * mean. Absent for metrics the source does not carry.
   */
  metricNoise?: Record<string, TimeSeriesMetricNoise>;
}

export interface TimeSeriesMetricNoise {
  meanDaily: number;
  /** Daily standard deviation as a percentage of the daily mean. */
  cvPct: number;
  /** Days in the before-period that carried a usable reading for this metric. */
  days: number;
}

// --- Google Ads data source (#779 Tier-3) ---
// These segments are available ONLY when dataSource === 'google_ads' (never GA4). Product vs
// non-product only exists in ad-platform data, so metrics here are native Google Ads
// (conversion value / conversions / cost), not GA4 revenue/sessions.
//   - whole_account:        All Ads
//   - product:              Ads using product data (Shopping + PMax product-in-Search)
//   - non_product_search:   Search text ads (no products) = Search total − product
export type GoogleAdsSegment = 'whole_account' | 'product' | 'non_product_search';

/**
 * Delivery split for Google Ads GEO / PRODUCT (Ads-native — not GA4 channel groups).
 * Same axis as GoogleAdsSegment; stored in TestDraft.channelFilter when dataSource === 'google_ads'.
 *   - all / sitewide: All Ads
 *   - product: Ads using product data (Shopping + PMax product)
 *   - non_product_search: Search text ads (no products)
 */
export type GoogleAdsDeliverySplit = 'all' | 'sitewide' | 'product' | 'non_product_search';

// One day of the Google Ads time-series, fed to the (metric-agnostic) Python forecast in place of
// the GA4 daily series. `convValue` maps to revenue, `conversions` to transactions.
export interface GoogleAdsSeriesRow {
  date: string; // YYYY-MM-DD
  convValue: number; // metrics.conversions_value
  conversions: number; // metrics.conversions
  cost: number; // metrics.cost_micros / 1e6
  impressions: number; // metrics.impressions
  clicks: number; // metrics.clicks
}

export {
  axisValueList,
  GA4_CHANNEL_SEGMENT_OPTIONS,
  GA4_CHANNEL_GROUP_VALUES,
  SEGMENT_DEVICE_OPTIONS,
  SEGMENT_NEW_VS_RETURNING_OPTIONS,
  SEGMENT_BRAND_OPTIONS,
  ADS_CAMPAIGN_TYPE_OPTIONS,
  ADS_DELIVERY_SPLIT_OPTIONS,
  ADS_SEARCH_PARTNERS_OPTIONS,
  ADS_CONVERSION_ACTION_OPTIONS,
  ADS_CAMPAIGN_TYPE_GAQL,
} from './segmentation';
export * from './segmentation';
export * from './campaign-touch-contrast';

export interface AbTestingPayload {
  clientId: string;
  websiteId: string;
  ga4PropertyId: string;
  baselineStartDate: string;
  baselineEndDate: string;
  testStartDate: string;
  testEndDate: string;
  splitType: 'product' | 'geo';
  geoSplit: {
    baseline: string[];
    test: string[];
  };
  metrics: string[];
}

export interface AcquisitionMetricsRow {
  date: string;
  sessionCampaignName: string;
  advertiserAdImpressions: number;
  advertiserAdClicks: number;
  advertiserAdCost: number;
  sessionKeyEventRate: number;
  purchaseRevenue: number;
  returnOnAdSpend: number;
}

export interface CampaignSummaryRow {
  sessionCampaignName: string;
  sessionCampaignId: string;
  sessionSource: string;
  sessionMedium: string;
  itemRevenue: number;
  itemsPurchased: number;
  sessions: number;
}

// Moved from apps/server/src/modules/dev-tools/ab-testing/adsDeliverySplit.ts, apps/client/src/modules/dev-tools/ab-testing/SegmentFilterControls.tsx, apps/client/src/modules/dev-tools/ab-testing/abApi.ts, apps/client/src/modules/dev-tools/ab-testing/deepLink.ts, apps/client/src/modules/dev-tools/ab-testing/incrementality.ts, apps/client/src/modules/dev-tools/ab-testing/metrics.ts

export type AdsDeliverySplit = 'all' | 'product' | 'non_product_search';

export type SegmentOptionsState = {
  loading: boolean;
  error: string | null;
  lists: AbSegmentOptionLists | null;
};

export interface TimeSeriesMetricResult {
  before_total: number;
  after_total: number;
  before_days: number;
  after_days: number;
  before_daily_avg: number;
  after_daily_avg: number;
  pct_change: number | null;
  vs_forecast_pct: number | null;
  // Bias-adjusted vs-forecast (seasonally adjusted + de-biased): (1+vs)(1+bias)-1. Primary read.
  vs_forecast_adjusted_pct?: number | null;
  // Formal significance of the bias-adjusted effect — out-of-sample backtest test (autocorrelation-
  // & bias-safe). Present only with a real forecast, >= 14 after-days, and enough history.
  significance?: Significance | null;
  /**
   * What could be producing the effect other than the change, computed by the forecast service.
   *
   * `baselineDriftPct` is how far the metric moved on its own across the baseline; `yoyDidPct` is
   * a model-free reading of the same window. Absent on a service that predates them, which reads
   * the same as "no reason to doubt the effect".
   */
  confounding?: {
    baseline_drift_pct?: number | null;
    yoy_did_pct?: number | null;
  } | null;
  status: string;
  // Per-metric forecast quality (holdout on this metric's own series). Falls back to the
  // report-level model_quality (revenue) when absent.
  model_quality?: ModelQuality | null;
  before_series: { date: string; value: number }[];
  after_series: { date: string; value: number }[];
  forecast: {
    dates: string[];
    point: number[];
    lower: number[];
    upper: number[];
    used_monthly?: boolean;
  } | null;
  // Forward projection past the observed after-period (planning estimate). Present only when
  // projectionMonths > 0. Band widens with horizon. "with-effect" line is derived client-side.
  projection?: {
    dates: string[];
    point: number[];
    lower: number[];
    upper: number[];
    months: number;
  } | null;
}

export interface ModelQuality {
  n_holdout: number;
  mape: number | null;
  mae: number;
  coverage: number;
  mean_interval_width: number;
  bias_pct: number;
  /** Stdev of leave-one-month-out bias folds (Fix 2/4). */
  bias_std?: number | null;
  /** Day-weighted monthly CV rows: { month, n_days, mape, bias_pct, coverage }. */
  bias_by_month?: {
    month: number;
    n_days: number;
    mape: number | null;
    bias_pct: number | null;
    coverage: number | null;
  }[];
  /**
   * False when no calendar month repeats substantially in the before-period, so month-of-year
   * skill cannot be cross-validated at all. One observation per month is zero degrees of freedom
   * — an unanswerable question, not a poorly performing model. Distinct from "measured and poor".
   */
  monthly_skill_assessable?: boolean;
  /** How many month-occurrences the CV could actually assess. */
  monthly_skill_months?: number;
  /**
   * True when the grade came from the prior-year equivalent of the after-period rather than from
   * whatever 30 days happened to precede the treatment date.
   */
  holdout_season_matched?: boolean;
  /** True when |bias| is material and bias_std is small vs |bias| — safe to correct (Fix 4). */
  bias_correctable?: boolean;
  bias_stable?: boolean;
  /** Relative band widen/narrow from holdout coverage vs 90% target (Fix 3). */
  band_scale?: number | null;
  /** Bias actually applied to vs_forecast_adjusted (month-matched when available). */
  bias_pct_applied?: number | null;
  holdout_mape?: number | null;
  holdout_bias_pct?: number | null;
  coverage_cv?: number | null;
  /** Leave-one-month-out CV averages — diagnostic only; do not drive unreliable gate. */
  mape_cv?: number | null;
  bias_cv?: number | null;
}

export interface SynthesisSplitLinkParams {
  websiteId: number;
  websiteName: string;
  clientName?: string;
  /** GA4 channel to hold out, e.g. "Paid Shopping". */
  channelFilter: string;
  testType?: 'geo' | 'product';
  /** Proposed first day — always in the future; a holdout has no history to read. */
  startDate: string;
  /**
   * Ceiling on the effect: the channel's share of store revenue. Pre-fills Target Lift, because
   * leaving it at the 10% default sizes the test too short to see a 4-6% effect and it ends
   * "inconclusive" after months of suppressed revenue.
   */
  expectedEffectCeilingPct?: number | null;
  /** Target Lift to pre-fill, already sized by the plan. Overrides the ceiling-derived fallback. */
  targetLiftPct?: number | null;
  testName?: string;
}

export interface IncrementalResult {
  /** Lift over the counterfactual, percent. */
  pct: number;
  /** Amount above the counterfactual, in the metric's own units. */
  incremental: number;
  /**
   * The same amount at the low and high ends of the 95% interval, in the metric's own units.
   * Null when `controlGrowthPct` is missing — rows written before that column existed, or by a
   * Python build that predates it. A missing range is shown as absent rather than estimated.
   */
  range: { low: number; high: number } | null;
}

export interface MetricChoice {
  value: string;
  label: string;
  /** Why someone would judge a test on this, in one clause. Shown as help text at setup. */
  note: string;
}

export interface Significance {
  strength: 'Strong' | 'Moderate' | 'Inconclusive';
  p_value: number;
  effect_pct: number; // de-biased treatment effect (~ vs_forecast_adjusted_pct)
  ci_low: number;
  ci_high: number;
  se_pct: number;
  n_windows: number;
  n_after: number;
  method: string;
}
