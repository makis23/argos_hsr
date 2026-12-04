// apps/client/src/modules/dev-tools/ab-testing/abApi.ts
import env from '@/config/env';
import type {
  AbTestListItem,
  AbTestSplitPreview,
  AbTestReport,
  AbTestYoyData,
  AbTestValidationResult,
  TimeSeriesValidationResult,
  TimeSeriesYoyMatched,
} from '@argos/types/src/ab-testing';
import type { ApiResponse, TimeSeriesMetricResult, ModelQuality } from '@argos/types';

/**
 * Throw with the server's own message, not just the status.
 *
 * Every route here answers a failure with `{ success: false, error }` — the reason the run failed,
 * written for a person. Discarding it and showing "API error 500: run-timeseries" turns every
 * different cause into the same dead end: an unreachable forecast service, a GA4 quota refusal and
 * a bad date range all read identically, and none of them can be acted on.
 */
async function throwHttpError(res: Response, label: string): Promise<never> {
  let detail = '';
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && 'error' in body) {
      const e = (body as { error?: unknown }).error;
      if (typeof e === 'string' && e.trim()) detail = e.trim();
    }
  } catch {
    // Non-JSON body (a proxy error page, an empty 502). The status and label are all we have.
  }
  throw new Error(detail ? `${label} failed: ${detail}` : `${label} failed (HTTP ${res.status})`);
}

async function apiFetch<T>(path: string): Promise<ApiResponse<T>> {
  const res = await fetch(`${env.API_URL}${path}`, { credentials: 'include' });
  if (!res.ok) await throwHttpError(res, path);
  return res.json() as Promise<ApiResponse<T>>;
}

export function fetchTests(
  websiteId?: string | number | null,
): Promise<ApiResponse<AbTestListItem[]>> {
  const qs = websiteId ? `?websiteId=${websiteId}` : '';
  return apiFetch<AbTestListItem[]>(`/api/dev-tools/ab-testing/tests${qs}`);
}

export function fetchTestSplit(testId: number): Promise<ApiResponse<AbTestSplitPreview>> {
  return apiFetch<AbTestSplitPreview>(`/api/dev-tools/ab-testing/tests/${testId}/split`);
}

export function fetchTestYoy(testId: number): Promise<ApiResponse<AbTestYoyData>> {
  return apiFetch<AbTestYoyData>(`/api/dev-tools/ab-testing/tests/${testId}/yoy`);
}

export function fetchTestReport(testId: number): Promise<ApiResponse<AbTestReport>> {
  return apiFetch<AbTestReport>(`/api/dev-tools/ab-testing/tests/${testId}/report`);
}

export function fetchSegmentOptions(params: {
  websiteId: number;
  dataSource?: string;
  lookbackMonths?: number;
  treatmentDate?: string;
  channelFilter?: string;
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
  googleAdsSegment?: string;
}): Promise<ApiResponse<import('@argos/types').AbSegmentOptionLists>> {
  const p: Record<string, string> = { websiteId: String(params.websiteId) };
  if (params.dataSource) p.dataSource = params.dataSource;
  if (params.lookbackMonths != null) p.lookbackMonths = String(params.lookbackMonths);
  if (params.treatmentDate) p.treatmentDate = params.treatmentDate;
  if (params.channelFilter && params.channelFilter !== 'sitewide') {
    p.channelFilter = params.channelFilter;
  }
  if (params.googleAdsSegment) p.googleAdsSegment = params.googleAdsSegment;
  if (params.segmentAxes && Object.keys(params.segmentAxes).length > 0) {
    p.segmentAxes = JSON.stringify(params.segmentAxes);
  }
  const qs = new URLSearchParams(p).toString();
  return apiFetch(`/api/dev-tools/ab-testing/segment-options?${qs}`);
}

interface RunScriptOptions {
  channelFilter?: string;
  country?: string;
  granularity?: string;
  numGroups?: number;
  holdout?: number;
  targetLift?: number;
  splitMetric?: string;
  splitType?: string;
  testName?: string;
  excludedUnits?: string[];
  dataSource?: string; // 'google_ads' → split on Google Ads product data (#779 Tier-3, 3b)
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
}

