// apps/client/src/modules/dev-tools/ab-testing/metrics.ts
//
// One list of time-series metrics, shared by the setup screen and the report.
//
// These lived in two places and drifted: the report requested one set and displayed another, so a
// metric could be the one the verdict was called on and still be missing from the table under it.
// Setup now names the metrics and the report shows exactly those.

/** GA4 metric keys. The series carries site analytics, so the names are the GA4 ones. */
import type { MetricChoice } from '@argos/types';

export const METRIC_LABELS: Record<string, string> = {
  revenue: 'Revenue',
  transactions: 'Transactions',
  sessions: 'Sessions',
};

// For the Google Ads data source (#779 Tier-3) the series is ad-platform metrics, not GA4 — the
// "revenue"/"transactions" keys carry conversion value / conversions, so relabel accordingly.
export const GOOGLE_ADS_METRIC_LABELS: Record<string, string> = {
  revenue: 'Conversion value',
  transactions: 'Conversions',
  ctr: 'Click-through rate',
  clicks: 'Clicks',
  impressions: 'Impressions',
  cpc: 'Cost per click',
  roas: 'ROAS',
};

export function metricLabel(key: string, isGoogleAds: boolean): string {
  return (isGoogleAds && GOOGLE_ADS_METRIC_LABELS[key]) || METRIC_LABELS[key] || key;
}

/**
 * The label as it reads mid-sentence: lowercased, except for acronyms, which stay as they are.
 * Blanket .toLowerCase() turned ROAS into "roas" and CPC into "cpc".
 */
export function metricLabelInline(key: string, isGoogleAds: boolean): string {
  const label = metricLabel(key, isGoogleAds);
  return label === label.toUpperCase() ? label : label.toLowerCase();
}


/**
 * Everything a Google Ads time-series test can be judged on, in the order a change propagates:
 * matching first, spend next, sales last. A feed or ad-copy change reaches matching immediately
 * and sales two steps later, carrying price, stock and site experience along the way.
 */
export const TS_ADS_METRIC_CHOICES: MetricChoice[] = [
  { value: 'ctr', label: 'Click-through rate', note: 'matching quality — moves first' },
  { value: 'impressions', label: 'Impressions', note: 'how often Google shows the ads' },
  { value: 'clicks', label: 'Clicks', note: 'traffic volume' },
  { value: 'cpc', label: 'Cost per click', note: 'auction price' },
  { value: 'transactions', label: 'Conversions', note: 'sales count — two steps downstream' },
  { value: 'revenue', label: 'Conversion value', note: 'sales value — noisiest' },
  { value: 'roas', label: 'ROAS', note: 'value per unit of spend' },
];

export const TS_GA4_METRIC_CHOICES: MetricChoice[] = [
  { value: 'sessions', label: 'Sessions', note: 'traffic volume' },
  { value: 'transactions', label: 'Transactions', note: 'order count' },
  { value: 'revenue', label: 'Revenue', note: 'order value — noisiest' },
];

export function metricChoices(isGoogleAds: boolean): MetricChoice[] {
  return isGoogleAds ? TS_ADS_METRIC_CHOICES : TS_GA4_METRIC_CHOICES;
}

/** The metric a test is judged on when nothing was chosen, by source. */
export function defaultPrimaryMetric(isGoogleAds: boolean): string {
  return isGoogleAds ? 'ctr' : 'revenue';
}

/**
 * The metrics a chosen metric is built from.
 *
 * Only used to pre-tick the supporting list at setup, never to force a metric onto the report. A
 * ratio read alone is ambiguous — CTR rises if clicks rise or if impressions fall, and those call
 * for opposite decisions — so the parts are a sensible default, not a requirement.
 */
export const METRIC_COMPONENTS: Record<string, string[]> = {
  ctr: ['clicks', 'impressions'],
  cpc: ['clicks'],
  roas: ['revenue'],
  revenue: ['transactions'],
};

/**
 * Nothing. A test is judged on one metric, and the report shows that metric unless someone asks
 * for more. Pre-ticking the parts put columns and charts on the page that nobody chose, which is
 * the habit this whole change exists to break. `suggestedSupportingMetrics` still names the parts
 * so setup can point at them.
 */
export function defaultSupportingMetrics(): string[] {
  return [];
}