export async function runScript(
  clientName: string,
  mode: string,
  opts: RunScriptOptions = {},
): Promise<ApiResponse<Record<string, unknown>>> {
  const body: Record<string, unknown> = { clientName, mode };
  const {
    splitType,
    channelFilter,
    country,
    granularity,
    numGroups,
    holdout,
    targetLift,
    splitMetric,
    testName,
    excludedUnits,
    dataSource,
    segmentAxes,
  } = opts;
  if (dataSource === 'google_ads') body['dataSource'] = dataSource;
  if (splitType && splitType !== 'geo') body['splitType'] = splitType;
  if (testName && testName.trim()) body['testName'] = testName.trim();
  if (excludedUnits && excludedUnits.length > 0) body['excludedUnits'] = excludedUnits;
  if (channelFilter && channelFilter !== 'sitewide') body['channelFilter'] = channelFilter;
  if (country) body['country'] = country;
  if (granularity) body['granularity'] = granularity;
  if (numGroups && numGroups > 2) body['numGroups'] = numGroups;
  if (holdout != null && holdout > 0) body['holdout'] = holdout;
  if (targetLift) body['targetLift'] = targetLift;
  if (splitMetric && splitMetric !== 'revenue') body['splitMetric'] = splitMetric;
  if (segmentAxes && Object.keys(segmentAxes).length > 0) body['segmentAxes'] = segmentAxes;
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/run-script`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) await throwHttpError(res, 'run-script');
  return res.json() as Promise<ApiResponse<Record<string, unknown>>>;
}

export function fetchWebsites(): Promise<ApiResponse<{ id: number; name: string }[]>> {
  return apiFetch<{ id: number; name: string }[]>('/api/dev-tools/ab-testing/websites');
}

export async function deleteTest(testId: number): Promise<ApiResponse<void>> {
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/tests/${testId}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  if (!res.ok) await throwHttpError(res, 'delete-test');
  return res.json() as Promise<ApiResponse<void>>;
}

export async function updateTest(
  testId: number,
  /** `endDate: ''` clears a recorded end date; omitting the key leaves it untouched. */
  data: { startDate?: string; endDate?: string | null; name?: string },
): Promise<ApiResponse<void>> {
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/tests/${testId}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) await throwHttpError(res, 'update-test');
  return res.json() as Promise<ApiResponse<void>>;
}

interface ValidateConfigParams {
  websiteName: string;
  testType: string;
  dataSource: string;
  country?: string;
  channelFilter?: string;
  granularity?: string;
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
}

export function validateConfig(
  params: ValidateConfigParams,
): Promise<ApiResponse<AbTestValidationResult>> {
  const p: Record<string, string> = {
    websiteName: params.websiteName,
    testType: params.testType,
    dataSource: params.dataSource,
  };
  if (params.country) p['country'] = params.country;
  if (params.channelFilter && params.channelFilter !== 'sitewide')
    p['channelFilter'] = params.channelFilter;
  if (params.granularity) p['granularity'] = params.granularity;
  if (params.segmentAxes && Object.keys(params.segmentAxes).length > 0) {
    p['segmentAxes'] = JSON.stringify(params.segmentAxes);
  }
  const qs = new URLSearchParams(p).toString();
  return apiFetch<AbTestValidationResult>(`/api/dev-tools/ab-testing/validate-config?${qs}`);
}

export interface TimeSeriesConfig {
  websiteId: number | null;
  websiteName: string;
  treatmentDate: string;
  beforeLookbackMonths: number;
  forecastEnabled: boolean;
  channelFilter?: string;
  endDate?: string;
  metrics?: string[];
  dataSource?: string; // 'ga4' (default) | 'google_ads'
  googleAdsSegment?: string; // whole_account | product | non_product_search (google_ads only)
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
  // Selected usable before-period ranges (gap handling). Days outside these are dropped server-side.
  beforePeriods?: { startDate: string; endDate: string }[];
  // Forward projection horizon in months (0/undefined = off).
  projectionMonths?: number;
  // Saved test this run belongs to. When set, the server persists the per-metric findings to
  // ab_timeseries_results so the measured effect outlives the browser session. Omitted for
  // ad-hoc wizard runs on an unsaved draft.
  testId?: number;
}

export interface TimeSeriesResult {
  success: boolean;
  treatment_date?: string;
  before_days?: number;
  after_days?: number;
  results?: Record<string, TimeSeriesMetricResult>;
  model_quality?: ModelQuality | null;
  /** After-period vs the same calendar window a year earlier — the read to use when the forecast
   *  is unreliable, since the metrics table's Raw Δ compares against a full-lookback average. */
  yoyMatched?: TimeSeriesYoyMatched;
  /** Stretches where visits surged while conversion collapsed — see TimeSeriesTrafficQuality. */
  trafficQuality?: import('@argos/types').TimeSeriesTrafficQuality | null;
  narrative?: string;
  error?: string;
}

export async function runTimeSeries(config: TimeSeriesConfig): Promise<TimeSeriesResult> {
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/run-timeseries`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      websiteId: config.websiteId,
      websiteName: config.websiteName,
      treatmentDate: config.treatmentDate,
      beforeLookbackMonths: config.beforeLookbackMonths,
      forecastEnabled: config.forecastEnabled,
      channelFilter: config.channelFilter,
      endDate: config.endDate || undefined,
      metrics: config.metrics,
      dataSource: config.dataSource,
      googleAdsSegment: config.googleAdsSegment,
      segmentAxes: config.segmentAxes || undefined,
      beforePeriods:
        config.beforePeriods && config.beforePeriods.length > 0 ? config.beforePeriods : undefined,
      testId: config.testId,
      projectionMonths:
        config.projectionMonths && config.projectionMonths > 0
          ? config.projectionMonths
          : undefined,
    }),
  });
  if (!res.ok) await throwHttpError(res, 'run-timeseries');
  return res.json() as Promise<TimeSeriesResult>;
}

export function validateTimeSeries(params: {
  websiteName: string;
  treatmentDate: string;
  lookbackMonths: number;
  channelFilter?: string;
  dataSource?: string;
  websiteId?: number | null;
  googleAdsSegment?: string;
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
}): Promise<ApiResponse<TimeSeriesValidationResult>> {
  const p: Record<string, string> = {
    websiteName: params.websiteName,
    treatmentDate: params.treatmentDate,
    lookbackMonths: String(params.lookbackMonths),
  };
  if (params.channelFilter && params.channelFilter !== 'sitewide') {
    p['channelFilter'] = params.channelFilter;
  }
  if (params.dataSource) p['dataSource'] = params.dataSource;
  if (params.websiteId != null) p['websiteId'] = String(params.websiteId);
  if (params.googleAdsSegment) p['googleAdsSegment'] = params.googleAdsSegment;
  if (params.segmentAxes && Object.keys(params.segmentAxes).length > 0) {
    p['segmentAxes'] = JSON.stringify(params.segmentAxes);
  }
  const qs = new URLSearchParams(p).toString();
  return apiFetch<TimeSeriesValidationResult>(
    `/api/dev-tools/ab-testing/validate-timeseries?${qs}`,
  );
}

export async function runMonitoring(
  testId: number,
  startDate?: string,
): Promise<ApiResponse<void>> {
  const res = await fetch(
    `${env.API_URL}/api/dev-tools/ab-testing/tests/${testId}/run-monitoring`,
    {
      method: 'POST',
      credentials: 'include',
      headers: startDate ? { 'Content-Type': 'application/json' } : undefined,
      body: startDate ? JSON.stringify({ startDate }) : undefined,
    },
  );
  if (!res.ok) await throwHttpError(res, 'run-monitoring');
  return res.json() as Promise<ApiResponse<void>>;
}