/** The parts worth offering for a given primary metric, named in the setup hint. */
export function suggestedSupportingMetrics(primary: string): string[] {
  return METRIC_COMPONENTS[primary] ?? [];
}

/**
 * What the report requests and displays: the primary metric first, then the supporting metrics the
 * user ticked, de-duplicated and with the primary never repeated.
 */
export function reportMetricList(primary: string, supporting: string[] | undefined): string[] {
  const chosen = supporting ?? defaultSupportingMetrics();
  return [primary, ...chosen.filter((m) => m !== primary)];
}

/**
 * Roughly how many days of after-period data a test needs before it can rule a target effect in
 * or out, from the before-period's own day-to-day variation.
 *
 * The precision of an effect estimate over n days scales as cv/sqrt(n), and detecting an effect of
 * size T at the usual 95% confidence and 80% power needs a standard error of about T/2.8. So
 * n = (cv × 2.8 / T)². Nothing here is specific to this tool — it is the standard sample-size
 * calculation, applied to daily readings.
 *
 * This is a floor, not a forecast: it assumes the counterfactual model is perfect, so a real test
 * always takes at least this long and usually longer. Say "at least" wherever it is shown.
 */
export function daysNeededForTarget(cvPct: number, targetPct: number): number | null {
  if (!(cvPct > 0) || !(targetPct > 0)) return null;
  const days = Math.ceil(((cvPct * 2.8) / targetPct) ** 2);
  return Number.isFinite(days) && days > 0 ? days : null;
}

/**
 * Beyond this, a test is not slow — it is not going to happen. A year of after-period data on a
 * change someone made this week is not a test anyone will come back to read.
 */
export const MAX_SENSIBLE_TEST_DAYS = 365;

/**
 * How much longer a real test runs than the floor.
 *
 * `daysNeededForTarget` assumes the counterfactual is perfect, and it is not: what actually decides
 * how long a test takes is how well the seasonal model fits this account, not the day-to-day noise.
 *
 * Measured on 2026-09-22 by running the real significance pipeline at 30, 45, 60, 90, 120, 150 and
 * 180 days of after-period on 27 account-metric series from nine Google Ads accounts, and taking
 * the first length at which the reported interval actually reached a 5% target — no extrapolation
 * anywhere in it. Of the 14 that reached it, the ratio to the floor ran median 2.7x, from 0.9x to
 * 11.2x. The other 13 had not reached it by 180 days.
 *
 * (A first attempt put this at 18x by sqrt(n)-extrapolating the half-width from a 90-day window.
 * That is the same extrapolation daysToCall was corrected for: across those 27 series the interval
 * moves non-monotonically with more data — Dungarees click-through read 9/2/3/9/3/3 points at
 * 30 through 150 days — so anything derived from it by scaling is fiction.)
 *
 * Which is why this is shown as a range and not a date. The floor on its own was actively
 * misleading: "needs at least ~8 days" on a test that takes months reads as "set it to 8 days",
 * and then nothing is there.
 */
export const REAL_RUN_MULTIPLIER = { low: 1, mid: 3, high: 11 } as const;

/**
 * No proposal shorter than this, whatever the arithmetic says.
 *
 * The floor scales as 1/target^2, so raising the target from 5% to 10% divides it by four and a
 * quiet metric comes out at "likely ~6 days". Nothing on these accounts has ever settled that fast:
 * across the 27 series measured at 30/45/60/90/120/150/180 days, the earliest any interval reached
 * its target was 45 days, and half of them had not got there by 180. A proposal of six days is not
 * an optimistic estimate, it is a wrong one, and acting on it means reading a test on eight weeks
 * less data than it needs.
 */
export const MIN_MEASURABLE_AFTER_DAYS = 45;

/** Floor, and the realistic window around it. Null when the floor cannot be estimated. */
export function testLengthRange(
  cvPct: number,
  targetPct: number,
): { floor: number; low: number; mid: number; high: number } | null {
  const floor = daysNeededForTarget(cvPct, targetPct);
  if (floor == null) return null;
  const atLeast = (d: number) => Math.max(MIN_MEASURABLE_AFTER_DAYS, Math.ceil(d));
  return {
    floor,
    low: atLeast(floor * REAL_RUN_MULTIPLIER.low),
    mid: atLeast(floor * REAL_RUN_MULTIPLIER.mid),
    high: atLeast(floor * REAL_RUN_MULTIPLIER.high),
  };
}