export async function launchTimeSeries(params: {
  websiteId: number;
  websiteName: string;
  testName: string;
  treatmentDate: string;
  beforeLookbackMonths: number;
  forecastEnabled: boolean;
  dataSource?: string;
  channelValue?: string | null;
  googleAdsSegment?: string | null;
  endDate?: string | null;
  beforePeriods?: { startDate: string; endDate: string }[];
  /** Persisted with the test so a relaunch and the monitoring job use the same cuts. */
  segmentAxes?: import('@argos/types').AbSegmentAxes | null;
  /** The metric the verdict is judged on, chosen at setup. */
  primaryMetric?: string | null;
  /**
   * Supporting metrics shown as context. Empty array = primary only. Persisted so View Report
   * does not invent every metric the source offers.
   */
  supportingMetrics?: string[] | null;
  /** Per-metric measured-through dates from the setup plan. */
  metricEndDates?: Record<string, string> | null;
  /** Effect size worth detecting, in percent. */
  targetLiftPct?: number | null;
}): Promise<ApiResponse<{ testId: number; segmentationSaved?: boolean }>> {
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/timeseries/launch`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) await throwHttpError(res, 'timeseries/launch');
  return res.json() as Promise<ApiResponse<{ testId: number; segmentationSaved?: boolean }>>;
}

/** Latest stored after-end date for a launched time-series test (calendar YMD), if any. */
export async function fetchLatestTimeSeriesAfterEnd(testId: number): Promise<string | null> {
  const res = await apiFetch<Record<string, unknown>[]>(
    `/api/dev-tools/ab-testing/tests/${testId}/timeseries-results?latest=true`,
  );
  if (!res.success || !Array.isArray(res.data) || res.data.length === 0) return null;
  for (const row of res.data) {
    const raw = row.after_end_date;
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  }
  return null;
}

export async function endTest(testId: number): Promise<ApiResponse<void>> {
  const res = await fetch(`${env.API_URL}/api/dev-tools/ab-testing/tests/${testId}/end`, {
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) await throwHttpError(res, 'end test');
  return res.json() as Promise<ApiResponse<void>>;
}

/**
 * When each metric's answer stopped moving, measured rather than extrapolated.
 *
 * The end date the config screen used to propose came from `daysToCall`, which extrapolates the
 * interval from the current point estimate assuming it narrows with the square root of the days.
 * Early on that estimate swings hard -- on Dungarees' click-through test it read 1.2, 0.9, 1.6,
 * 3.4 then 7.2 on successive runs -- so the date swung with it. Replaying that test end date by
 * end date against the real analysis put the honest date at day 92 where the estimate said 72.
 */
export interface MetricSettlePoint {
  /** The end date to use, or null when the metric never settles on the data available. */
  date: string | null;
  days: number | null;
  /** Effect at that date, and on everything to date, so the two can be shown side by side. */
  effectPct: number | null;
  finalEffectPct: number | null;
  /** False when the answer is still moving. The screen leaves the date blank and says so. */
  settled: boolean;
}

export interface SettleScan {
  readings: number;
  metrics: Record<string, MetricSettlePoint>;
}

const RATIO_METRICS = new Set(['ctr', 'cpc', 'roas']);
const UNMEASURABLE_HALF_WIDTH_PP = 25;
const MAX_SENSIBLE_TEST_DAYS = 365;
const VERDICT_DISAGREE_PP = 8;

type VerdictState = 'winner' | 'loser' | 'inconclusive' | 'collecting' | 'unmeasurable';

function isRatioMetric(m: string): boolean {
  return RATIO_METRICS.has(m);
}

function effectIsConfounded(data: TimeSeriesMetricResult | undefined, effectPct: number): boolean {
  const c = data?.confounding;
  if (!c) return false;
  const eff = Math.abs(effectPct);
  const drift = c.baseline_drift_pct;
  if (drift != null && Number.isFinite(drift) && Math.abs(drift) >= eff) return true;
  const did = c.yoy_did_pct;
  if (did != null && Number.isFinite(did) && Math.abs(effectPct - did) >= Math.max(2, eff * 0.5)) {
    return true;
  }
  return false;
}

function yoyGrowthPct(data: TimeSeriesMetricResult): number | null {
  const series = [...(data.before_series ?? []), ...(data.after_series ?? [])];
  if (series.length < 600) return null;
  const recent = series.slice(-365);
  const prior = series.slice(-730, -365);
  if (recent.length < 300 || prior.length < 300) return null;
  const mean = (a: { value: number }[]) => a.reduce((x, r) => x + r.value, 0) / a.length;
  const p = mean(prior);
  if (!(p > 0)) return null;
  const g = ((mean(recent) - p) / p) * 100;
  return Number.isFinite(g) ? g : null;
}

function daysToCall(
  halfWidthPp: number,
  effectPct: number,
  daysSoFar: number,
  targetPp: number,
): { total: number; remaining: number; hopeless: boolean } | null {
  if (!(halfWidthPp > 0) || !(daysSoFar > 0) || !(targetPp > 0)) return null;
  const effect = Math.abs(effectPct);
  const daysFor = (w: number) => (w > 0 ? daysSoFar * (halfWidthPp / w) ** 2 : Infinity);
  const soonest = Math.min(
    effect > 0 ? daysFor(effect) : Infinity,
    effect < targetPp ? daysFor(targetPp - effect) : Infinity,
    daysFor(targetPp),
  );
  if (!Number.isFinite(soonest)) return null;
  const total = Math.ceil(soonest);
  const remaining = total - daysSoFar;
  if (remaining <= 0) return null;
  return { total, remaining, hopeless: total > MAX_SENSIBLE_TEST_DAYS * 4 };
}

/**
 * Same decision tree the report uses for a metric banner (state only).
 *
 * Setup proposes the end date as the first week this state leaves "collecting" and holds — not the
 * older half-width + final-effect rule, which named different dates than the report's own verdict.
 */
function pageVerdictState(
  data: TimeSeriesMetricResult | undefined,
  metricKey: string,
  targetPp: number,
  growthConfounded: boolean,
  methodsDisagree: boolean,
): VerdictState {
  if (!data) return 'collecting';
  const sig = data.significance ?? null;
  const days = data.after_days ?? 0;
  const mq = data.model_quality ?? null;
  const coverage = mq?.coverage ?? null;
  const coverageHolds = coverage == null || coverage >= 90;

  if (days < 14) return 'collecting';
  if (!sig) return days >= 28 ? 'unmeasurable' : 'collecting';
  if (growthConfounded) return 'unmeasurable';

  const halfWidth = Math.abs(sig.ci_high - sig.ci_low) / 2;
  const confounded = effectIsConfounded(data, sig.effect_pct ?? 0);

  if (methodsDisagree) return 'inconclusive';
  if (sig.strength !== 'Inconclusive' && confounded) return 'inconclusive';

  const belowBar = Math.abs(sig.effect_pct) < targetPp;
  const intervalFitsTarget = Math.abs(sig.ci_low) <= targetPp && Math.abs(sig.ci_high) <= targetPp;
  const wholeIntervalInside = intervalFitsTarget && coverageHolds;
  if (wholeIntervalInside || (sig.strength !== 'Inconclusive' && belowBar)) {
    return 'inconclusive';
  }

  if (sig.strength !== 'Inconclusive') {
    // CPC up is a loss; other metrics follow the sign of the effect.
    const good = metricKey === 'cpc' ? sig.effect_pct < 0 : sig.effect_pct > 0;
    return good ? 'winner' : 'loser';
  }

  if (halfWidth > UNMEASURABLE_HALF_WIDTH_PP && days >= 90) return 'unmeasurable';
  const settle = daysToCall(halfWidth, sig.effect_pct, days, targetPp);
  if (settle?.hopeless) return 'unmeasurable';
  return 'collecting';
}

/**
 * Sweep weekly end dates and pick the first week the report's verdict leaves "collecting" and
 * holds the next week — matching the dates we recommend from the pageVerdict trajectory.
 *
 * Call with one metric at a time. Growth-confounded counts that never become a real call return
 * settled=false so setup leaves the date blank rather than inventing a noise plan years out.
 */
export async function findSettleDates(
  config: TimeSeriesConfig,
  targets: Record<string, number>,
  onProgress?: (done: number, total: number) => void,
): Promise<SettleScan> {
  const metrics = config.metrics ?? [];
  const start = new Date(config.treatmentDate + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() + 14);
  const last = new Date();
  const dates: string[] = [];
  for (const d = new Date(start); d <= last; d.setUTCDate(d.getUTCDate() + 7)) {
    dates.push(d.toISOString().slice(0, 10));
  }
  if (dates.length < 4) return { readings: dates.length, metrics: {} };

  const results: (TimeSeriesResult | null)[] = new Array(dates.length).fill(null);
  let done = 0;
  let cursor = 0;
  let failures = 0;
  let aborted = false;
  const worker = async () => {
    for (;;) {
      if (aborted) return;
      const i = cursor++;
      const endDate = dates[i];
      if (endDate == null) return;
      try {
        const r = await runTimeSeries({ ...config, endDate });
        if (r?.success === false || !r?.results) throw new Error(r?.error ?? 'no results');
        results[i] = r;
        failures = 0;
      } catch {
        results[i] = null;
        if (++failures >= 3) {
          aborted = true;
          return;
        }
      }
      onProgress?.(++done, dates.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (aborted && results.every((r) => r == null)) {
    throw new Error('the analysis could not run for this configuration');
  }

  const out: Record<string, MetricSettlePoint> = {};
  for (const m of metrics) {
    const target = targets[m] ?? 0;
    type Row = {
      date: string;
      days: number | null;
      eff: number | null;
      state: VerdictState;
    };
    const rows: Row[] = [];
    for (let i = 0; i < dates.length; i++) {
      const r = results[i];
      const data = r?.results?.[m];
      if (!data?.significance) continue;
      const growthConfounded =
        !isRatioMetric(m) &&
        (() => {
          const g = yoyGrowthPct(data);
          return g != null && g >= 15;
        })();
      const yoyDelta = r?.yoyMatched?.available ? r.yoyMatched.metrics?.[m]?.deltaPct : null;
      const eff = data.significance.effect_pct;
      const methodsDisagree =
        yoyDelta != null &&
        Number.isFinite(yoyDelta) &&
        Math.abs(eff - yoyDelta) >= VERDICT_DISAGREE_PP &&
        !(Math.abs(eff) < 0.5 || Math.abs(yoyDelta) < 0.5) &&
        eff > 0 !== yoyDelta > 0;
      rows.push({
        date: dates[i]!,
        days: data.after_days ?? r?.after_days ?? null,
        eff,
        state: pageVerdictState(data, m, target, growthConfounded, methodsDisagree),
      });
    }

    const finalEff = rows.length ? rows[rows.length - 1]!.eff : null;
    /**
     * Prefer the first winner/loser that holds a second week; else the first inconclusive that
     * holds. Skip early unmeasurable flicker (tight targets often flash hopeless before the real
     * call). Growth-only unmeasurable with no later call → no date.
     */
    const pick = (want: VerdictState[]) => {
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        if (!want.includes(row.state)) continue;
        const next = rows[i + 1];
        if (next && next.state === row.state) return row;
      }
      return null;
    };
    const hit = pick(['winner', 'loser']) ?? pick(['inconclusive']);

    out[m] = {
      date: hit?.date ?? null,
      days: hit?.days ?? null,
      effectPct: hit?.eff ?? null,
      finalEffectPct: finalEff,
      settled: hit != null,
    };
  }
  return { readings: dates.length, metrics: out };
}

/**
 * Propose one metric's end date from a past treatment: weekly pageVerdict scan for that metric only.
 * Triggered from setup's "Set end date" control — not on every navigation into the screen.
 */
export async function findSettleDateForMetric(
  config: Omit<TimeSeriesConfig, 'metrics'>,
  metric: string,
  targetPp: number,
  onProgress?: (done: number, total: number) => void,
): Promise<MetricSettlePoint> {
  const scan = await findSettleDates(
    { ...config, metrics: [metric] },
    { [metric]: targetPp },
    onProgress,
  );
  return (
    scan.metrics[metric] ?? {
      date: null,
      days: null,
      effectPct: null,
      finalEffectPct: null,
      settled: false,
    }
  );
}
