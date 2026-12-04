/* eslint-disable preserve-caught-error */
// apps/server/src/modules/dev-tools/ab-testing/service.ts
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { GoogleAuth } from 'google-auth-library';
import env from '../../../config/env';
import axios from 'axios';
import { googleAdsTimeSeriesService } from './googleAdsTimeSeries';
import { normalizeAdsDeliverySplit } from './adsDeliverySplit';
import type {
  AbTestListItem,
  AbTestSplitPreview,
  AbTestGroup,
  AbTestMoe,
  AbTestSnapshot,
  AbTestStatResult,
  AbTestReport,
  AbTestYoySnapshot,
  AbTestYoyData,
  TimeSeriesTrafficAnomaly,
  TimeSeriesTrafficQuality,
  TimeSeriesValidationResult,
  TimeSeriesMetricNoise,
  TimeSeriesYoyMatched,
  TimeSeriesSegment,
  GoogleAdsSegment,
  AbSegmentAxes,
  AbTestingPayload,
  AcquisitionMetricsRow,
  CampaignSummaryRow,
} from '@argos/types';
import { GA4_CHANNEL_GROUP_VALUES, axisCampaignTypes, axisValueList } from '@argos/types';
import { log } from '../../../utils/log';

/** Calendar YMD helpers — avoid `new Date('YYYY-MM-DD')` UTC midnight shifting the day. */
function ymdParts(ymd: string): { y: number; m: number; d: number } {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  return { y: y ?? 1970, m: m ?? 1, d: d ?? 1 };
}
function formatYmd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function addMonthsYmd(ymd: string, deltaMonths: number): string {
  const { y, m, d } = ymdParts(ymd);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, d, 12, 0, 0));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
function todayYmd(): string {
  const n = new Date();
  return formatYmd(n.getFullYear(), n.getMonth() + 1, n.getDate());
}

/**
 * `ab_tests.before_periods` started as a JSON array of baseline segments. Time-series launch now
 * also needs to remember which supporting metrics and per-metric end dates were chosen — there is
 * no separate column for those — so new writes use an object envelope. Legacy rows stay a bare
 * array and still parse.
 */
type TimeSeriesBeforePeriodsBlob = {
  periods?: { startDate: string; endDate: string }[];
  supportingMetrics?: string[];
  metricEndDates?: Record<string, string>;
};

function parsePeriodList(raw: unknown): { startDate: string; endDate: string }[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const periods: { startDate: string; endDate: string }[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { startDate?: unknown }).startDate === 'string' &&
      typeof (item as { endDate?: unknown }).endDate === 'string'
    ) {
      periods.push({
        startDate: (item as { startDate: string }).startDate,
        endDate: (item as { endDate: string }).endDate,
      });
    }
  }
  return periods.length ? periods : null;
}

function parseMetricEndDates(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) out[k] = v.slice(0, 10);
  }
  return Object.keys(out).length ? out : null;
}

function parseSupportingMetrics(raw: unknown): string[] | null {
  // null = key absent (legacy); [] = deliberately primary-only.
  if (raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  return raw.filter((m): m is string => typeof m === 'string' && m.length > 0);
}

function parseTimeSeriesConfigBlob(raw: unknown): {
  beforePeriods: { startDate: string; endDate: string }[] | null;
  supportingMetrics: string[] | null;
  metricEndDates: Record<string, string> | null;
} {
  if (raw == null) {
    return { beforePeriods: null, supportingMetrics: null, metricEndDates: null };
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { beforePeriods: null, supportingMetrics: null, metricEndDates: null };
    }
  }
  if (Array.isArray(parsed)) {
    return {
      beforePeriods: parsePeriodList(parsed),
      supportingMetrics: null,
      metricEndDates: null,
    };
  }
  if (parsed && typeof parsed === 'object') {
    const blob = parsed as TimeSeriesBeforePeriodsBlob;
    const hasSupportingKey = Object.prototype.hasOwnProperty.call(blob, 'supportingMetrics');
    return {
      beforePeriods: parsePeriodList(blob.periods),
      supportingMetrics: hasSupportingKey
        ? (parseSupportingMetrics(blob.supportingMetrics) ?? [])
        : null,
      metricEndDates: parseMetricEndDates(blob.metricEndDates),
    };
  }
  return { beforePeriods: null, supportingMetrics: null, metricEndDates: null };
}

function parseBeforePeriods(raw: unknown): { startDate: string; endDate: string }[] | null {
  return parseTimeSeriesConfigBlob(raw).beforePeriods;
}

function serializeTimeSeriesConfigBlob(opts: {
  beforePeriods?: { startDate: string; endDate: string }[] | null;
  supportingMetrics?: string[] | null;
  metricEndDates?: Record<string, string> | null;
}): string | null {
  const periods = opts.beforePeriods?.length ? opts.beforePeriods : [];
  const supportingMetrics = Array.isArray(opts.supportingMetrics) ? opts.supportingMetrics : [];
  const metricEndDates =
    opts.metricEndDates && Object.keys(opts.metricEndDates).length > 0 ? opts.metricEndDates : {};
  // Always write the envelope on launch so supportingMetrics: [] (primary only) survives reopen.
  if (!periods.length && !supportingMetrics.length && !Object.keys(metricEndDates).length) {
    // Still write {}-shaped config when launch explicitly passes supportingMetrics (even empty),
    // so View Report does not invent every metric the source offers.
    if (opts.supportingMetrics === undefined && opts.metricEndDates == null) return null;
  }
  const blob: TimeSeriesBeforePeriodsBlob = {
    periods,
    supportingMetrics,
    metricEndDates,
  };
  return JSON.stringify(blob);
}

// ── Time-series gap detection ────────────────────────────────────────────────
// Scan a before-period daily series (filled to every calendar day, sorted) and split it into usable
// "segments" separated by high-confidence data gaps.
//
// Sitewide series:
//   A zero-VALUE run counts as a GAP when it is either long (≥ GAP_MIN_DAYS) or has TRAFFIC during
//   it (revenue 0 while sessions/cost > 0 → a tracking outage, not a genuine dead period). Short
//   zero-runs with no traffic are kept as real data.
//
// Narrow / sparse segment (channel or axis filters):
//   Sessions with $0 revenue are normal (visits without purchases). Do NOT treat traffic+$0 as an
//   outage — only very long zero runs (≥ GAP_MIN_DAYS_SPARSE) count as gaps.
const GAP_MIN_DAYS = 14;
const GAP_TRAFFIC_MIN_DAYS = 3;
const GAP_MIN_DAYS_SPARSE = 30;

function isSparseSegmentFilter(
  channelFilter?: string | null,
  axes?: AbSegmentAxes | null,
): boolean {
  if (
    channelFilter &&
    channelFilter !== 'sitewide' &&
    channelFilter !== 'none' &&
    channelFilter !== ''
  ) {
    return true;
  }
  if (!axes) return false;
  if (axes.device && axes.device !== 'all') return true;
  if (axes.newVsReturning && axes.newVsReturning !== 'all') return true;
  if (axes.brand && axes.brand !== 'all') return true;
  if (axisCampaignTypes(axes.adsCampaignType).length) return true;
  if (axes.adsSearchPartners && axes.adsSearchPartners !== 'include') return true;
  if (axes.adsConversionAction && axes.adsConversionAction !== 'all') return true;
  if (axisValueList(axes.landingPage).length) return true;
  if (axisValueList(axes.campaign).length) return true;
  if (axisValueList(axes.productGroup).length) return true;
  return false;
}

function detectGapsAndSegments(
  filled: { date: string; value: number; traffic: number }[],
  opts?: { sparseSegment?: boolean },
): {
  gapPeriods: { startDate: string; endDate: string; days: number }[];
  segments: TimeSeriesSegment[];
} {
  const sparse = !!opts?.sparseSegment;
  const longMin = sparse ? GAP_MIN_DAYS_SPARSE : GAP_MIN_DAYS;
  const n = filled.length;
  const gapFlag = new Array<boolean>(n).fill(false);
  const gapPeriods: { startDate: string; endDate: string; days: number }[] = [];
  let i = 0;
  while (i < n) {
    if (filled[i]!.value > 0) {
      i++;
      continue;
    }
    let j = i;
    let trafficInRun = 0;
    while (j < n && filled[j]!.value <= 0) {
      trafficInRun += filled[j]!.traffic;
      j++;
    }
    const runLen = j - i;
    // Sparse segments: never use the traffic+$0 outage heuristic — that fires constantly on thin cuts.
    const isGap = sparse
      ? runLen >= longMin
      : runLen >= longMin || (runLen >= GAP_TRAFFIC_MIN_DAYS && trafficInRun > 0);
    if (isGap) {
      for (let k = i; k < j; k++) gapFlag[k] = true;
      gapPeriods.push({ startDate: filled[i]!.date, endDate: filled[j - 1]!.date, days: runLen });
    }
    i = j;
  }
  const segments: TimeSeriesSegment[] = [];
  let s = 0;
  let idx = 0;
  while (s < n) {
    if (gapFlag[s]) {
      s++;
      continue;
    }
    let e = s;
    while (e < n && !gapFlag[e]) e++;
    const days = e - s;
    segments.push({
      index: idx++,
      startDate: filled[s]!.date,
      endDate: filled[e - 1]!.date,
      days,
      months: Math.round((days / 30.44) * 10) / 10,
    });
    s = e;
  }
  return { gapPeriods, segments };
}

// NOTE: ProductDataRow is now used for both Product and Geo (region/state)
// The Python processor will handle the dimension rename.
interface ProductDataRow {
  date: string;
  /**
   * The unit key, and it has to be stable for the life of a test: the item id for product splits,
   * the region name for geo. Everything downstream matches a monitoring row back to its arm on this
   * string, so anything that can change mid-test silently removes the item from the test.
   */
  itemName: string;
  /** Human label for the unit, when the source can supply one. Display only, never matched on. */
  itemLabel?: string;
  itemRevenue: number;
  itemsPurchased: number;
  // Geo splits only. Sessions is event-scoped, so it can be fetched alongside the geo metrics but
  // never alongside the item-scoped product metrics — GA4 forbids mixing scopes in one request.
  // Undefined for product splits and for the Google Ads source (no sessions equivalent).
  sessions?: number;
}

interface ValidationResult {
  supported: boolean;
  reason?: string;
  monthsAvailable: number | null;
  unitCount: number | null;
  totalRevenue: number | null;
  totalTransactions: number | null;
  totalSessions: number | null;
  dominantUnit: { name: string; pct: number } | null;
  lastDataMonth?: string | null;
  zeroBaselineCount?: number | null;
  parallelTrendsScore?: number | null;
  gapPeriods?: { startDate: string; endDate: string; days: number }[];
}

/** Numeric coercion for values coming back from Python — null rather than NaN on junk. */
function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function buildGa4Filter(
  countryValues: string[] | null,
  channelFilter?: string,
  axes?: AbSegmentAxes | null,
): object {
  const expressions: any[] = [];

  if (countryValues) {
    expressions.push(
      countryValues.length === 1
        ? {
            filter: {
              fieldName: 'country',
              stringFilter: { matchType: 'EXACT', value: countryValues[0] },
            },
          }
        : { filter: { fieldName: 'country', inListFilter: { values: countryValues } } },
    );
  }

  if (channelFilter && channelFilter !== 'sitewide') {
    // sessionDefaultChannelGroup (session channel — not first-user).
    const channelGroup = (values: string[]) => ({
      filter:
        values.length === 1
          ? {
              fieldName: 'sessionDefaultChannelGroup',
              stringFilter: { matchType: 'EXACT', value: values[0] },
            }
          : { fieldName: 'sessionDefaultChannelGroup', inListFilter: { values } },
    });

    const mapped = GA4_CHANNEL_GROUP_VALUES[channelFilter];
    if (mapped) {
      expressions.push(channelGroup(mapped));
    } else if (channelFilter === 'google_search') {
      expressions.push({
        filter: {
          fieldName: 'sessionSource',
          stringFilter: { matchType: 'EXACT', value: 'google' },
        },
      });
      expressions.push({
        filter: { fieldName: 'sessionMedium', stringFilter: { matchType: 'EXACT', value: 'cpc' } },
      });
    } else if (channelFilter === 'bing_search') {
      expressions.push({
        filter: {
          fieldName: 'sessionSource',
          stringFilter: { matchType: 'CONTAINS', value: 'bing' },
        },
      });
      expressions.push({
        filter: { fieldName: 'sessionMedium', stringFilter: { matchType: 'EXACT', value: 'cpc' } },
      });
    }
  }

  if (axes?.device && axes.device !== 'all') {
    expressions.push({
      filter: {
        fieldName: 'deviceCategory',
        stringFilter: { matchType: 'EXACT', value: axes.device },
      },
    });
  }

  if (axes?.newVsReturning && axes.newVsReturning !== 'all') {
    expressions.push({
      filter: {
        fieldName: 'newVsReturning',
        stringFilter: {
          matchType: 'EXACT',
          value: axes.newVsReturning === 'new' ? 'new' : 'returning',
        },
      },
    });
  }

  const landingPages = axisValueList(axes?.landingPage);
  if (landingPages.length === 1) {
    expressions.push({
      filter: {
        fieldName: 'landingPage',
        stringFilter: { matchType: 'EXACT', value: landingPages[0] },
      },
    });
  } else if (landingPages.length > 1) {
    expressions.push({
      filter: { fieldName: 'landingPage', inListFilter: { values: landingPages } },
    });
  }

  const campaigns = axisValueList(axes?.campaign);
  if (campaigns.length === 1) {
    expressions.push({
      filter: {
        fieldName: 'sessionCampaignName',
        stringFilter: { matchType: 'EXACT', value: campaigns[0] },
      },
    });
  } else if (campaigns.length > 1) {
    expressions.push({
      filter: { fieldName: 'sessionCampaignName', inListFilter: { values: campaigns } },
    });
  }

  const productGroups = axisValueList(axes?.productGroup);
  if (productGroups.length) {
    const categories: string[] = [];
    const brands: string[] = [];
    const rawFallback: string[] = [];
    for (const raw of productGroups) {
      if (raw.startsWith('category::')) categories.push(raw.slice('category::'.length));
      else if (raw.startsWith('brand::')) brands.push(raw.slice('brand::'.length));
      else if (raw.startsWith('type::')) rawFallback.push(raw.slice('type::'.length));
      else rawFallback.push(raw);
    }
    const productExprs: object[] = [];
    if (categories.length === 1) {
      productExprs.push({
        filter: {
          fieldName: 'itemCategory',
          stringFilter: { matchType: 'EXACT', value: categories[0] },
        },
      });
    } else if (categories.length > 1) {
      productExprs.push({
        filter: { fieldName: 'itemCategory', inListFilter: { values: categories } },
      });
    }
    if (brands.length === 1) {
      productExprs.push({
        filter: {
          fieldName: 'itemBrand',
          stringFilter: { matchType: 'EXACT', value: brands[0] },
        },
      });
    } else if (brands.length > 1) {
      productExprs.push({
        filter: { fieldName: 'itemBrand', inListFilter: { values: brands } },
      });
    }
    // Raw / product-type values treated as itemCategory (GA4).
    if (rawFallback.length === 1) {
      productExprs.push({
        filter: {
          fieldName: 'itemCategory',
          stringFilter: { matchType: 'EXACT', value: rawFallback[0] },
        },
      });
    } else if (rawFallback.length > 1) {
      productExprs.push({
        filter: { fieldName: 'itemCategory', inListFilter: { values: rawFallback } },
      });
    }
    if (productExprs.length === 1) expressions.push(productExprs[0]);
    else if (productExprs.length > 1) {
      expressions.push({ orGroup: { expressions: productExprs } });
    }
  }

  if (expressions.length === 0) return {};
  if (expressions.length === 1) return { dimensionFilter: expressions[0] };
  return { dimensionFilter: { andGroup: { expressions } } };
}

class AbTestingService {
  private auth: GoogleAuth;
  private pythonServerUrl: string;

  constructor() {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('ab-testing', 'GA4 API not fully configured - missing OAuth2 credentials');
      this.auth = new GoogleAuth({});
    } else {
      this.auth = new GoogleAuth({
        credentials: {
          client_id: env.GA4_CLIENT_ID,
          client_secret: env.GA4_CLIENT_SECRET,
          refresh_token: env.GA4_REFRESH_TOKEN,
          type: 'authorized_user',
        },
        scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
      });
    }

    // env.ts requires this and exits if it is missing, so there is nothing to fall back to. The
    // old `|| 'http://localhost:8002'` was worse than no default: when the value was absent it
    // pointed every forecast run at a dead local port and reported it as a plain 500.
    this.pythonServerUrl = env.PYTHON_SERVER_URL;
  }

  /**
   * Fetch daily metric totals for a time series analysis window.
   * Returns [{date, revenue, transactions, sessions}, ...] sorted by date.
   */
  async fetchTimeSeriesData(
    websiteId: string,
    fromDate: string,
    toDate: string,
    channelFilter?: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<{ date: string; revenue: number; transactions: number; sessions: number }[]> {
    const connection = await argosPool.getConnection();
    let propertyId: string;
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT ga4 FROM websites WHERE id = ? LIMIT 1',
        [websiteId],
      );
      if (!(rows as any[]).length || !(rows as any[])[0].ga4) {
        throw new Error('No GA4 property configured for this website.');
      }
      propertyId = String((rows as any[])[0].ga4);
    } finally {
      connection.release();
    }

    const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
    const ga4Filter = buildGa4Filter(null, channelFilter, segmentAxes);

    const [response] = await analyticsDataClient.runReport({
      property: `properties/${propertyId}`,
      dateRanges: [{ startDate: fromDate, endDate: toDate }],
      dimensions: [{ name: 'date' }],
      metrics: [{ name: 'totalRevenue' }, { name: 'transactions' }, { name: 'sessions' }],
      orderBys: [{ dimension: { dimensionName: 'date' } }],
      // One row per day. This was 1000, which silently truncated any window longer than that:
      // rows come back date-ascending, so the dropped rows were the most recent ones — the
      // after-period the analysis exists to measure. A 24-month lookback (the UI maximum) plus a
      // treatment date ~9 months back already exceeds it, which is an ordinary retroactive test.
      // Matches the limit every other GA4 query in this file uses.
      limit: 100000,
      ...ga4Filter,
    });

    const returned = response.rows?.length ?? 0;
    const available = Number(response.rowCount ?? returned);
    if (available > returned) {
      // GA4 reports the full match count, so truncation is detectable rather than silent.
      throw new Error(
        `GA4 returned ${returned} of ${available} daily rows for ${fromDate} → ${toDate}. ` +
          `The series would be missing its most recent ${available - returned} days, so the ` +
          `analysis has been stopped instead of reporting on a truncated window.`,
      );
    }

    return (response.rows ?? []).map((r) => ({
      date: (() => {
        const raw = r.dimensionValues?.[0]?.value ?? '';
        return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
      })(),
      revenue: parseFloat(r.metricValues?.[0]?.value ?? '0'),
      transactions: parseFloat(r.metricValues?.[1]?.value ?? '0'),
      sessions: parseFloat(r.metricValues?.[2]?.value ?? '0'),
    }));
  }

  /**
   * Stretches where visits surged but almost nobody bought.
   *
   * Sessions are only trustworthy as a conversion denominator if they are people. When they are
   * not, every rate built on them is wrong while every total stays right -- which is the worst
   * kind of error, because the report looks precise. Dungarees' 1 April test reported conversion
   * down 42% over a window that was four-fifths automated traffic; the real figure was 7%.
   *
   * The test is deliberately a conjunction. Sessions far above the series' own normal level AND
   * conversion far below it. Either alone is ordinary: a seasonal peak lifts sessions and
   * conversion together, and a discount period cuts order value while conversion holds or rises.
   * Only non-buying traffic moves them in opposite directions and keeps doing it for weeks.
   *
   * Medians, not means, for "normal" -- the anomaly is often large enough to drag its own baseline
   * if averaged. A minimum run length keeps single odd days (an outage, a bank holiday) out of it.
   */
  private detectTrafficQuality(
    dailyData: { date: string; revenue: number; transactions: number; sessions: number }[],
    treatmentDate: string,
  ): TimeSeriesTrafficQuality {
    /** Sessions this far above normal to be worth looking at. */
    const SESSION_SURGE = 1.5;
    /** Conversion rate at or below this share of normal alongside it. */
    const CONVERSION_FLOOR = 0.6;
    /** Shorter runs are noise: an outage, a holiday, one odd day of press. */
    const MIN_RUN_DAYS = 14;
    /** Days with no traffic carry no signal either way. */
    const MIN_SESSIONS = 50;
    /**
     * Judged on a trailing week, not on single days.
     *
     * Daily figures carry a weekday shape: a Sunday inside a surge still sits below a Tuesday
     * outside it. Testing day by day therefore breaks a genuine six-week anomaly into fragments
     * too short to report -- on Dungarees, 41 separate days passed both tests and not one run
     * reached two weeks. A trailing seven-day window removes the weekday cycle, and an anomaly
     * that only shows up over weeks is exactly what this is meant to find.
     */
    const WINDOW = 7;

    const rows = dailyData.filter((r) => (r.sessions || 0) >= MIN_SESSIONS);
    if (rows.length < 60) {
      return {
        checked: false,
        reason: 'Not enough daily data to judge traffic quality.',
        anomalies: [],
        plain: null,
      };
    }

    const rolling: { date: string; sessions: number; transactions: number }[] = [];
    for (let i = WINDOW - 1; i < rows.length; i++) {
      let se = 0;
      let tx = 0;
      for (let k = i - WINDOW + 1; k <= i; k++) {
        se += rows[k]!.sessions;
        tx += rows[k]!.transactions;
      }
      rolling.push({ date: rows[i]!.date, sessions: se / WINDOW, transactions: tx / WINDOW });
    }

    const median = (xs: number[]): number => {
      const a = [...xs].sort((x, y) => x - y);
      const m = Math.floor(a.length / 2);
      return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
    };
    const normalSessions = median(rolling.map((r) => r.sessions));
    const normalCvr = median(
      rolling.map((r) => (r.sessions > 0 ? r.transactions / r.sessions : 0)),
    );
    if (!(normalSessions > 0) || !(normalCvr > 0)) {
      return {
        checked: false,
        reason: 'No purchases in this series to compare conversion against.',
        anomalies: [],
        plain: null,
      };
    }

    const suspect = (r: { sessions: number; transactions: number }) =>
      r.sessions >= normalSessions * SESSION_SURGE &&
      r.transactions / r.sessions <= normalCvr * CONVERSION_FLOOR;

    const anomalies: TimeSeriesTrafficAnomaly[] = [];
    let run: typeof rolling = [];
    const flush = () => {
      if (run.length >= MIN_RUN_DAYS) {
        const sess = run.reduce((a, r) => a + r.sessions, 0);
        const txn = run.reduce((a, r) => a + r.transactions, 0);
        anomalies.push({
          from: run[0]!.date,
          to: run[run.length - 1]!.date,
          days: run.length,
          sessionsPerDay: Math.round(sess / run.length),
          normalSessionsPerDay: Math.round(normalSessions),
          conversionRatePct: Math.round((txn / sess) * 10000) / 100,
          normalConversionRatePct: Math.round(normalCvr * 10000) / 100,
          excessSessions: Math.round(sess - normalSessions * run.length),
          hitsAfterPeriod: run[run.length - 1]!.date >= treatmentDate.slice(0, 10),
        });
      }
      run = [];
    };
    for (const r of rolling) {
      if (suspect(r)) run.push(r);
      else flush();
    }
    flush();

    if (anomalies.length === 0) {
      return { checked: true, reason: null, anomalies: [], plain: null };
    }
    const worst = [...anomalies].sort((a, b) => b.excessSessions - a.excessSessions)[0]!;
    const touchesResult = anomalies.some((a) => a.hitsAfterPeriod);
    const plain =
      `Visits surged while almost nobody bought between ${worst.from} and ${worst.to} ` +
      `(${worst.days} days): ${worst.sessionsPerDay.toLocaleString('en-US')} sessions a day against ` +
      `a normal ${worst.normalSessionsPerDay.toLocaleString('en-US')}, converting at ` +
      `${worst.conversionRatePct}% against a normal ${worst.normalConversionRatePct}%. ` +
      `That is roughly ${worst.excessSessions.toLocaleString('en-US')} extra visits that did not buy. ` +
      (touchesResult
        ? 'This overlaps the period being measured, so the conversion-rate figures below are not ' +
          'reliable. Revenue and order counts are unaffected, because traffic like this does not buy ' +
          '-- read those, and compare a window after it ended.'
        : 'It sits outside the measured period, so this result stands, but it will distort any ' +
          'conversion-rate comparison that spans it.');
    return { checked: true, reason: null, anomalies, plain };
  }

  /**
   * Same calendar window one year earlier, for the after-period.
   *
   * When the forecast is unreliable the report tells the analyst to fall back on the raw
   * before -> after change -- but "before" is the whole lookback (often 365 days), so that compares
   * an annual daily average against a few weeks. On a seasonal business it is not a before/after
   * read at all: Dungarees' 28-day after-period showed +39.4% against the annual mean and +21.5%
   * against the same 28 days a year earlier, and the second number is the honest one.
   *
   * Shifted by 364 days rather than a calendar year so weekdays still line up.
   *
   * The prior-year window is NOT taken from the lookback. It used to be, and that quietly coupled
   * two unrelated choices: a 6-month lookback cannot reach 12 months back, so the comparison
   * reported "only 56 of 236 days covered" and disappeared -- on exactly the runs that needed it
   * most, since a short lookback is what an analyst picks when the annual model fits badly. The
   * lookback governs the forecast baseline; this comparison governs the sanity check. They are
   * independent, so when the fetched series does not already cover last year's window we fetch
   * that window on its own (one extra date range, only when actually needed).
   */
  private async buildYoyMatchedComparison(
    dailyData: {
      date: string;
      revenue: number;
      transactions: number;
      sessions: number;
      impressions?: number;
      clicks?: number;
      cost?: number;
      ctr?: number;
      cpc?: number;
      roas?: number;
    }[],
    treatmentDate: string,
    afterEnd: string,
    metrics: string[],
    fetchRange: (
      from: string,
      to: string,
    ) => Promise<{ date: string; revenue: number; transactions: number; sessions: number }[]>,
  ): Promise<TimeSeriesYoyMatched> {
    const shift = (ymd: string, days: number): string => {
      const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const tyFrom = treatmentDate.slice(0, 10);
    const tyTo = afterEnd.slice(0, 10);
    const lyFrom = shift(tyFrom, -364);
    const lyTo = shift(tyTo, -364);

    const inRange = (d: string, a: string, b: string) => d >= a && d <= b;
    const hasVolume = (r: { revenue: number; transactions: number; sessions: number }) =>
      (r.revenue || 0) > 0 || (r.transactions || 0) > 0 || (r.sessions || 0) > 0;
    const tyRows = dailyData.filter((r) => inRange(r.date, tyFrom, tyTo));
    let lyRows = dailyData.filter((r) => inRange(r.date, lyFrom, lyTo));

    const needed = Math.ceil(tyRows.length * 0.8);
    // Coverage is judged on days that carry volume: a segment filter can return a row per day with
    // zeros, which looks like coverage and reads as a collapse to zero last year.
    if (tyRows.length > 0 && lyRows.filter(hasVolume).length < needed) {
      try {
        const fetched = await fetchRange(lyFrom, lyTo);
        if (fetched.length > lyRows.length) lyRows = fetched;
      } catch (err) {
        log.error('TimeSeries', 'prior-year window fetch failed:', err);
      }
    }

    const window = { from: tyFrom, to: tyTo, days: tyRows.length };
    const lyWindow = { from: lyFrom, to: lyTo, days: lyRows.length };

    // A partial prior-year window would understate LY and manufacture growth. Better to say the
    // comparison is unavailable than to publish a flattering number.
    const lyWithVolume = lyRows.filter(hasVolume).length;
    if (tyRows.length === 0 || lyWithVolume < needed) {
      return {
        available: false,
        reason:
          lyWithVolume === 0
            ? `No data for ${lyFrom} -> ${lyTo}, so there is nothing to compare this window against.`
            : `Only ${lyWithVolume} of ${tyRows.length} days have data for ${lyFrom} -> ${lyTo} — too thin to compare.`,
        window,
        lyWindow,
        metrics: {},
      };
    }

    // A count averages per day. A ratio is already a rate, so the honest aggregate is the whole
    // window's clicks over the whole window's impressions -- not the mean of the daily ratios,
    // which silently weights a quiet Sunday the same as a Black Friday.
    const perDay = (rows: typeof dailyData, key: string): number => {
      if (!rows.length) return 0;
      if (key === 'ctr') {
        const imp = rows.reduce((s, r) => s + (r.impressions || 0), 0);
        const clk = rows.reduce((s, r) => s + (r.clicks || 0), 0);
        return imp > 0 ? (clk / imp) * 100 : 0;
      }
      if (key === 'cpc') {
        const clk = rows.reduce((s, r) => s + (r.clicks || 0), 0);
        const cost = rows.reduce((s, r) => s + (r.cost || 0), 0);
        return clk > 0 ? cost / clk : 0;
      }
      if (key === 'roas') {
        const cost = rows.reduce((s, r) => s + (r.cost || 0), 0);
        const rev = rows.reduce((s, r) => s + (r.revenue || 0), 0);
        return cost > 0 ? rev / cost : 0;
      }
      return (
        rows.reduce((s, r) => s + (Number((r as Record<string, unknown>)[key]) || 0), 0) /
        rows.length
      );
    };

    const YOY_SUPPORTED = new Set([
      'revenue',
      'transactions',
      'sessions',
      'ctr',
      'clicks',
      'impressions',
      'cpc',
      'roas',
    ]);
    const out: TimeSeriesYoyMatched['metrics'] = {};
    for (const metric of metrics) {
      // The same-window-last-year read is the one number a merchant can check by hand, so it has
      // to cover whatever the verdict was called on. It previously stopped at the three GA4
      // metrics, which left the primary metric of every ad-platform test out of its own
      // sanity check.
      if (!YOY_SUPPORTED.has(metric)) continue;
      const ty = perDay(tyRows, metric);
      const ly = perDay(lyRows, metric);
      out[metric] = {
        tyPerDay: Math.round(ty * 100) / 100,
        lyPerDay: Math.round(ly * 100) / 100,
        deltaPct: ly > 0 ? Math.round(((ty - ly) / ly) * 1000) / 10 : null,
      };
    }

    return { available: true, reason: null, window, lyWindow, metrics: out };
  }

  /**
   * Run a time series analysis: fetch GA4 data, send to Python /timeseries endpoint, return results.
   */
  async runTimeSeriesAnalysis(params: {
    websiteId: string;
    websiteName: string;
    treatmentDate: string;
    beforeLookbackMonths: number;
    forecastEnabled: boolean;
    channelFilter?: string;
    endDate?: string;
    metrics?: string[];
    dataSource?: string;
    googleAdsSegment?: GoogleAdsSegment;
    segmentAxes?: AbSegmentAxes | null;
    // Gap handling: usable before-period date ranges the user selected. When present, before-period
    // days outside these ranges (i.e. detected data gaps, or unselected segments) are dropped before
    // forecasting. Omitted/empty = use the whole lookback window unchanged.
    beforePeriods?: { startDate: string; endDate: string }[];
    // Forward projection: months to project the seasonal forecast past the observed after-period
    // (0 = off). Returned per-metric as `projection` for the "next N months" planning view.
    projectionMonths?: number;
    // Saved test this run belongs to. When present the per-metric findings are persisted to
    // ab_timeseries_results, so the measured effect survives the browser session and a portfolio
    // record of interventions accumulates. Absent for ad-hoc runs from the wizard.
    testId?: number;
  }) {
    const {
      websiteId,
      websiteName,
      treatmentDate,
      beforeLookbackMonths,
      forecastEnabled,
      channelFilter,
      endDate,
      metrics,
      dataSource,
      googleAdsSegment,
      segmentAxes,
      beforePeriods,
      projectionMonths,
      testId,
    } = params;

    const treatYmd = treatmentDate.slice(0, 10);
    const fromYmd = addMonthsYmd(treatYmd, -beforeLookbackMonths);
    // Prefer the pinned end date from launch/config. Falling back to "today" is what made View
    // Report on a live test quietly widen past the dates the analyst set.
    const toDate = (endDate && String(endDate).slice(0, 10)) || todayYmd();

    // Google Ads data source (#779 Tier-3): fetch a native ad-platform daily series
    // (conversions_value → revenue, conversions → transactions) scoped to the segment, and feed
    // the same metric-agnostic Python forecast. GA4 path is unchanged. Sessions has no ad-platform
    // equivalent, so it's dropped for this source.
    //
    // The series also carries impressions, clicks and the three ratios derived from them. A feed
    // or ad-copy change reaches matching long before it reaches revenue, and on these accounts
    // conversion value is far too noisy to settle a test — Dungarees needs roughly 3,300 days of
    // data to call a 5% change on it, against 44 on CTR. Ratios matter more than the counts for
    // the same reason CTR beats clicks: dividing cancels the season and the traffic swing that
    // otherwise dominate the series.
    type DailyRow = {
      date: string;
      revenue: number;
      transactions: number;
      sessions: number;
      impressions?: number;
      clicks?: number;
      cost?: number;
      ctr?: number;
      cpc?: number;
      roas?: number;
    };
    let dailyData: DailyRow[];
    let activeMetrics: string[];
    // Same scoping as the main series, for any window we need outside the lookback (the
    // same-window-last-year comparison). Declared here so the two can never drift apart: a
    // prior-year read on a different segment than the after-period would be worse than none.
    let fetchRange: (from: string, to: string) => Promise<DailyRow[]>;
    if (dataSource === 'google_ads') {
      fetchRange = async (from, to) => {
        const rows = await googleAdsTimeSeriesService.fetchSeries(
          websiteId,
          from,
          to,
          googleAdsSegment ?? 'whole_account',
          segmentAxes,
        );
        return rows.map((r) => ({
          date: r.date,
          revenue: r.convValue,
          transactions: r.conversions,
          sessions: 0,
          impressions: r.impressions,
          clicks: r.clicks,
          cost: r.cost,
          // Ratios are left undefined rather than zero when the denominator is missing: a zero
          // would be read as a real reading of "no clicks at all" and drag the baseline down.
          ctr: r.impressions > 0 ? (r.clicks / r.impressions) * 100 : undefined,
          cpc: r.clicks > 0 ? r.cost / r.clicks : undefined,
          roas: r.cost > 0 ? r.convValue / r.cost : undefined,
        }));
      };
      dailyData = await fetchRange(fromYmd, toDate);
      activeMetrics = metrics ?? ['revenue', 'transactions'];
    } else {
      fetchRange = (from, to) =>
        this.fetchTimeSeriesData(
          websiteId,
          from,
          to,
          channelFilter && channelFilter !== 'sitewide' ? channelFilter : undefined,
          segmentAxes,
        );
      dailyData = await fetchRange(fromYmd, toDate);
      activeMetrics = metrics ?? ['revenue', 'transactions', 'sessions'];
    }

    // Gap handling: drop before-period days outside the selected usable periods (detected gaps and
    // unselected segments). After-period days (>= treatment) are always kept. The forecast's seasonal
    // model groups by calendar month/day-of-week, so non-contiguous kept days fit correctly.
    if (beforePeriods && beforePeriods.length > 0) {
      const inSelected = (d: string) =>
        beforePeriods.some((p) => d >= p.startDate && d <= p.endDate);
      dailyData = dailyData.filter((r) => r.date >= treatYmd || inSelected(r.date));
    }

    const pythonResponse = await axios
      .post(
        `${this.pythonServerUrl}/timeseries`,
        {
          websiteName,
          treatmentDate,
          metrics: activeMetrics,
          forecastEnabled,
          endDate: endDate ?? null,
          projectionMonths: projectionMonths ?? 0,
          dailyData,
        },
        { timeout: 120000, headers: { 'Content-Type': 'application/json' } },
      )
      .catch((err: unknown) => {
        // Axios reduces every one of these to "Request failed with status code 500", which reaches
        // the analyst as a bare 500 and cannot be acted on. An unreachable forecast service, a
        // window the model cannot fit and a malformed series are three different problems with
        // three different fixes, so each is named.
        const e = err as {
          code?: string;
          message?: string;
          response?: { status?: number; data?: unknown };
        };
        const target = `${this.pythonServerUrl}/timeseries`;
        if (e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' || e.code === 'ETIMEDOUT') {
          throw new Error(
            `The forecast service at ${target} is not reachable (${e.code}). It runs separately ` +
              `from Argos, so it has to be up for any seasonal check to run.`,
          );
        }
        const detail =
          typeof e.response?.data === 'string'
            ? e.response.data
            : e.response?.data != null
              ? JSON.stringify(e.response.data).slice(0, 500)
              : (e.message ?? 'no detail returned');
        throw new Error(
          `The forecast service rejected this run (HTTP ${e.response?.status ?? '?'}): ${detail}`,
        );
      });

    // Always attached, not only when the forecast fails: the analyst should be able to see the
    // like-for-like read next to the model's, and it costs nothing to compute.
    if (pythonResponse.data && typeof pythonResponse.data === 'object') {
      // Sessions are only a valid conversion denominator when they are people. Attached always,
      // so a clean series says so rather than staying silent.
      pythonResponse.data.trafficQuality = this.detectTrafficQuality(dailyData, treatmentDate);
      pythonResponse.data.yoyMatched = await this.buildYoyMatchedComparison(
        dailyData,
        treatmentDate,
        toDate,
        activeMetrics,
        fetchRange,
      );
    }

    if (testId) {
      // Never let a storage problem cost the analyst the analysis they just waited for.
      await this.saveTimeSeriesResults(testId, pythonResponse.data, {
        treatmentDate,
        afterEndDate: toDate,
        forecastEnabled,
      }).catch((err: unknown) => {
        log.error('TimeSeries', `Failed to persist results for test ${testId}:`, err);
      });
    }

    return pythonResponse.data;
  }

  /**
   * Persist one row per metric for a time-series run.
   *
   * History is kept rather than overwritten: re-running the same test as the after-window grows
   * produces a new row each time, so an effect can be watched firming up (or falling apart)
   * instead of only ever showing today's number.
   */
  private async saveTimeSeriesResults(
    testId: number,
    result: { results?: Record<string, any> } | null | undefined,
    ctx: { treatmentDate: string; afterEndDate: string; forecastEnabled: boolean },
  ): Promise<void> {
    const metrics = result?.results;
    if (!metrics || typeof metrics !== 'object') return;

    const connection = await argosPool.getConnection();
    try {
      for (const [metric, m] of Object.entries(metrics)) {
        if (!m || typeof m !== 'object') continue;
        const sig = (m as any).significance ?? null;
        const quality = (m as any).model_quality ?? null;

        await connection.execute(
          `INSERT INTO ab_timeseries_results
             (ab_test_id, metric, treatment_date, after_end_date, before_days, after_days,
              before_total, after_total, before_daily_avg, after_daily_avg, pct_change,
              vs_forecast_pct, vs_forecast_adj_pct, forecast_enabled,
              sig_strength, sig_p_value, sig_ci_low, sig_ci_high, sig_n_windows,
              model_mape, model_coverage, model_bias_pct, status_label)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            testId,
            metric,
            ctx.treatmentDate,
            ctx.afterEndDate,
            num((m as any).before_days) ?? 0,
            num((m as any).after_days) ?? 0,
            num((m as any).before_total),
            num((m as any).after_total),
            num((m as any).before_daily_avg),
            num((m as any).after_daily_avg),
            num((m as any).pct_change),
            num((m as any).vs_forecast_pct),
            num((m as any).vs_forecast_adjusted_pct),
            ctx.forecastEnabled ? 1 : 0,
            sig?.strength ?? null,
            num(sig?.p_value),
            num(sig?.ci_low),
            num(sig?.ci_high),
            num(sig?.n_windows),
            num(quality?.mape),
            num(quality?.coverage),
            num(quality?.bias_pct),
            (m as any).status ?? null,
          ],
        );
      }
      log.info(
        'TimeSeries',
        `Persisted ${Object.keys(metrics).length} metric result(s) for test ${testId}`,
      );
    } finally {
      connection.release();
    }
  }

  /**
   * Stored time-series findings for a test, newest run first. `latestOnly` collapses to the most
   * recent run per metric — the usual read for a report header.
   */
  async getTimeSeriesResults(
    testId: number,
    latestOnly = false,
  ): Promise<Record<string, unknown>[]> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT *,
                DATE_FORMAT(treatment_date, '%Y-%m-%d') AS treatment_date,
                DATE_FORMAT(after_end_date, '%Y-%m-%d') AS after_end_date
         FROM ab_timeseries_results
         WHERE ab_test_id = ?
         ORDER BY computed_at DESC, metric`,
        [testId],
      );
      const all = rows as Record<string, unknown>[];
      if (!latestOnly) return all;

      const seen = new Set<string>();
      return all.filter((r) => {
        const metric = String(r.metric);
        if (seen.has(metric)) return false;
        seen.add(metric);
        return true;
      });
    } finally {
      connection.release();
    }
  }

  /** Latest pinned after-end date stored for a time-series test, if any. */
  async getLatestTimeSeriesAfterEnd(testId: number): Promise<string | null> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT DATE_FORMAT(after_end_date, '%Y-%m-%d') AS after_end_date
         FROM ab_timeseries_results
         WHERE ab_test_id = ? AND after_end_date IS NOT NULL
         ORDER BY computed_at DESC
         LIMIT 1`,
        [testId],
      );
      const row = (rows as { after_end_date?: string }[])[0];
      return row?.after_end_date ?? null;
    } finally {
      connection.release();
    }
  }

  /**
   * Day-to-day variation of a daily series, as a percentage of its own mean.
   *
   * This is what decides whether a test on a metric is worth starting. The precision of an effect
   * estimate over n days scales as cv/sqrt(n), so a metric whose daily readings swing by 80% of
   * their own average needs roughly sixteen times the data of one that swings by 20%. Computed on
   * the before-period, which is the only data that exists at setup.
   *
   * Zero and non-finite readings are dropped rather than treated as zeroes: on a ratio they mean
   * "no denominator that day", and counting them would overstate the noise.
   */
  private seriesNoise(values: (number | null | undefined)[]): TimeSeriesMetricNoise | null {
    const clean = values.filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0,
    );
    if (clean.length < 14) return null;
    const mean = clean.reduce((a, b) => a + b, 0) / clean.length;
    if (!(mean > 0)) return null;
    const variance = clean.reduce((a, b) => a + (b - mean) ** 2, 0) / clean.length;
    return {
      meanDaily: Math.round(mean * 100) / 100,
      cvPct: Math.round((Math.sqrt(variance) / mean) * 1000) / 10,
      days: clean.length,
    };
  }

  /**
   * Validate a Google Ads time-series config (#779 Tier-3) so the "Validate data" button gives
   * the same kind of pre-run feedback as the GA4 path. Returns a TimeSeriesValidationResult built
   * from the ad-platform series for the chosen segment: whether an account is linked, how much
   * conv-value history exists, days-with-delivery in the window, and how far back data goes (to cap
   * the lookback stepper). Spike/gap detection is left light for now (empty) — daysAvailable vs the
   * requested window already surfaces sparse segments.
   */
  async validateGoogleAdsTimeSeries(
    websiteId: string,
    treatmentDate: string,
    lookbackMonths: number,
    segment: GoogleAdsSegment,
    today: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<TimeSeriesValidationResult> {
    void today;
    const unsupported = (reason: string): TimeSeriesValidationResult => ({
      supported: false,
      reason,
      beforePeriodStart: '',
      beforePeriodEnd: '',
      daysAvailable: 0,
      maxLookbackMonths: 0,
      lastDataDate: null,
      staleData: false,
      staleDays: 0,
      meanDailyRevenue: 0,
      totalRevenue: 0,
      spikeDays: [],
      gapPeriods: [],
    });

    const customerIds = await googleAdsTimeSeriesService.getCustomerIds(websiteId);
    if (customerIds.length === 0) {
      return unsupported('No Google Ads account is linked to this website.');
    }

    const fmt = (d: Date) => d.toISOString().split('T')[0]!;
    const treat = new Date(treatmentDate);
    const beforeEnd = new Date(treat);
    beforeEnd.setUTCDate(beforeEnd.getUTCDate() - 1);
    const beforeStart = new Date(beforeEnd);
    beforeStart.setMonth(beforeStart.getMonth() - lookbackMonths);
    // Inclusive of both ends, so the first day belongs to the month before the window. Without
    // this the health panel checked one day more than the analysis used, and the same screen
    // reported 731 days of baseline beside a 730-day before-period.
    beforeStart.setUTCDate(beforeStart.getUTCDate() + 1);
    // Wide probe (36 months) to find the earliest available day → lookback cap.
    const probeStart = new Date(beforeEnd);
    probeStart.setMonth(probeStart.getMonth() - 36);

    const beforeStartStr = fmt(beforeStart);
    const beforeEndStr = fmt(beforeEnd);
    const sparseSegment =
      segment !== 'whole_account' || isSparseSegmentFilter(undefined, segmentAxes);

    let allRows;
    try {
      allRows = await googleAdsTimeSeriesService.fetchSeries(
        websiteId,
        fmt(probeStart),
        beforeEndStr,
        segment,
        segmentAxes,
      );
    } catch (e: unknown) {
      return unsupported(
        `Could not fetch Google Ads data: ${e instanceof Error ? e.message : String(e)}`,
      );
    }

    if (allRows.length === 0) {
      return unsupported(
        `No Google Ads conversion-value data for the selected filters in the last 36 months.`,
      );
    }

    const windowRows = allRows.filter((r) => r.date >= beforeStartStr && r.date <= beforeEndStr);

    // Fill every calendar day so gap/spike checks match the GA4 path (and use the filtered series).
    // Iterated in UTC because the key is a toISOString() date: advancing it with the local
    // getDate/setDate pair drifts across a DST change and silently drops the final day, which is
    // what made one screen report 731, 730 and 729 days of the same before-period.
    const byDate = new Map(windowRows.map((r) => [r.date, r]));
    const filled: { date: string; value: number; traffic: number }[] = [];
    const cur = new Date(beforeStartStr);
    const endD = new Date(beforeEndStr);
    while (cur <= endD) {
      const d = cur.toISOString().split('T')[0]!;
      const row = byDate.get(d);
      filled.push({ date: d, value: row?.convValue ?? 0, traffic: row?.cost ?? 0 });
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const daysAvailable = filled.length;
    const totalRevenue = filled.reduce((s, r) => s + r.value, 0);
    const meanDailyRevenue = daysAvailable > 0 ? totalRevenue / daysAvailable : 0;

    const revenues = filled.map((r) => r.value);
    const mean = meanDailyRevenue;
    const variance =
      revenues.length > 0
        ? revenues.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / revenues.length
        : 0;
    const std = Math.sqrt(variance);
    const SPIKE_Z = 2.5;
    const spikeDays = filled
      .filter((r) => std > 0 && (r.value - mean) / std > SPIKE_Z)
      .map((r) => ({
        date: r.date,
        revenue: r.value,
        zScore: Math.round(((r.value - mean) / std) * 10) / 10,
      }))
      .sort((a, b) => b.zScore - a.zScore)
      .slice(0, 5);

    const { gapPeriods, segments } = detectGapsAndSegments(filled, { sparseSegment });

    const lastDataDate = allRows[allRows.length - 1]!.date; // fetchSeries returns date-sorted

    const earliestDataDate = allRows[0]!.date;
    const daysOfHistory = Math.floor(
      (beforeEnd.getTime() - new Date(earliestDataDate).getTime()) / 86400000,
    );
    const maxLookbackMonths = Math.max(1, Math.floor(daysOfHistory / 30.44));

    const staleDays = Math.max(
      0,
      Math.round((beforeEnd.getTime() - new Date(lastDataDate).getTime()) / 86400000),
    );

    // Per-metric day-to-day variation for the setup-time feasibility estimate. Built from
    // windowRows (days with actual delivery) rather than the zero-filled series: a filled zero is
    // an absent reading, and averaging it in would make every metric look far noisier than it is.
    const metricNoise: Record<string, TimeSeriesMetricNoise> = {};
    const addNoise = (
      key: string,
      pick: (r: (typeof windowRows)[number]) => number | undefined,
    ) => {
      const n = this.seriesNoise(windowRows.map(pick));
      if (n) metricNoise[key] = n;
    };
    addNoise('revenue', (r) => r.convValue);
    addNoise('transactions', (r) => r.conversions);
    addNoise('clicks', (r) => r.clicks);
    addNoise('impressions', (r) => r.impressions);
    // Ratios vary far less from day to day than the counts they are built from, which is exactly
    // why a matching change settles on CTR long before it settles on conversion value. They have
    // to be measured per day, not derived from the period totals.
    addNoise('ctr', (r) => (r.impressions > 0 ? (r.clicks / r.impressions) * 100 : undefined));
    addNoise('cpc', (r) => (r.clicks > 0 ? r.cost / r.clicks : undefined));
    addNoise('roas', (r) => (r.cost > 0 ? r.convValue / r.cost : undefined));

    return {
      supported: daysAvailable > 0,
      reason:
        daysAvailable > 0
          ? undefined
          : `No Google Ads data for the selected filters in the ${lookbackMonths}-month window.`,
      beforePeriodStart: beforeStartStr,
      beforePeriodEnd: beforeEndStr,
      daysAvailable,
      maxLookbackMonths,
      lastDataDate,
      staleData: staleDays > 3,
      staleDays,
      meanDailyRevenue: Math.round(meanDailyRevenue),
      totalRevenue: Math.round(totalRevenue),
      spikeDays,
      gapPeriods,
      segments,
      gapDetectionRelaxed: sparseSegment,
      metricNoise,
    };
  }

  /**
   * Run complete AB test analysis by fetching all data and sending to Python server
   */
  async runCompleteAnalysis(
    clientId: string,
    websiteId: string,
    clientName: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo', // Receive splitType
  ) {
    try {
      log.info('ab-testing', `Starting complete AB test analysis for split type: ${splitType}`);

      // Fetch all 4 datasets in parallel
      const [productData, baselineAcquisition, testAcquisition, campaignSummary] =
        await Promise.all([
          // Pass splitType to fetchProductData to change the GA4 dimension
          this.fetchProductData(websiteId, baselineStartDate, testEndDate, splitType),
          this.fetchAcquisitionMetrics(websiteId, baselineStartDate, baselineEndDate),
          this.fetchAcquisitionMetrics(websiteId, testStartDate, testEndDate),
          this.fetchCampaignSummary(websiteId, baselineStartDate, testEndDate),
        ]);

      log.info(
        'ab-testing',
        `Fetched data - Product/Geo: ${productData.length}, Baseline: ${baselineAcquisition.length}, Test: ${testAcquisition.length}, Campaign: ${campaignSummary.length}`,
      );

      // Send to Python server for processing
      const pythonResponse = await axios.post(
        `${this.pythonServerUrl}/process`,
        {
          clientId,
          websiteId,
          clientName,
          baselineStartDate,
          baselineEndDate,
          testStartDate,
          testEndDate,
          splitType, // Pass splitType to Python
          productData,
          baselineAcquisition,
          testAcquisition,
          campaignSummary,
        },
        {
          timeout: 120000, // 2 minute timeout
          headers: {
            'Content-Type': 'application/json',
          },
        },
      );

      log.info('ab-testing', 'Python server processing completed');

      return pythonResponse.data;
    } catch (error: unknown) {
      log.error('ab-testing', 'Error in runCompleteAnalysis:', error);
      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
          throw new Error(
            `Python server is not running. Please start it (expected at ${this.pythonServerUrl}).`,
          );
        }
        throw new Error(`Python server error: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Prepare the payload needed for Python server A/B testing analysis
   */
  async preparePayload(
    clientId: string,
    websiteId: string,
    baselineStartDate: string,
    baselineEndDate: string,
    testStartDate: string,
    testEndDate: string,
  ): Promise<AbTestingPayload> {
    const ga4PropertyId = await this.getGa4PropertyId(websiteId);

    if (!ga4PropertyId) {
      throw new Error('GA4 Property ID not found for this website');
    }

    const geoSplit = {
      baseline: [
        'Alabama',
        'Alaska',
        'Arizona',
        'Arkansas',
        'Colorado',
        'Connecticut',
        'Delaware',
        'Florida',
        'Georgia',
        'Hawaii',
        'Idaho',
        'Illinois',
        'Indiana',
        'Iowa',
        'Kansas',
        'Kentucky',
        'Louisiana',
        'Maine',
        'Maryland',
        'Massachusetts',
        'Michigan',
        'Minnesota',
        'Mississippi',
        'Missouri',
        'Montana',
      ],
      test: [
        'Nebraska',
        'Nevada',
        'New Hampshire',
        'New Jersey',
        'New Mexico',
        'New York',
        'North Carolina',
        'North Dakota',
        'Ohio',
        'Oklahoma',
        'Oregon',
        'Pennsylvania',
        'Rhode Island',
        'South Carolina',
        'South Dakota',
        'Tennessee',
        'Texas',
        'Utah',
        'Vermont',
        'Virginia',
        'Washington',
        'West Virginia',
        'Wisconsin',
        'Wyoming',
      ],
    };

    const metrics = [
      'ecommercePurchases',
      'purchaseRevenue',
      'itemsClickedInList',
      'itemsClickedInPromotion',
      'itemsViewed',
      'sessions',
      'totalUsers',
      'newUsers',
      'engagedSessions',
      'averageSessionDuration',
      'screenPageViews',
      'eventCount',
    ];

    const payload: AbTestingPayload = {
      clientId,
      websiteId,
      ga4PropertyId,
      baselineStartDate,
      baselineEndDate,
      testStartDate,
      testEndDate,
      splitType: 'product', // Default split type
      geoSplit,
      metrics,
    };

    return payload;
  }

  /**
   * Fetch main product/geo data for the 6-month period
   * CSV 1: date, itemName/region, itemRevenue, itemsPurchased
   */
  /**
   * Whether ab_tests carries the segment_axes column yet.
   *
   * The axes (Device, New vs returning, Brand, Campaign type, Landing page, Product group, Search
   * partners, Conversion action) are applied when a test is created and then lost: the table
   * persists channel_filter_dimension and channel_filter_value and nothing else. So monitoring
   * measures a launched split across every device and brand even when the test was scoped to one,
   * and re-opening a launched time-series test silently drops its cuts.
   *
   * Every read and write here is guarded and the code no-ops without the column -- exactly as the
   * change-history reads guard campaign_id and channel_type -- so the tool works either way.
   *
   * Only a yes is cached for the life of the process. A no is a different kind of answer: it means
   * the ALTER has not been run yet, and the moment someone runs it every server already up keeps
   * writing NULL and selecting NULL until it happens to be restarted -- silently, with nothing in
   * the logs to notice. That is exactly how the column spent its first hours live. So a no is
   * re-checked after a minute: one information_schema row, on paths that are already talking to
   * the database, in exchange for the column starting to work on its own.
   */
  private segmentAxesColumnPresent: boolean | null = null;

  /** When the last negative probe ran. A positive answer never expires and is not timed. */
  private segmentAxesProbedAt = 0;

  /** How long a "column is missing" answer is trusted before asking again. */
  private static readonly SEGMENT_AXES_RECHECK_MS = 60_000;

  private async hasSegmentAxesColumn(
    connection: import('mysql2/promise').PoolConnection,
  ): Promise<boolean> {
    if (this.segmentAxesColumnPresent === true) return true;
    if (
      this.segmentAxesColumnPresent === false &&
      Date.now() - this.segmentAxesProbedAt < AbTestingService.SEGMENT_AXES_RECHECK_MS
    ) {
      return false;
    }
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ab_tests'
            AND COLUMN_NAME = 'segment_axes'`,
      );
      this.segmentAxesColumnPresent = (rows as any[]).length > 0;
    } catch {
      this.segmentAxesColumnPresent = false;
    }
    this.segmentAxesProbedAt = Date.now();
    return this.segmentAxesColumnPresent;
  }

  /**
   * Whether ab_test_results carries the control_growth_pct column yet.
   *
   * Guarded for the same reason as segment_axes, with one difference that matters: this column is
   * read on the path that renders a report. Selecting it unguarded before the ALTER has run does
   * not cost a feature, it throws ER_BAD_FIELD_ERROR and no report opens at all. So the guard is
   * not a nicety here -- it is what lets this merge in either order.
   *
   * Absent, the select yields NULL and the inserts leave the column out. The client already reads
   * a null controlGrowthPct as "no range available" and shows the incremental total on its own,
   * which is what every row written before the column says anyway.
   *
   * Same caching rule: a yes is permanent, a no expires after a minute so the column starts
   * working on its own the moment someone runs the ALTER, rather than at the next restart.
   */
  private controlGrowthColumnPresent: boolean | null = null;

  /** When the last negative probe ran. A positive answer never expires and is not timed. */
  private controlGrowthProbedAt = 0;

  /** How long a "column is missing" answer is trusted before asking again. */
  private static readonly CONTROL_GROWTH_RECHECK_MS = 60_000;

  private async hasControlGrowthColumn(
    connection: import('mysql2/promise').PoolConnection,
  ): Promise<boolean> {
    if (this.controlGrowthColumnPresent === true) return true;
    if (
      this.controlGrowthColumnPresent === false &&
      Date.now() - this.controlGrowthProbedAt < AbTestingService.CONTROL_GROWTH_RECHECK_MS
    ) {
      return false;
    }
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ab_test_results'
            AND COLUMN_NAME = 'control_growth_pct'`,
      );
      this.controlGrowthColumnPresent = (rows as any[]).length > 0;
    } catch {
      this.controlGrowthColumnPresent = false;
    }
    this.controlGrowthProbedAt = Date.now();
    return this.controlGrowthColumnPresent;
  }

  /** JSON from the column, or null. Never throws on a malformed value. */
  private parseSegmentAxes(raw: unknown): AbSegmentAxes | null {
    if (raw == null) return null;
    try {
      const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return v && typeof v === 'object' && Object.keys(v).length > 0 ? (v as AbSegmentAxes) : null;
    } catch {
      return null;
    }
  }

  /** Serialised axes for storage, or null when nothing is set (keeps the column meaningful). */
  private serialiseSegmentAxes(axes?: AbSegmentAxes | null): string | null {
    if (!axes || typeof axes !== 'object') return null;
    const entries = Object.entries(axes).filter(([, v]) => {
      if (v == null) return false;
      if (Array.isArray(v)) return v.length > 0;
      return v !== 'all' && v !== '' && v !== 'include';
    });
    return entries.length ? JSON.stringify(Object.fromEntries(entries)) : null;
  }

  async fetchProductData(
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string,
    splitType: 'product' | 'geo', // Receive splitType
    countryFilter?: string,
    channelFilter?: string, // scope the split to a GA4 channel (sitewide/undefined = all traffic)
    dataSource?: string, // 'google_ads' → split on ad-platform product data (#779 Tier-3, 3b)
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<ProductDataRow[]> {
    // Google Ads split (#779 Tier-3): units measured in Google Ads conversion value /
    // conversions. Product (3b) = products via shopping_performance_view; geo (3c) = US/CA
    // states/provinces via geographic_view.
    if (dataSource === 'google_ads') {
      if (splitType === 'geo') {
        let countryCodes = ['US'];
        if (countryFilter === 'US_CA') countryCodes = ['US', 'CA'];
        else if (countryFilter === 'CA' || countryFilter === 'Canada') countryCodes = ['CA'];
        return googleAdsTimeSeriesService.fetchGeoSplitData(
          websiteId,
          baselineStartDate,
          testEndDate,
          countryCodes,
          channelFilter,
          segmentAxes,
        );
      }
      return googleAdsTimeSeriesService.fetchProductSplitData(
        websiteId,
        baselineStartDate,
        testEndDate,
        channelFilter,
        segmentAxes,
      );
    }

    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      throw new Error('GA4 API is not configured on the server');
    }

    try {
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      const propertyId = await this.getGa4PropertyId(websiteId);

      // Use the original 2-dimension query — adding 'country' as a dimension causes 0 rows
      // for this GA4 property. Instead, filter US states post-fetch using a known list.
      const isGeo = splitType === 'geo';
      // itemId, not itemName: the unit key must survive a product being renamed mid-test.
      const dimensionName = isGeo ? 'region' : 'itemId';
      // Geo splits measure each region's total purchase outcome → event-scoped totalRevenue +
      // transactions (orders), matching validateSplitConfig and fetchYoyGeoSnapshots. Product
      // splits measure per-item outcome → item-scoped itemRevenue + itemsPurchased. GA4 disallows
      // mixing event- and item-scoped metrics in one request, so each split type stays in one
      // scope. (Previously geo also used item-scoped metrics — a copy-paste from the product path —
      // which measured item units instead of orders and disagreed with validation/YoY totals.)
      // Sessions is event-scoped like the geo metrics, so it can ride along on the geo request.
      // It cannot be added to the product request: item-scoped metrics may not be mixed with
      // event-scoped ones. That is why monitoring sessions are geo-only.
      const metricNames = isGeo
        ? ['totalRevenue', 'transactions', 'sessions']
        : ['itemRevenue', 'itemsPurchased'];

      // Channel scoping is applied server-side via sessionDefaultChannelGroup (buildGa4Filter).
      // Country stays a post-fetch US-state filter — adding country as a *dimension* zeroes this
      // property's rows, so countryFilter is intentionally not passed into the GA4 filter here.
      const request = {
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: baselineStartDate, endDate: testEndDate }],
        dimensions: [{ name: 'date' }, { name: dimensionName }],
        metrics: metricNames.map((name) => ({ name })),
        limit: 100000,
        ...buildGa4Filter(null, channelFilter, segmentAxes),
      };

      const [response] = await analyticsDataClient.runReport(request);

      const US_STATES = new Set([
        'Alabama',
        'Alaska',
        'Arizona',
        'Arkansas',
        'California',
        'Colorado',
        'Connecticut',
        'Delaware',
        'Florida',
        'Georgia',
        'Hawaii',
        'Idaho',
        'Illinois',
        'Indiana',
        'Iowa',
        'Kansas',
        'Kentucky',
        'Louisiana',
        'Maine',
        'Maryland',
        'Massachusetts',
        'Michigan',
        'Minnesota',
        'Mississippi',
        'Missouri',
        'Montana',
        'Nebraska',
        'Nevada',
        'New Hampshire',
        'New Jersey',
        'New Mexico',
        'New York',
        'North Carolina',
        'North Dakota',
        'Ohio',
        'Oklahoma',
        'Oregon',
        'Pennsylvania',
        'Rhode Island',
        'South Carolina',
        'South Dakota',
        'Tennessee',
        'Texas',
        'Utah',
        'Vermont',
        'Virginia',
        'Washington',
        'West Virginia',
        'Wisconsin',
        'Wyoming',
        'District of Columbia',
      ]);

      const data: ProductDataRow[] = [];

      if (response.rows) {
        for (const row of response.rows) {
          const date = row.dimensionValues?.[0]?.value || '';
          const itemOrRegionName = row.dimensionValues?.[1]?.value || '';
          // For geo splits filtered to US: only keep known US states
          if (isGeo && countryFilter && !US_STATES.has(itemOrRegionName)) continue;
          const itemRevenue = parseFloat(row.metricValues?.[0]?.value || '0');
          const itemsPurchased = parseFloat(row.metricValues?.[1]?.value || '0');
          const sessions = isGeo ? parseFloat(row.metricValues?.[2]?.value || '0') : undefined;

          // Format date from YYYYMMDD to YYYY-MM-DD
          const formattedDate =
            date.length === 8
              ? `${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}`
              : date;

          data.push({
            date: formattedDate,
            itemName: itemOrRegionName, // Store region/state here
            itemRevenue,
            itemsPurchased,
            ...(sessions === undefined ? {} : { sessions }),
          });
        }
      }

      return data;
    } catch (error: unknown) {
      log.error('ab-testing', 'Error fetching product data:', error);
      throw new Error(
        `Failed to fetch product data: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Fetch acquisition metrics for baseline and test periods
   * CSV 2: date, sessionCampaignName, advertiserAdImpressions, advertiserAdClicks,
   * advertiserAdCost, sessionKeyEventRate:purchase, purchaseRevenue, returnOnAdSpend
   */
  async fetchAcquisitionMetrics(
    websiteId: string,
    startDate: string,
    endDate: string,
  ): Promise<AcquisitionMetricsRow[]> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      throw new Error('GA4 API is not configured on the server');
    }

    try {
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      const propertyId = await this.getGa4PropertyId(websiteId);

      let dimensionsUsed = [{ name: 'date' }, { name: 'sessionCampaignName' }];

      let request = {
        property: `properties/${propertyId}`,
        dateRanges: [
          {
            startDate,
            endDate,
          },
        ],
        dimensions: dimensionsUsed,
        metrics: [
          { name: 'advertiserAdImpressions' },
          { name: 'advertiserAdClicks' },
          { name: 'advertiserAdCost' },
          { name: 'sessionKeyEventRate:purchase' },
          { name: 'purchaseRevenue' },
          { name: 'returnOnAdSpend' },
        ],
        limit: 100000,
      };

      let response;
      try {
        [response] = await analyticsDataClient.runReport(request);
      } catch {
        // Fallback for reports that cannot combine date and campaign
        dimensionsUsed = [{ name: 'date' }];

        request = {
          property: `properties/${propertyId}`,
          dateRanges: [
            {
              startDate,
              endDate,
            },
          ],
          dimensions: dimensionsUsed,
          metrics: [
            { name: 'advertiserAdImpressions' },
            { name: 'advertiserAdClicks' },
            { name: 'advertiserAdCost' },
            { name: 'sessionKeyEventRate:purchase' },
            { name: 'purchaseRevenue' },
            { name: 'returnOnAdSpend' },
          ],
          limit: 100000,
        };
        [response] = await analyticsDataClient.runReport(request);
      }

      const data: AcquisitionMetricsRow[] = [];

      if (response.rows) {
        for (const row of response.rows) {
          const date = row.dimensionValues?.[0]?.value || '';

          const sessionCampaignName =
            dimensionsUsed.length > 1
              ? row.dimensionValues?.[1]?.value || '(not set)'
              : '(not set)';

          const advertiserAdImpressions = parseFloat(row.metricValues?.[0]?.value || '0');
          const advertiserAdClicks = parseFloat(row.metricValues?.[1]?.value || '0');
          const advertiserAdCost = parseFloat(row.metricValues?.[2]?.value || '0');
          const sessionKeyEventRate = parseFloat(row.metricValues?.[3]?.value || '0');
          const purchaseRevenue = parseFloat(row.metricValues?.[4]?.value || '0');
          const returnOnAdSpend = parseFloat(row.metricValues?.[5]?.value || '0');

          // Format date from YYYYMMDD to YYYY-MM-DD
          const formattedDate =
            date.length === 8
              ? `${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}`
              : date;

          data.push({
            date: formattedDate,
            sessionCampaignName,
            advertiserAdImpressions,
            advertiserAdClicks,
            advertiserAdCost,
            sessionKeyEventRate,
            purchaseRevenue,
            returnOnAdSpend,
          });
        }
      }

      return data;
    } catch (error: unknown) {
      log.error('ab-testing', 'Error fetching acquisition metrics:', error);
      throw new Error(
        `Failed to fetch acquisition metrics: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Fetch campaign summary for the full 6-month period
   * CSV 3: sessionCampaignName, sessionCampaignId, sessionSource, sessionMedium,
   * itemRevenue, itemsPurchased, sessions
   */
  async fetchCampaignSummary(
    websiteId: string,
    baselineStartDate: string,
    testEndDate: string,
  ): Promise<CampaignSummaryRow[]> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      throw new Error('GA4 API is not configured on the server');
    }

    try {
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      const propertyId = await this.getGa4PropertyId(websiteId);

      const request = {
        property: `properties/${propertyId}`,
        dateRanges: [
          {
            startDate: baselineStartDate,
            endDate: testEndDate,
          },
        ],
        dimensions: [
          { name: 'sessionCampaignName' },
          { name: 'sessionCampaignId' },
          { name: 'sessionSource' },
          { name: 'sessionMedium' },
        ],
        metrics: [{ name: 'itemRevenue' }, { name: 'itemsPurchased' }, { name: 'sessions' }],
        limit: 5000,
      };

      const [response] = await analyticsDataClient.runReport(request);

      const data: CampaignSummaryRow[] = [];

      if (response.rows) {
        for (const row of response.rows) {
          const sessionCampaignName = row.dimensionValues?.[0]?.value || '(not set)';
          const sessionCampaignId = row.dimensionValues?.[1]?.value || '';
          const sessionSource = row.dimensionValues?.[2]?.value || '';
          const sessionMedium = row.dimensionValues?.[3]?.value || '';
          const itemRevenue = parseFloat(row.metricValues?.[0]?.value || '0');
          const itemsPurchased = parseFloat(row.metricValues?.[1]?.value || '0');
          const sessions = parseFloat(row.metricValues?.[2]?.value || '0');

          data.push({
            sessionCampaignName,
            sessionCampaignId,
            sessionSource,
            sessionMedium,
            itemRevenue,
            itemsPurchased,
            sessions,
          });
        }
      }

      return data;
    } catch (error: unknown) {
      log.error('ab-testing', 'Error fetching campaign summary:', error);
      throw new Error(
        `Failed to fetch campaign summary: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Get GA4 Property ID from database for a given website
   */
  private async getGa4PropertyId(websiteId: string): Promise<string | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT ga4 
         FROM websites 
         WHERE id = ?`,
        [websiteId],
      );

      if (rows.length > 0 && rows[0]) {
        return rows[0].ga4 || null;
      }
      return null;
    } catch (error) {
      log.error('ab-testing', 'Error fetching GA4 Property ID:', error);
      throw new Error('Failed to fetch GA4 Property ID');
    }
  }

  // ── DB-reading methods for the UI ────────────────────────────────────────

  async getTests(websiteId?: number): Promise<AbTestListItem[]> {
    const connection = await argosPool.getConnection();
    try {
      const whereClause = websiteId ? 'WHERE t.website_id = ?' : '';
      const params: any[] = websiteId ? [websiteId] : [];
      // Guarded like every other read here: absent column selects NULL, which the client reads
      // as "no cuts" -- the same thing every row says today.
      const listAxesSelect = (await this.hasSegmentAxesColumn(connection))
        ? 't.segment_axes'
        : 'NULL';

      const [rows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT
          t.id, t.name, t.test_type, t.data_source, t.num_groups, t.status,
          DATE_FORMAT(t.start_date, '%Y-%m-%d') AS start_date,
          DATE_FORMAT(t.end_date, '%Y-%m-%d') AS ts_end_date,
          t.lookback_months, t.forecast_enabled, t.before_periods, t.channel_filter_value,
          t.optimization_metric, t.target_lift_pct,
          ${listAxesSelect} AS segment_axes,
          t.launched_at, t.website_id, t.launched_snapshot_id,
          w.name AS website_name,
          c.name AS client_name,
          g.id AS generation_id, g.power_est_days, g.composite_rmse,
          DATE_FORMAT(g.analysis_start_date, '%Y-%m-%d') AS analysis_start_date,
          DATE_FORMAT(g.analysis_end_date, '%Y-%m-%d') AS analysis_end_date
        FROM ab_tests t
        JOIN websites w ON t.website_id = w.id
        JOIN clients c ON c.id = w.client_id
        LEFT JOIN ab_test_generations g ON g.id = t.launched_snapshot_id
        ${whereClause}
        ORDER BY t.launched_at DESC, t.id DESC
      `,
        params,
      );

      return (rows as any[]).map((row) => {
        const tsConfig = parseTimeSeriesConfigBlob(row.before_periods);
        return {
          id: row.id,
          name: row.name,
          clientName: row.client_name,
          websiteId: row.website_id,
          websiteName: row.website_name,
          testType: row.test_type,
          dataSource: row.data_source,
          numGroups: row.num_groups,
          status: row.status,
          startDate: row.start_date ?? null,
          launchedAt: row.launched_at ?? null,
          generationId: row.generation_id ?? null,
          powerEstDays: row.power_est_days ?? null,
          compositeRmse: row.composite_rmse ?? null,
          analysisStartDate: row.analysis_start_date ?? null,
          analysisEndDate: row.analysis_end_date ?? null,
          // Time-series config (null for geo/product) — lets the client rebuild the draft to
          // re-run a launched time-series test from the list.
          treatmentDate: row.start_date ?? null,
          lookbackMonths: row.lookback_months ?? null,
          forecastEnabled: row.forecast_enabled != null ? Boolean(row.forecast_enabled) : null,
          channelValue: row.channel_filter_value ?? null,
          segmentAxes: this.parseSegmentAxes(row.segment_axes),
          tsEndDate: row.ts_end_date ?? null,
          beforePeriods: tsConfig.beforePeriods,
          supportingMetrics: tsConfig.supportingMetrics,
          tsMetricEndDates: tsConfig.metricEndDates,
          // The metric the verdict is judged on and the effect size worth detecting, both chosen
          // at setup. Columns existed all along; time-series wrote placeholders into them.
          primaryMetric: row.optimization_metric ?? null,
          targetLiftPct: row.target_lift_pct != null ? Number(row.target_lift_pct) : null,
        };
      });
    } finally {
      connection.release();
    }
  }

  // Persist a launched time-series test. Time-series has no split/generation, so the config is
  // stored directly on ab_tests: treatment date -> start_date, channel -> channel_filter_*,
  // lookback_months + forecast_enabled in the new columns. status 'launched' = shown as "Live".
  async launchTimeSeries(params: {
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
    /** Device / brand / campaign-type cuts, persisted so a relaunch measures the same population. */
    segmentAxes?: AbSegmentAxes | null;
    /** Metric the verdict is judged on. Falls back to the old hardcoded default. */
    primaryMetric?: string | null;
    /**
     * Context metrics shown alongside the primary. Empty array = primary only. Persisted in the
     * before_periods JSON envelope so View Report does not invent every metric the source offers.
     */
    supportingMetrics?: string[] | null;
    /** Per-metric measured-through dates from the setup plan. */
    metricEndDates?: Record<string, string> | null;
    /** Effect size worth detecting, in percent. Was written as a literal 0 for every test. */
    targetLiftPct?: number | null;
    userId?: number;
    /**
     * `segmentationSaved` is false when the test was configured with device/brand/campaign-type
     * cuts that the database has nowhere to put. The caller has to surface that: a test launched
     * on Shopping + PMax that reopens as the whole account measures a different population, and on
     * this account that is the difference between +5.9% and -4.1% on the same change.
     */
  }): Promise<{ testId: number; segmentationSaved: boolean }> {
    const connection = await argosPool.getConnection();
    try {
      const periodsJson = serializeTimeSeriesConfigBlob({
        beforePeriods: params.beforePeriods,
        supportingMetrics: params.supportingMetrics ?? [],
        metricEndDates: params.metricEndDates,
      });
      const isGoogleAds = params.dataSource === 'google_ads';
      const dataSource = isGoogleAds ? 'google_ads' : 'ga4';
      const channelDimension = isGoogleAds
        ? 'google_ads_segment'
        : params.channelValue
          ? 'sessionDefaultChannelGroup'
          : null;
      const channelValue = isGoogleAds
        ? params.googleAdsSegment || 'whole_account'
        : params.channelValue || null;
      // Persist the segment cuts alongside the channel filter, so a relaunch and the monitoring
      // job both measure the population the test was actually built on. Guarded: without the
      // column the statement is byte-identical to what it was before.
      const hasAxes = await this.hasSegmentAxesColumn(connection);
      const axesJson = this.serialiseSegmentAxes(params.segmentAxes);
      const axesColumn = hasAxes ? ', segment_axes' : '';
      const axesPlaceholder = hasAxes ? ', ?' : '';
      const axesValue = hasAxes ? [axesJson] : [];

      const [result] = await connection.execute(
        `INSERT INTO ab_tests
           (website_id, name, test_type, data_source, num_groups, status, target_lift_pct,
            created_by, optimization_metric, start_date, end_date,
            channel_filter_dimension, channel_filter_value, lookback_months, forecast_enabled,
            before_periods${axesColumn}, launched_at)
         VALUES (?, ?, 'time_series', ?, 1, 'launched', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${axesPlaceholder}, NOW())`,
        [
          params.websiteId,
          params.testName || 'Untitled Time Series',
          dataSource,
          // target_lift_pct is NOT NULL decimal(5,2); it used to be written as a literal 0,
          // which is why nothing could ever say "the effect you want is too small to see".
          params.targetLiftPct != null ? params.targetLiftPct : 5,
          params.userId ?? 27,
          params.primaryMetric || (isGoogleAds ? 'ctr' : 'revenue'),
          params.treatmentDate,
          params.endDate || null,
          channelDimension,
          channelValue,
          params.beforeLookbackMonths,
          params.forecastEnabled ? 1 : 0,
          periodsJson,
          ...axesValue,
        ],
      );
      return {
        testId: (result as any).insertId,
        segmentationSaved: hasAxes || axesJson == null,
      };
    } finally {
      connection.release();
    }
  }

  async getTestSplit(testId: number): Promise<AbTestSplitPreview | null> {
    const connection = await argosPool.getConnection();
    try {
      const [testRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT t.id, t.launched_snapshot_id,
               g.id AS generation_id, g.power_est_days, g.composite_rmse,
               DATE_FORMAT(g.analysis_start_date, '%Y-%m-%d') AS analysis_start_date,
               DATE_FORMAT(g.analysis_end_date, '%Y-%m-%d') AS analysis_end_date
        FROM ab_tests t
        JOIN ab_test_generations g ON g.id = t.launched_snapshot_id
        WHERE t.id = ?
        LIMIT 1
      `,
        [testId],
      );

      if ((testRows as any[]).length === 0) return null;
      const tRow = (testRows as any[])[0];
      const generationId: number = tRow.generation_id;

      const [groupRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT id, group_index, group_role, group_label,
               baseline_sessions, baseline_transactions, baseline_revenue
        FROM ab_test_groups
        WHERE generation_id = ?
        ORDER BY group_index
      `,
        [generationId],
      );

      const [unitCounts] = await connection.execute<RowDataPacket[]>(
        `
        SELECT group_id, COUNT(*) AS unit_count
        FROM ab_test_units
        WHERE generation_id = ? AND is_auto_excluded = 0
        GROUP BY group_id
      `,
        [generationId],
      );

      const [moeRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT horizon_days, metric, moe_pct
        FROM ab_moe_table
        WHERE generation_id = ?
        ORDER BY horizon_days, metric
      `,
        [generationId],
      );

      const unitCountMap: Record<number, number> = {};
      (unitCounts as any[]).forEach((r: any) => {
        unitCountMap[r.group_id] = Number(r.unit_count);
      });

      const groups: AbTestGroup[] = (groupRows as any[]).map((r: any) => ({
        id: r.id,
        groupIndex: r.group_index,
        groupRole: r.group_role,
        groupLabel: r.group_label,
        unitCount: unitCountMap[r.id] ?? 0,
        baselineSessions: Number(r.baseline_sessions),
        baselineTransactions: Number(r.baseline_transactions),
        baselineRevenue: Number(r.baseline_revenue),
      }));

      const moe: AbTestMoe[] = (moeRows as any[]).map((r: any) => ({
        horizonDays: r.horizon_days,
        metric: r.metric,
        moePct: Number(r.moe_pct),
      }));

      const control = groups.find((g) => g.groupRole === 'control');
      const test1 = groups.find((g) => g.groupRole === 'test');
      let balanceScore = 99;
      let revenueDiffPct = 0;
      let purchasesDiffPct = 0;
      if (control && test1) {
        const totalRev = control.baselineRevenue + test1.baselineRevenue;
        if (totalRev > 0) {
          revenueDiffPct =
            (Math.abs(control.baselineRevenue - test1.baselineRevenue) / (totalRev / 2)) * 100;
          balanceScore = Math.max(0, 100 - revenueDiffPct);
        }
        const totalTxn = control.baselineTransactions + test1.baselineTransactions;
        if (totalTxn > 0) {
          purchasesDiffPct =
            (Math.abs(control.baselineTransactions - test1.baselineTransactions) / (totalTxn / 2)) *
            100;
        }
      }

      const [autoExcRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT unit_value
        FROM ab_test_units
        WHERE generation_id = ? AND is_auto_excluded = 1
        ORDER BY unit_value
      `,
        [generationId],
      );
      const autoExcludedUnits: string[] = (autoExcRows as any[]).map((r) =>
        String(r.unit_value ?? ''),
      );

      let clusterWarning: string | null = null;
      try {
        const testGroup = groups.find((g) => g.groupRole === 'test');
        if (testGroup) {
          const [unitNameRows] = await connection.execute<RowDataPacket[]>(
            `
            SELECT unit_value
            FROM ab_test_units
            WHERE generation_id = ? AND group_id = ? AND is_auto_excluded = 0
          `,
            [generationId, testGroup.id],
          );

          const stateSet = new Set(
            (unitNameRows as any[]).map((r) =>
              String(r.unit_value ?? '')
                .trim()
                .toUpperCase(),
            ),
          );

          const GEO_REGIONS: Record<string, string[]> = {
            'Pacific Northwest': ['WA', 'OR', 'ID', 'MT'],
            'Pacific Coast': ['WA', 'OR', 'CA'],
            West: ['WA', 'OR', 'CA', 'AK', 'HI', 'MT', 'ID', 'WY', 'NV', 'UT', 'CO', 'AZ', 'NM'],
            Northeast: ['ME', 'NH', 'VT', 'MA', 'RI', 'CT', 'NY', 'NJ', 'PA'],
            Midwest: ['OH', 'MI', 'IN', 'IL', 'WI', 'MN', 'IA', 'MO', 'ND', 'SD', 'NE', 'KS'],
            South: [
              'DE',
              'MD',
              'VA',
              'WV',
              'NC',
              'SC',
              'GA',
              'FL',
              'KY',
              'TN',
              'AL',
              'MS',
              'AR',
              'LA',
              'OK',
              'TX',
            ],
            Southeast: ['NC', 'SC', 'GA', 'FL', 'AL', 'MS', 'TN', 'KY'],
            Southwest: ['AZ', 'NM', 'TX', 'OK'],
            'Great Plains': ['ND', 'SD', 'NE', 'KS', 'MN', 'IA', 'MO'],
          };

          for (const [regionName, regionStates] of Object.entries(GEO_REGIONS)) {
            const overlap = regionStates.filter((s) => stateSet.has(s)).length;
            if (stateSet.size > 0 && overlap / stateSet.size > 0.6 && overlap >= 3) {
              clusterWarning = `Test regions are concentrated in the ${regionName}. Consider trying an alternate split.`;
              break;
            }
          }
        }
      } catch {
        // clustering detection is non-fatal — leave clusterWarning as null
      }

      // Fetch per-unit data for the exclusion UI (top 200 by revenue for product splits)
      const groupRoleMap: Record<number, string> = {};
      groups.forEach((g) => {
        groupRoleMap[g.id] = g.groupRole;
      });

      const [unitRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT u.unit_value, u.group_id, u.baseline_revenue, u.baseline_transactions
        FROM ab_test_units u
        WHERE u.generation_id = ? AND u.is_auto_excluded = 0
        ORDER BY u.baseline_revenue DESC
        LIMIT 200
      `,
        [generationId],
      );

      const units = (unitRows as any[]).map((r: any) => ({
        unitValue: String(r.unit_value ?? ''),
        groupRole: (groupRoleMap[r.group_id] ?? 'holdout') as 'control' | 'test' | 'holdout',
        baselineRevenue: Number(r.baseline_revenue),
        baselineTransactions: Number(r.baseline_transactions),
      }));

      return {
        testId,
        generationId,
        powerEstDays: tRow.power_est_days ?? null,
        analysisStartDate: tRow.analysis_start_date ?? '',
        analysisEndDate: tRow.analysis_end_date ?? '',
        groups,
        moe,
        balanceScore,
        revenueDiffPct,
        purchasesDiffPct,
        totalRevenue: groups.reduce((s, g) => s + g.baselineRevenue, 0),
        totalUnits: groups.reduce((s, g) => s + g.unitCount, 0),
        clusterWarning,
        autoExcludedUnits,
        units,
      };
    } finally {
      connection.release();
    }
  }

  async getTestReport(testId: number): Promise<AbTestReport | null> {
    const connection = await argosPool.getConnection();
    try {
      const [testRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT t.launched_snapshot_id,
               g.id AS generation_id, g.power_est_days
        FROM ab_tests t
        JOIN ab_test_generations g ON g.id = t.launched_snapshot_id
        WHERE t.id = ?
        LIMIT 1
      `,
        [testId],
      );

      if ((testRows as any[]).length === 0) return null;
      const tRow = (testRows as any[])[0];
      const generationId: number = tRow.generation_id;

      // Monitoring snapshots reference group IDs from the generation that was active
      // when monitoring data was written — which may differ from launched_snapshot_id
      // if the split was re-run after monitoring started.
      const [monGenRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT g.generation_id
        FROM ab_test_groups g
        INNER JOIN ab_monitoring_snapshots ms ON ms.group_id = g.id
        WHERE ms.ab_test_id = ?
        LIMIT 1
      `,
        [testId],
      );
      const monGenId: number =
        (monGenRows as any[]).length > 0 ? (monGenRows as any[])[0].generation_id : generationId;

      const [groupRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT id, group_index, group_role, group_label,
               baseline_sessions, baseline_transactions, baseline_revenue
        FROM ab_test_groups
        WHERE generation_id = ?
        ORDER BY group_index
      `,
        [monGenId],
      );

      const [snapRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT DATE_FORMAT(snapshot_date, '%Y-%m-%d') AS snapshot_date,
               group_id, sessions, transactions, revenue,
               units_reporting, units_total
        FROM ab_monitoring_snapshots
        WHERE ab_test_id = ?
        ORDER BY snapshot_date, group_id
      `,
        [testId],
      );

      // Guarded like the segment_axes reads: absent column selects NULL, which the client reads as
      // "no range available" and renders the incremental total alone -- the same thing every row
      // written before the column says. Unguarded, this select is what stops a report opening.
      const growthSelect = (await this.hasControlGrowthColumn(connection))
        ? 'control_growth_pct'
        : 'NULL';

      const [resultRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT group_id, metric, control_total, test_total,
               lift_pct, ${growthSelect} AS control_growth_pct, ci_lower_pct, ci_upper_pct,
               status_label, is_significant, days_in_test
        FROM ab_test_results
        WHERE ab_test_id = ?
      `,
        [testId],
      );

      const groups = (groupRows as any[]).map((r: any) => ({
        id: r.id,
        groupIndex: r.group_index,
        groupRole: r.group_role,
        groupLabel: r.group_label,
        baselineSessions: Number(r.baseline_sessions),
        baselineTransactions: Number(r.baseline_transactions),
        baselineRevenue: Number(r.baseline_revenue),
      }));

      const snapshots: AbTestSnapshot[] = (snapRows as any[]).map((r: any) => ({
        date: r.snapshot_date,
        groupId: r.group_id,
        sessions: Number(r.sessions),
        transactions: Number(r.transactions),
        revenue: Number(r.revenue),
        unitsReporting: r.units_reporting,
        unitsTotal: r.units_total,
      }));

      const results: AbTestStatResult[] = (resultRows as any[]).map((r: any) => ({
        groupId: r.group_id,
        metric: r.metric,
        controlTotal: Number(r.control_total),
        testTotal: Number(r.test_total),
        liftPct: Number(r.lift_pct),
        controlGrowthPct: r.control_growth_pct != null ? Number(r.control_growth_pct) : null,
        ciLowerPct: Number(r.ci_lower_pct),
        ciUpperPct: Number(r.ci_upper_pct),
        statusLabel: r.status_label,
        isSignificant: Boolean(r.is_significant),
        daysInTest: r.days_in_test,
      }));

      return {
        testId,
        generationId,
        powerEstDays: tRow.power_est_days ?? null,
        groups,
        snapshots,
        results,
      };
    } finally {
      connection.release();
    }
  }

  async deleteTest(testId: number): Promise<void> {
    const connection = await argosPool.getConnection();
    try {
      await connection.execute('DELETE FROM ab_test_results WHERE ab_test_id = ?', [testId]);
      await connection.execute('DELETE FROM ab_monitoring_snapshots WHERE ab_test_id = ?', [
        testId,
      ]);
      const [gens] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM ab_test_generations WHERE ab_test_id = ?',
        [testId],
      );
      for (const g of gens as any[]) {
        await connection.execute('DELETE FROM ab_moe_table WHERE generation_id = ?', [g.id]);
        await connection.execute('DELETE FROM ab_test_units WHERE generation_id = ?', [g.id]);
        await connection.execute('DELETE FROM ab_test_groups WHERE generation_id = ?', [g.id]);
      }
      await connection.execute('DELETE FROM ab_test_generations WHERE ab_test_id = ?', [testId]);
      await connection.execute('DELETE FROM ab_tests WHERE id = ?', [testId]);
    } finally {
      connection.release();
    }
  }

  // Update a test's editable fields in place. Only the provided fields are written, so renaming a
  // test updates the existing row instead of creating a duplicate (the bug where editing a
  // time-series test's name re-launched it as a second row).
  /**
   * Edit a test's name or its dates.
   *
   * `endDate` accepts an empty string as well as a date, because clearing it is a real edit: a
   * test stopped by mistake, or one whose end was recorded on the wrong day, has to be able to go
   * back to having no end date rather than being stuck with a wrong one.
   */
  async updateTest(
    testId: number,
    fields: { startDate?: string; endDate?: string | null; name?: string },
  ): Promise<void> {
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    if (fields.name !== undefined) {
      sets.push('name = ?');
      values.push(fields.name);
    }
    if (fields.startDate !== undefined) {
      sets.push('start_date = ?');
      values.push(fields.startDate);
    }
    if (fields.endDate !== undefined) {
      sets.push('end_date = ?');
      values.push(fields.endDate === '' || fields.endDate === null ? null : fields.endDate);
    }
    if (sets.length === 0) return;
    values.push(testId);

    const connection = await argosPool.getConnection();
    try {
      await connection.execute(`UPDATE ab_tests SET ${sets.join(', ')} WHERE id = ?`, values);
    } finally {
      connection.release();
    }
  }

  /**
   * Mark a live test as ended, recording the day it was stopped.
   *
   * Guarded to only transition a launched test, so a draft cannot be "ended".
   *
   * Without that date there is nothing on the row that says when the test finished: `start_date`
   * is the launch, and the only other date in reach is `ab_test_generations.analysis_end_date`,
   * which is the end of the twelve-month baseline the split was built from — months *before* the
   * test began. The list rendered that as the end date, so a test launched on 18 May and stopped
   * in September displayed as "May 18 → May 17".
   *
   * The guard also admits a test already marked ended that has no date, which is every test
   * stopped before this column was written. Without that, pressing End Test on one of them matches
   * zero rows and the date stays null for good, with nothing on screen explaining why the button
   * did nothing.
   *
   * For those, CURDATE() is the day someone pressed the button rather than the day measurement
   * actually stopped. It is a starting value, not a claim — Edit on the report corrects it, and the
   * report falls back to the measured snapshot range either way.
   *
   * COALESCE so a second call cannot re-date a test that already has one.
   */
  async endTest(testId: number): Promise<void> {
    const connection = await argosPool.getConnection();
    try {
      await connection.execute(
        `UPDATE ab_tests
            SET status = 'ended',
                end_date = COALESCE(end_date, CURDATE())
          WHERE id = ?
            AND (status = 'launched' OR (status = 'ended' AND end_date IS NULL))`,
        [testId],
      );
    } finally {
      connection.release();
    }
  }

  async getWebsites(): Promise<{ clientName: string; websiteId: number; websiteName: string }[]> {
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(`
        SELECT c.name AS client_name, w.id AS website_id, w.name AS website_name
        FROM websites w
        JOIN clients c ON c.id = w.client_id
        WHERE w.ga4 IS NOT NULL
        ORDER BY c.name, w.name
      `);
      return (rows as any[]).map((r) => ({
        clientName: r.client_name,
        websiteId: r.website_id,
        websiteName: r.website_name,
      }));
    } finally {
      connection.release();
    }
  }

  // Validate a Google Ads PRODUCT split (#779 Tier-3, Phase 3b): resolves the site's Google Ads
  // account, pulls product conversion data over a 13-month window, and reports product count /
  // total conversion value / dominant product — the ValidationResult the config screen renders.
  private async validateGoogleAdsSplit(
    websiteName: string,
    testType: 'geo' | 'product',
    country?: string,
    channelFilter?: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<ValidationResult> {
    const empty = (reason: string): ValidationResult => ({
      supported: false,
      reason,
      monthsAvailable: null,
      unitCount: null,
      totalRevenue: null,
      totalTransactions: null,
      totalSessions: null,
      dominantUnit: null,
    });

    let siteId: string;
    const connection = await argosPool.getConnection();
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM websites WHERE name = ? LIMIT 1',
        [websiteName],
      );
      if (!(rows as any[]).length) return empty('Website not found.');
      siteId = String((rows as any[])[0].id);
    } finally {
      connection.release();
    }

    const today = new Date();
    const end = today.toISOString().split('T')[0]!;
    const startDate = new Date(today);
    startDate.setMonth(startDate.getMonth() - 13);
    const start = startDate.toISOString().split('T')[0]!;

    // Product splits only have a product grain — search text cannot produce product units.
    if (
      testType === 'product' &&
      normalizeAdsDeliverySplit(channelFilter) === 'non_product_search'
    ) {
      return empty(
        'Search text ads have no product-level units. Product splits always use Ads using product data — switch the Ads split, or use a geo / time-series test for search text.',
      );
    }

    let rows: { date: string; itemName: string; itemRevenue: number; itemsPurchased: number }[];
    try {
      if (testType === 'geo') {
        let countryCodes = ['US'];
        if (country === 'US_CA') countryCodes = ['US', 'CA'];
        else if (country === 'CA' || country === 'Canada') countryCodes = ['CA'];
        rows = await googleAdsTimeSeriesService.fetchGeoSplitData(
          siteId,
          start,
          end,
          countryCodes,
          channelFilter,
          segmentAxes,
        );
      } else {
        rows = await googleAdsTimeSeriesService.fetchProductSplitData(
          siteId,
          start,
          end,
          channelFilter,
          segmentAxes,
        );
      }
    } catch (e: unknown) {
      return empty(e instanceof Error ? e.message : String(e));
    }
    const unitNoun = testType === 'geo' ? 'regions' : 'products';
    if (rows.length === 0) {
      return empty(
        `No Google Ads ${testType === 'geo' ? 'geographic' : 'product'} conversion data for this website in the last 13 months.`,
      );
    }

    const byUnit = new Map<string, number>();
    const months = new Set<string>();
    let totalRevenue = 0;
    let totalTransactions = 0;
    for (const r of rows) {
      byUnit.set(r.itemName, (byUnit.get(r.itemName) || 0) + r.itemRevenue);
      months.add(r.date.slice(0, 7));
      totalRevenue += r.itemRevenue;
      totalTransactions += r.itemsPurchased;
    }
    const units = [...byUnit.entries()].filter(([, v]) => v > 0);
    const unitCount = units.length;

    let dominantUnit: { name: string; pct: number } | null = null;
    if (unitCount > 0 && totalRevenue > 0) {
      const top = units.reduce((a, b) => (a[1] > b[1] ? a : b));
      const pct = top[1] / totalRevenue;
      if (pct >= 0.15) dominantUnit = { name: top[0], pct };
    }

    // Site-wide gap detection (informational). Google Ads split data has no traffic/cost column,
    // so only the length heuristic applies (a run of ≥14 days with $0 total conversion value).
    const byDate = new Map<string, number>();
    for (const r of rows) byDate.set(r.date, (byDate.get(r.date) || 0) + r.itemRevenue);
    const filled: { date: string; value: number; traffic: number }[] = [];
    const gCur = new Date(start);
    const gEnd = new Date(end);
    while (gCur <= gEnd) {
      const d = gCur.toISOString().split('T')[0]!;
      filled.push({ date: d, value: byDate.get(d) ?? 0, traffic: 0 });
      gCur.setUTCDate(gCur.getUTCDate() + 1);
    }
    const { gapPeriods } = detectGapsAndSegments(filled);

    return {
      supported: unitCount > 0,
      reason:
        unitCount > 0 ? undefined : `No Google Ads ${unitNoun} with conversions in the window.`,
      monthsAvailable: months.size,
      unitCount,
      totalRevenue,
      totalTransactions,
      totalSessions: null,
      dominantUnit,
      gapPeriods,
    };
  }

  async validateSplitConfig(
    websiteName: string,
    testType: 'geo' | 'product',
    dataSource: string,
    country?: string,
    channelFilter?: string,
    _splitMetric?: string,
    _granularity?: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<ValidationResult> {
    // Google Ads split (#779 Tier-3) validates against ad-platform product (3b) / geo (3c) data.
    if (dataSource === 'google_ads') {
      return this.validateGoogleAdsSplit(
        websiteName,
        testType,
        country,
        channelFilter,
        segmentAxes,
      );
    }
    if (dataSource !== 'ga4') {
      return {
        supported: false,
        reason: `${dataSource.replace('_', ' ').toUpperCase()} integration is not yet available. Analysis currently requires GA4.`,
        monthsAvailable: null,
        unitCount: null,
        totalRevenue: null,
        totalTransactions: null,
        totalSessions: null,
        dominantUnit: null,
      };
    }
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      return {
        supported: false,
        reason: 'GA4 API credentials are not configured on the server.',
        monthsAvailable: null,
        unitCount: null,
        totalRevenue: null,
        totalTransactions: null,
        totalSessions: null,
        dominantUnit: null,
      };
    }

    let connection: Awaited<ReturnType<typeof argosPool.getConnection>> | undefined;
    let propertyId: string;
    try {
      connection = await argosPool.getConnection();
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT ga4 FROM websites WHERE name = ? LIMIT 1',
        [websiteName],
      );
      if (!(rows as any[]).length || !(rows as any[])[0].ga4) {
        return {
          supported: false,
          reason: 'No GA4 property configured for this website.',
          monthsAvailable: null,
          unitCount: null,
          totalRevenue: null,
          totalTransactions: null,
          totalSessions: null,
          dominantUnit: null,
        };
      }
      propertyId = String((rows as any[])[0].ga4);
    } catch (err: unknown) {
      return {
        supported: false,
        reason: `Database error looking up GA4 property: ${err instanceof Error ? err.message : String(err)}`,
        monthsAvailable: null,
        unitCount: null,
        totalRevenue: null,
        totalTransactions: null,
        totalSessions: null,
        dominantUnit: null,
      };
    } finally {
      connection?.release();
    }

    try {
      const today = new Date();
      const endDate = today.toISOString().split('T')[0];
      const startDate = new Date(today);
      startDate.setMonth(startDate.getMonth() - 13);
      const startDateStr = startDate.toISOString().split('T')[0];

      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      // Same key as the split itself uses, or the unit count shown here is not the one measured.
      const dimension = testType === 'geo' ? 'region' : 'itemId';
      const revenueMetric = testType === 'geo' ? 'totalRevenue' : 'itemRevenue';

      // For geo tests, filter GA4 by the selected country so we only count
      // regions (states/provinces) in scope — not worldwide regions.
      const COUNTRY_NAMES: Record<string, string[]> = {
        US: ['United States'],
        CA: ['Canada'],
        US_CA: ['United States', 'Canada'],
      };
      const countryValues = testType === 'geo' && country ? (COUNTRY_NAMES[country] ?? null) : null;
      const ga4Filter = buildGa4Filter(countryValues, channelFilter, segmentAxes);

      const geoTrendsQuery =
        testType === 'geo'
          ? analyticsDataClient.runReport({
              property: `properties/${propertyId}`,
              dateRanges: [{ startDate: startDateStr, endDate }],
              dimensions: [{ name: 'region' }, { name: 'yearMonth' }],
              metrics: [{ name: 'totalRevenue' }],
              limit: 50000,
              ...ga4Filter,
            })
          : Promise.resolve([{ rows: [] as any[] }] as const);

      const [[unitsResp], [monthsResp], [regionMonthResp], [dailyResp]] = await Promise.all([
        analyticsDataClient.runReport({
          property: `properties/${propertyId}`,
          dateRanges: [{ startDate: startDateStr, endDate }],
          dimensions: [{ name: dimension }],
          metrics: [{ name: revenueMetric }],
          limit: 100000,
          ...ga4Filter,
        }),
        analyticsDataClient.runReport({
          property: `properties/${propertyId}`,
          dateRanges: [{ startDate: startDateStr, endDate }],
          dimensions: [{ name: 'yearMonth' }],
          metrics: [{ name: 'sessions' }, { name: 'ecommercePurchases' }],
          limit: 100,
          ...ga4Filter,
        }),
        geoTrendsQuery,
        // Daily site-total series for gap detection (revenue + sessions as the traffic signal).
        analyticsDataClient.runReport({
          property: `properties/${propertyId}`,
          dateRanges: [{ startDate: startDateStr, endDate }],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: revenueMetric }, { name: 'sessions' }],
          limit: 1000,
          ...ga4Filter,
        }),
      ]);

      const allUnitRows = (unitsResp.rows || []).filter(
        (r) => r.dimensionValues?.[0]?.value !== '(not set)',
      );
      const unitRows = allUnitRows.filter((r) => parseFloat(r.metricValues?.[0]?.value || '0') > 0);
      const unitCount = unitRows.length;
      const zeroBaselineCount = allUnitRows.length - unitRows.length;
      const totalRevenue = unitRows.reduce(
        (sum, r) => sum + parseFloat(r.metricValues?.[0]?.value || '0'),
        0,
      );

      let dominantUnit: { name: string; pct: number } | null = null;
      if (unitRows.length > 0 && totalRevenue > 0) {
        const top = unitRows.reduce((a, b) =>
          parseFloat(a.metricValues?.[0]?.value || '0') >
          parseFloat(b.metricValues?.[0]?.value || '0')
            ? a
            : b,
        );
        const pct = parseFloat(top.metricValues?.[0]?.value || '0') / totalRevenue;
        if (pct >= 0.15) {
          dominantUnit = { name: top.dimensionValues?.[0]?.value || 'Unknown', pct };
        }
      }

      let totalSessions = 0;
      let totalTransactions = 0;
      const monthRows = monthsResp.rows || [];
      const monthsAvailable = monthRows.filter((r) => {
        const ses = parseInt(r.metricValues?.[0]?.value || '0');
        totalSessions += ses;
        totalTransactions += parseInt(r.metricValues?.[1]?.value || '0');
        return ses > 0;
      }).length;

      const lastDataMonth =
        monthRows
          .map((r) => r.dimensionValues?.[0]?.value || '')
          .filter(Boolean)
          .sort()
          .pop() ?? null;

      let parallelTrendsScore: number | null = null;
      if (testType === 'geo' && (regionMonthResp?.rows?.length ?? 0) > 0) {
        const regionMonthMap = new Map<string, Map<string, number>>();
        for (const row of regionMonthResp.rows ?? []) {
          const region = row.dimensionValues?.[0]?.value;
          const month = row.dimensionValues?.[1]?.value;
          const rev = parseFloat(row.metricValues?.[0]?.value || '0');
          if (!region || region === '(not set)' || !month) continue;
          if (!regionMonthMap.has(region)) regionMonthMap.set(region, new Map());
          regionMonthMap.get(region)!.set(month, rev);
        }
        const allMonths = [
          ...new Set(
            (regionMonthResp.rows ?? [])
              .map((r) => r.dimensionValues?.[1]?.value || '')
              .filter(Boolean),
          ),
        ].sort();
        if (allMonths.length >= 3) {
          const topRegions = [...regionMonthMap.entries()]
            .map(([, monthMap]) => ({
              total: [...monthMap.values()].reduce((s, v) => s + v, 0),
              series: allMonths.map((m) => monthMap.get(m) ?? 0),
            }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 5);
          if (topRegions.length >= 2) {
            const pearson = (a: number[], b: number[]) => {
              const n = a.length;
              const mA = a.reduce((s, x) => s + x, 0) / n;
              const mB = b.reduce((s, x) => s + x, 0) / n;
              const num = a.reduce((s, x, i) => s + (x - mA) * (b[i]! - mB), 0);
              const dA = Math.sqrt(a.reduce((s, x) => s + (x - mA) ** 2, 0));
              const dB = Math.sqrt(b.reduce((s, x) => s + (x - mB) ** 2, 0));
              return dA === 0 || dB === 0 ? 1 : Math.max(-1, Math.min(1, num / (dA * dB)));
            };
            let sum = 0;
            let count = 0;
            for (let i = 0; i < topRegions.length; i++)
              for (let j = i + 1; j < topRegions.length; j++) {
                sum += pearson(topRegions[i]!.series, topRegions[j]!.series);
                count++;
              }
            parallelTrendsScore = count > 0 ? sum / count : null;
          }
        }
      }

      // Site-wide data-gap detection (informational for splits). Fill the 13-month window to every
      // calendar day and scan for tracking outages with the shared detector.
      const dailyMap = new Map<string, { revenue: number; sessions: number }>(
        (dailyResp?.rows ?? []).map((r) => {
          const raw = r.dimensionValues?.[0]?.value ?? '';
          const d =
            raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
          return [
            d,
            {
              revenue: parseFloat(r.metricValues?.[0]?.value ?? '0'),
              sessions: parseFloat(r.metricValues?.[1]?.value ?? '0'),
            },
          ];
        }),
      );
      const dailyFilled: { date: string; value: number; traffic: number }[] = [];
      const gCur = new Date(startDateStr as string);
      const gEnd = new Date(endDate as string);
      while (gCur <= gEnd) {
        const d = gCur.toISOString().split('T')[0]!;
        const cell = dailyMap.get(d);
        dailyFilled.push({ date: d, value: cell?.revenue ?? 0, traffic: cell?.sessions ?? 0 });
        gCur.setUTCDate(gCur.getUTCDate() + 1);
      }
      const { gapPeriods } = detectGapsAndSegments(dailyFilled);

      return {
        supported: true,
        monthsAvailable,
        unitCount,
        totalRevenue,
        totalTransactions,
        totalSessions,
        dominantUnit,
        lastDataMonth,
        zeroBaselineCount,
        parallelTrendsScore,
        gapPeriods,
      };
    } catch (err: unknown) {
      return {
        supported: false,
        reason: `GA4 data fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        monthsAvailable: null,
        unitCount: null,
        totalRevenue: null,
        totalTransactions: null,
        totalSessions: null,
        dominantUnit: null,
      };
    }
  }

  async validateTimeSeriesData(
    websiteName: string,
    treatmentDate: string,
    lookbackMonths: number,
    channelFilter?: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<TimeSeriesValidationResult> {
    // Always return a complete result so callers never read undefined fields on failure.
    const unsupported = (reason: string): TimeSeriesValidationResult => ({
      supported: false,
      reason,
      beforePeriodStart: '',
      beforePeriodEnd: '',
      daysAvailable: 0,
      maxLookbackMonths: 0,
      lastDataDate: null,
      staleData: false,
      staleDays: 0,
      meanDailyRevenue: 0,
      totalRevenue: 0,
      spikeDays: [],
      gapPeriods: [],
    });
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      return unsupported('GA4 API credentials are not configured on the server.');
    }
    let connection: Awaited<ReturnType<typeof argosPool.getConnection>> | undefined;
    let propertyId: string;
    try {
      connection = await argosPool.getConnection();
      const [rows] = await connection.execute<RowDataPacket[]>(
        'SELECT ga4 FROM websites WHERE name = ? LIMIT 1',
        [websiteName],
      );
      if (!(rows as any[]).length || !(rows as any[])[0].ga4) {
        return unsupported('No GA4 property configured for this website.');
      }
      propertyId = String((rows as any[])[0].ga4);
    } finally {
      connection?.release();
    }

    try {
      const treatDt = new Date(treatmentDate);
      const beforeEnd = new Date(treatDt);
      beforeEnd.setUTCDate(beforeEnd.getUTCDate() - 1);
      const beforeStart = new Date(beforeEnd);
      beforeStart.setMonth(beforeStart.getMonth() - lookbackMonths);
      // Inclusive of both ends, so the first day belongs to the month before the window. Without
      // this the health panel checked one day more than the analysis used, and the same screen
      // reported 731 days of baseline beside a 730-day before-period.
      beforeStart.setUTCDate(beforeStart.getUTCDate() + 1);

      const fmt = (d: Date) => d.toISOString().split('T')[0]!;
      const beforeStartStr = fmt(beforeStart);
      const beforeEndStr = fmt(beforeEnd);

      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      const ga4Filter = buildGa4Filter(null, channelFilter, segmentAxes);
      const sparseSegment = isSparseSegmentFilter(channelFilter, segmentAxes);

      // C2: probe the earliest available data point (independent of the chosen lookback) so the UI
      // can cap the lookback stepper to what actually exists. One cheap report over a wide window,
      // earliest row first. Best-effort — falls back to the requested lookback on any failure.
      let maxLookbackMonths = lookbackMonths;
      try {
        const probeStart = new Date(beforeEnd);
        probeStart.setMonth(probeStart.getMonth() - 36);
        const [probeResp] = await analyticsDataClient.runReport({
          property: `properties/${propertyId}`,
          dateRanges: [{ startDate: fmt(probeStart), endDate: beforeEndStr }],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'sessions' }],
          orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
          limit: 1,
          ...ga4Filter,
        });
        const raw = probeResp.rows?.[0]?.dimensionValues?.[0]?.value ?? '';
        const earliest =
          raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
        if (earliest) {
          const days = Math.floor((beforeEnd.getTime() - new Date(earliest).getTime()) / 86400000);
          maxLookbackMonths = Math.max(1, Math.floor(days / 30.44));
        }
      } catch {
        maxLookbackMonths = lookbackMonths;
      }

      const [response] = await analyticsDataClient.runReport({
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: beforeStartStr, endDate: beforeEndStr }],
        dimensions: [{ name: 'date' }],
        // sessions is the "traffic present" signal used to tell a tracking outage (traffic but no
        // revenue) from a genuinely dead period when classifying gaps.
        // transactions is read only for the setup-time feasibility estimate; gap and spike
        // detection still run on revenue and sessions exactly as before.
        metrics: [{ name: 'totalRevenue' }, { name: 'sessions' }, { name: 'transactions' }],
        limit: 1000,
        ...ga4Filter,
      });

      const ga4Rows = new Map<string, { revenue: number; sessions: number; transactions: number }>(
        (response.rows ?? []).map((r) => {
          const raw = r.dimensionValues?.[0]?.value ?? '';
          const date =
            raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
          return [
            date,
            {
              revenue: parseFloat(r.metricValues?.[0]?.value ?? '0'),
              sessions: parseFloat(r.metricValues?.[1]?.value ?? '0'),
              transactions: parseFloat(r.metricValues?.[2]?.value ?? '0'),
            },
          ];
        }),
      );

      if (ga4Rows.size === 0) {
        return unsupported('No data found for the before-period.');
      }

      // BUG-3 fix: GA4 silently omits rows for zero-revenue dates when sessions still occurred.
      // Fill the full date range with 0 for missing dates so gap detection sees them.
      const rows2: { date: string; revenue: number; sessions: number; transactions: number }[] = [];
      const cursor = new Date(beforeStartStr);
      const beforeEndDtFill = new Date(beforeEndStr);
      while (cursor <= beforeEndDtFill) {
        const d = cursor.toISOString().split('T')[0]!;
        const cell = ga4Rows.get(d);
        rows2.push({
          date: d,
          revenue: cell?.revenue ?? 0,
          sessions: cell?.sessions ?? 0,
          transactions: cell?.transactions ?? 0,
        });
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }

      // Last actual GA4 date = last date with revenue > 0 (filled zeros are not real data points)
      const lastActualRow = [...ga4Rows.keys()].sort().pop() ?? beforeEndStr;
      const lastDataDate = lastActualRow;
      // Stale = last actual GA4 data is more than 7 days before the before-period end.
      const lastDt = new Date(lastDataDate);
      const beforeEndDt = new Date(beforeEndStr);
      const staleDays = Math.max(
        0,
        Math.floor((beforeEndDt.getTime() - lastDt.getTime()) / 86400000),
      );
      const staleData = staleDays > 7;

      const revenues = rows2.map((r) => r.revenue);
      const totalRevenue = revenues.reduce((s, v) => s + v, 0);
      const mean = totalRevenue / revenues.length;
      const variance = revenues.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / revenues.length;
      const std = Math.sqrt(variance);

      const SPIKE_Z = 2.5;
      const spikeDays = rows2
        .filter((r) => std > 0 && (r.revenue - mean) / std > SPIKE_Z)
        .map((r) => ({
          date: r.date,
          revenue: r.revenue,
          zScore: Math.round(((r.revenue - mean) / std) * 10) / 10,
        }))
        .sort((a, b) => b.zScore - a.zScore)
        .slice(0, 5);

      const { gapPeriods, segments } = detectGapsAndSegments(
        rows2.map((r) => ({ date: r.date, value: r.revenue, traffic: r.sessions })),
        { sparseSegment },
      );

      return {
        supported: true,
        beforePeriodStart: beforeStartStr,
        beforePeriodEnd: beforeEndStr,
        daysAvailable: rows2.length,
        maxLookbackMonths,
        lastDataDate,
        staleData,
        staleDays,
        meanDailyRevenue: Math.round(mean),
        totalRevenue: Math.round(totalRevenue),
        spikeDays,
        gapPeriods,
        segments,
        gapDetectionRelaxed: sparseSegment,
        // Built from the days GA4 actually reported, not the zero-filled range: a filled zero is
        // an absent reading and would overstate how noisy the metric is.
        metricNoise: (() => {
          const reported = [...ga4Rows.values()];
          const out: Record<string, TimeSeriesMetricNoise> = {};
          const add = (k: string, pick: (r: (typeof reported)[number]) => number) => {
            const n = this.seriesNoise(reported.map(pick));
            if (n) out[k] = n;
          };
          add('revenue', (r) => r.revenue);
          add('sessions', (r) => r.sessions);
          add('transactions', (r) => r.transactions);
          return out;
        })(),
      };
    } catch (err: unknown) {
      return unsupported(
        `GA4 data fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async runMonitoringForTest(
    testId: number,
    launchStartDate?: string,
  ): Promise<{ success: true; output: string }> {
    const connection = await argosPool.getConnection();
    try {
      const axesSelect = (await this.hasSegmentAxesColumn(connection)) ? 't.segment_axes' : 'NULL';
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT w.id AS website_id, w.name AS client_name,
                t.name AS test_name, t.test_type,
                t.target_lift_pct, t.data_source, t.channel_filter_value,
                ${axesSelect} AS segment_axes,
                DATE_FORMAT(t.start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(t.end_date,   '%Y-%m-%d') AS end_date
         FROM ab_tests t
         JOIN websites w ON w.id = t.website_id
         WHERE t.id = ?
         LIMIT 1`,
        [testId],
      );
      if (!(rows as any[]).length) throw new Error(`Test ${testId} not found`);
      const {
        website_id: websiteId,
        client_name: clientName,
        test_name: testName,
        test_type: testType,
        target_lift_pct,
        data_source: dataSource,
        channel_filter_value: channelFilter,
        segment_axes: segmentAxesRaw,
        start_date,
      } = (rows as any[])[0];
      const segmentAxes = this.parseSegmentAxes(segmentAxesRaw);

      const isoSlice = (d: Date) => d.toISOString().slice(0, 10);
      const today = new Date();

      // Stamp start_date / launched_at if missing (test created via HTTP split flow).
      let testStart: string;
      if (start_date) {
        testStart = start_date;
        if (launchStartDate) {
          await connection.execute(
            `UPDATE ab_tests SET launched_at = NOW() WHERE id = ? AND launched_at IS NULL`,
            [testId],
          );
        }
      } else {
        testStart = launchStartDate ?? isoSlice(today);
        await connection.execute(
          `UPDATE ab_tests SET start_date = ?, launched_at = NOW() WHERE id = ?`,
          [testStart, testId],
        );
      }

      // A test that is being monitored has been launched — flip status draft -> launched.
      // The ab_tests.status ENUM is ('draft','launched','ended'); this transition was previously
      // missing, so launched tests stayed at 'draft' and the UI kept View Report / Show outcomes
      // disabled. Idempotent: only affects rows still marked draft.
      await connection.execute(
        `UPDATE ab_tests SET status = 'launched' WHERE id = ? AND status = 'draft'`,
        [testId],
      );

      const monitoringEnd = new Date(today);
      monitoringEnd.setDate(monitoringEnd.getDate() - 2);
      const testEnd: string = isoSlice(monitoringEnd);

      // Guard: don't attempt monitoring if test period hasn't started yet (< 2 days old).
      if (testStart > testEnd) {
        return {
          success: true,
          output: 'Test too new — monitoring will run once 2+ days of data are available.',
        };
      }

      // Baseline window: the window the split was actually balanced on.
      //
      // This was hardcoded to "12 months ending the day before test start", which is not necessarily
      // the window the groups were built from. The split preview reports its own baseline totals over
      // ab_test_generations.analysis_start_date .. analysis_end_date, so monitoring measuring a
      // different span means the pre-period the groups were balanced on and the pre-period the
      // difference-in-differences uses are two different things -- the balance the analyst approved
      // is not the balance being subtracted.
      //
      // The stored window is clamped so it can never reach into the test period: a split generated
      // and left for weeks before launch would otherwise carry a baseline overlapping live treatment
      // days, which contaminates the very thing the baseline exists to hold fixed.
      const dayBeforeStart = new Date(testStart);
      dayBeforeStart.setDate(dayBeforeStart.getDate() - 1);
      const fallbackEnd = isoSlice(dayBeforeStart);
      const fallbackStartDate = new Date(dayBeforeStart);
      fallbackStartDate.setFullYear(fallbackStartDate.getFullYear() - 1);

      const [genWindowRows] = await connection.execute<RowDataPacket[]>(
        `SELECT DATE_FORMAT(analysis_start_date, '%Y-%m-%d') AS analysis_start_date,
              DATE_FORMAT(analysis_end_date,   '%Y-%m-%d') AS analysis_end_date
         FROM ab_test_generations
        WHERE ab_test_id = ?
        ORDER BY id DESC
        LIMIT 1`,
        [testId],
      );
      const genWindow = (genWindowRows as any[])[0] ?? null;
      const storedStart: string | null = genWindow?.analysis_start_date ?? null;
      const storedEnd: string | null = genWindow?.analysis_end_date ?? null;

      let baselineStart = storedStart ?? isoSlice(fallbackStartDate);
      let baselineEnd = storedEnd
        ? storedEnd < fallbackEnd
          ? storedEnd
          : fallbackEnd
        : fallbackEnd;
      // A stored window that starts after it ends (or after the test) is unusable — fall back rather
      // than send the forecast an inverted range.
      if (baselineStart >= baselineEnd) {
        baselineStart = isoSlice(fallbackStartDate);
        baselineEnd = fallbackEnd;
      }

      return this.runMonitoringViaHttp(connection, {
        testId,
        websiteId: String(websiteId),
        clientName,
        testName,
        splitType: (testType === 'product' ? 'product' : 'geo') as 'product' | 'geo',
        targetLiftPct: target_lift_pct != null ? Number(target_lift_pct) : 10,
        dataSource,
        channelFilter: channelFilter ?? undefined,
        segmentAxes,
        baselineStart,
        baselineEnd,
        testStart,
        testEnd,
      });
    } finally {
      connection.release();
    }
  }

  private async runSplitViaHttp(
    clientName: string,
    splitType: 'geo' | 'product',
    testName: string,
    opts: {
      channelFilter?: string;
      /** Device / brand / campaign-type cuts, persisted so monitoring measures the same population. */
      segmentAxes?: AbSegmentAxes | null;
      country?: string;
      numGroups?: number;
      holdout?: number;
      targetLift?: number;
      splitMetric?: string;
      excludedUnits?: string[];
      userId?: number;
      dataSource?: string; // 'google_ads' → split on Google Ads product data (#779 Tier-3, 3b)
    },
  ): Promise<{ success: true; output: string }> {
    const connection = await argosPool.getConnection();
    try {
      // 1. Look up website by name to get websiteId
      const [websiteRows] = await connection.execute<RowDataPacket[]>(
        `SELECT w.id AS website_id FROM websites w WHERE w.name = ? LIMIT 1`,
        [clientName],
      );
      if (!(websiteRows as any[]).length) throw new Error(`Website not found: ${clientName}`);
      const websiteId = String((websiteRows as any[])[0].website_id);

      // 2. Compute analysis window — last 12 months ending today
      const isoSlice = (d: Date) => d.toISOString().slice(0, 10);
      const today = new Date();
      const analysisEnd = isoSlice(today);
      const analysisStartDate = new Date(today);
      analysisStartDate.setFullYear(analysisStartDate.getFullYear() - 1);
      const analysisStart = isoSlice(analysisStartDate);

      // 3. Find or create the test in DB — only reuse an in-progress draft.
      // Re-running split for the same name on a launched test must create a new row.
      const [existingRows] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM ab_tests WHERE website_id = ? AND name = ? AND test_type = ? AND status = 'draft' LIMIT 1`,
        [websiteId, testName, splitType],
      );
      // Persist the channel segment so monitoring re-runs scope to the same traffic the split was
      // built on (stored the same way time-series launches store it). sitewide -> no filter.
      const channelDim =
        opts.channelFilter && opts.channelFilter !== 'sitewide'
          ? 'sessionDefaultChannelGroup'
          : null;
      const channelVal =
        opts.channelFilter && opts.channelFilter !== 'sitewide' ? opts.channelFilter : null;

      let abTestId: number;
      if ((existingRows as any[]).length) {
        abTestId = (existingRows as any[])[0].id;
        // Keep the stored channel in sync when an in-progress draft is re-run with a new segment.
        await connection.execute(
          `UPDATE ab_tests SET channel_filter_dimension = ?, channel_filter_value = ? WHERE id = ?`,
          [channelDim, channelVal, abTestId],
        );
      } else {
        const hasAxesCol = await this.hasSegmentAxesColumn(connection);
        const axesJsonSplit = this.serialiseSegmentAxes(opts.segmentAxes);
        const [insertResult] = await connection.execute(
          `INSERT INTO ab_tests (website_id, name, test_type, data_source, num_groups, status, target_lift_pct, created_by, optimization_metric, channel_filter_dimension, channel_filter_value${
            hasAxesCol ? ', segment_axes' : ''
          })
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?${hasAxesCol ? ', ?' : ''})`,
          [
            websiteId,
            testName,
            splitType,
            opts.dataSource === 'google_ads' ? 'google_ads' : 'ga4',
            opts.numGroups ?? 2,
            opts.targetLift ?? 10,
            // Attribute to the authenticated creator. 27 stays only as a legacy fallback
            // because created_by is NOT NULL and a caller could lack a user context.
            opts.userId ?? 27,
            opts.splitMetric ?? 'revenue',
            channelDim,
            channelVal,
            ...(hasAxesCol ? [axesJsonSplit] : []),
          ],
        );
        abTestId = (insertResult as any).insertId;
      }

      // 4. Fetch split data — GA4 (scoped to the selected channel segment), or Google Ads product
      // data when dataSource === 'google_ads'.
      const productData = await this.fetchProductData(
        websiteId,
        analysisStart,
        analysisEnd,
        splitType,
        splitType === 'geo' ? (opts.country ?? 'United States') : undefined,
        opts.channelFilter,
        opts.dataSource,
        opts.segmentAxes,
      );

      // 5. POST to Python /split — stateless optimizer
      log.info(
        'Split',
        `POSTing ${productData.length} rows to Python /split for ${clientName} (${splitType})`,
      );
      const pythonResponse = await axios.post(
        `${this.pythonServerUrl}/split`,
        {
          splitType,
          productData,
          analysisStart,
          analysisEnd,
          seed: 42,
          numGroups: opts.numGroups ?? 2,
          holdoutPct: opts.holdout ?? 0,
          targetLiftPct: opts.targetLift ?? 10,
          splitMetric: opts.splitMetric ?? 'revenue',
          excludedUnits: opts.excludedUnits ?? [],
        },
        { timeout: 300000, headers: { 'Content-Type': 'application/json' } },
      );

      const result = pythonResponse.data;
      if (!result.success) throw new Error(result.error || 'Python split failed');

      // Fold user-excluded units into the Holdout group so they're accounted for in the summary /
      // breakdown / export (the optimizer drops them entirely otherwise). Totals come from the
      // productData we already fetched. Applies to both geo and product.
      this.foldExcludedIntoHoldout(result, productData, opts.excludedUnits ?? []);

      // 6. Write results to DB
      await this.saveSplitResults(connection, abTestId, analysisStart, analysisEnd, result);

      log.info(
        'Split',
        `✅ ${clientName} (${splitType}) — balance: ${result.balanceScore?.toFixed(2)}%  moe30: ${result.moe30Rev?.toFixed(2)}%`,
      );
      return {
        success: true,
        output: JSON.stringify({
          abTestId,
          balanceScore: result.balanceScore,
          moe30Rev: result.moe30Rev,
        }),
      };
    } finally {
      connection.release();
    }
  }

  // Aggregate the baseline totals of user-excluded units (from the fetched productData) and merge
  // them into the split's Holdout group so "excluded" units show up as held-out rather than
  // silently dropped. Mutates `result.groups` in place.
  private foldExcludedIntoHoldout(
    result: any,
    productData: ProductDataRow[],
    excludedUnits: string[],
  ): void {
    const excludedSet = new Set(excludedUnits);
    if (excludedSet.size === 0) return;

    const agg: Record<string, { rev: number; txn: number }> = {};
    for (const row of productData) {
      if (!excludedSet.has(row.itemName)) continue;
      const a = agg[row.itemName] ?? (agg[row.itemName] = { rev: 0, txn: 0 });
      a.rev += row.itemRevenue;
      a.txn += row.itemsPurchased;
    }
    const units = Object.keys(agg);
    if (units.length === 0) return;

    const exRev = units.reduce((s, u) => s + agg[u]!.rev, 0);
    const exTxn = units.reduce((s, u) => s + agg[u]!.txn, 0);
    const unitRecords = units.map((u) => ({
      unitValue: u,
      baselineRevenue: agg[u]!.rev,
      baselineTransactions: agg[u]!.txn,
    }));

    const groups = result.groups as any[];
    const holdout = groups.find((g) => g.groupRole === 'holdout');
    if (holdout) {
      holdout.baselineRevenue = (holdout.baselineRevenue ?? 0) + exRev;
      holdout.baselineTransactions = (holdout.baselineTransactions ?? 0) + exTxn;
      holdout.unitRecords = [...(holdout.unitRecords ?? []), ...unitRecords];
      holdout.units = [...(holdout.units ?? []), ...units];
      holdout.groupLabel = 'Holdout / Excluded';
    } else {
      groups.push({
        groupIndex: groups.length,
        groupRole: 'holdout',
        groupLabel: 'Excluded',
        baselineRevenue: exRev,
        baselineTransactions: exTxn,
        baselineSessions: 0,
        units,
        unitRecords,
      });
    }
  }

  private async saveSplitResults(
    connection: any,
    abTestId: number,
    analysisStart: string,
    analysisEnd: string,
    result: any,
  ): Promise<void> {
    const bootstrapStartDate = new Date(analysisStart);
    bootstrapStartDate.setFullYear(bootstrapStartDate.getFullYear() - 1);
    const bootstrapStart = bootstrapStartDate.toISOString().slice(0, 10);

    // Insert generation record
    const [genResult] = await connection.execute(
      `INSERT INTO ab_test_generations
         (ab_test_id, generated_at, analysis_start_date, analysis_end_date, bootstrap_start_date,
          outlier_exclusion_count, seed_used, composite_rmse, power_est_days)
       VALUES (?, NOW(), ?, ?, ?, 0, 42, ?, ?)`,
      [
        abTestId,
        analysisStart,
        analysisEnd,
        bootstrapStart,
        result.compositeRmse,
        result.powerEstDays,
      ],
    );
    const generationId = (genResult as any).insertId;

    // Set as active generation
    await connection.execute(`UPDATE ab_tests SET launched_snapshot_id = ? WHERE id = ?`, [
      generationId,
      abTestId,
    ]);

    // Insert groups and their units
    for (const group of result.groups as any[]) {
      const [grpResult] = await connection.execute(
        `INSERT INTO ab_test_groups
           (generation_id, ab_test_id, group_index, group_role, group_label,
            baseline_sessions, baseline_transactions, baseline_revenue)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          generationId,
          abTestId,
          group.groupIndex,
          group.groupRole,
          group.groupLabel,
          group.baselineTransactions,
          group.baselineRevenue,
        ],
      );
      const groupId = (grpResult as any).insertId;

      if (group.unitRecords && group.unitRecords.length > 0) {
        const unitValues = (group.unitRecords as any[]).map((u: any) => [
          groupId,
          generationId,
          u.unitValue,
          0,
          u.baselineRevenue ?? 0,
          u.baselineTransactions ?? 0,
        ]);
        await connection.query(
          `INSERT INTO ab_test_units (group_id, generation_id, unit_value, is_auto_excluded, baseline_revenue, baseline_transactions) VALUES ?`,
          [unitValues],
        );
      } else if (group.units && group.units.length > 0) {
        const unitValues = (group.units as string[]).map((u) => [groupId, generationId, u, 0]);
        await connection.query(
          `INSERT INTO ab_test_units (group_id, generation_id, unit_value, is_auto_excluded) VALUES ?`,
          [unitValues],
        );
      }
    }

    // Insert MOE values (30, 60, 90 day horizons)
    for (const [metric, moe30] of [
      ['revenue', result.moe30Rev],
      ['transactions', result.moe30Txn],
    ] as [string, number][]) {
      for (const [days, factor] of [
        [30, 1],
        [60, Math.sqrt(0.5)],
        [90, Math.sqrt(1 / 3)],
      ] as [number, number][]) {
        await connection.execute(
          `INSERT INTO ab_moe_table (generation_id, horizon_days, metric, moe_pct)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE moe_pct = VALUES(moe_pct)`,
          [generationId, days, metric, Math.round(moe30 * factor * 10000) / 10000],
        );
      }
    }
  }

  private async runMonitoringViaHttp(
    connection: import('mysql2/promise').PoolConnection,
    params: {
      testId: number;
      websiteId: string;
      clientName: string;
      testName: string;
      splitType: 'product' | 'geo';
      targetLiftPct: number;
      dataSource?: string;
      channelFilter?: string;
      segmentAxes?: AbSegmentAxes | null;
      baselineStart: string;
      baselineEnd: string;
      testStart: string;
      testEnd: string;
    },
  ): Promise<{ success: true; output: string }> {
    const {
      testId,
      websiteId,
      clientName,
      testName,
      splitType,
      targetLiftPct,
      dataSource,
      channelFilter,
      segmentAxes,
      baselineStart,
      baselineEnd,
      testStart,
      testEnd,
    } = params;

    // 1. Resolve the active generation for this test.
    const [genRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM ab_test_generations
       WHERE ab_test_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [testId],
    );
    if (!(genRows as any[]).length) {
      throw new Error(`No generation found for test ${testId} — run a split first.`);
    }
    const generationId: number = (genRows as any[])[0].id;

    // 2. Load control + test groups for that generation.
    const [groupRows] = await connection.execute<RowDataPacket[]>(
      `SELECT id, group_role
       FROM ab_test_groups
       WHERE generation_id = ? AND group_role IN ('control', 'test')`,
      [generationId],
    );
    const groupsRaw = groupRows as any[];
    const controlGroup = groupsRaw.find((g) => g.group_role === 'control');
    const testGroup = groupsRaw.find((g) => g.group_role === 'test');
    if (!controlGroup || !testGroup) {
      throw new Error(`Generation ${generationId} missing control or test group.`);
    }
    const controlGroupId: number = controlGroup.id;
    const testGroupId: number = testGroup.id;

    // 3. Load assigned units for each group.
    const [unitRows] = await connection.execute<RowDataPacket[]>(
      `SELECT unit_value, group_id
       FROM ab_test_units
       WHERE generation_id = ? AND is_auto_excluded = 0
         AND group_id IN (?, ?)`,
      [generationId, controlGroupId, testGroupId],
    );
    const controlUnits: string[] = [];
    const testUnits: string[] = [];
    (unitRows as any[]).forEach((r) => {
      if (r.group_id === controlGroupId) controlUnits.push(String(r.unit_value));
      else if (r.group_id === testGroupId) testUnits.push(String(r.unit_value));
    });

    if (controlUnits.length === 0 || testUnits.length === 0) {
      throw new Error(
        `No units assigned for test ${testId} (control=${controlUnits.length}, test=${testUnits.length}).`,
      );
    }

    // 4. Fetch split data covering baseline + test windows — GA4, or Google Ads product data when
    // the test was created on the Google Ads source (so monitoring units match the split units).
    //
    // Measurement scope. A holdout asks whether the STORE keeps the money, so a GA4-sourced test
    // must be measured sitewide even when the split was built on one channel. Measuring the same
    // channel we switched off drives that metric to ~0 by construction and reports a certain,
    // meaningless result: switch Shopping off in the test states and Paid-Shopping-attributed
    // revenue there disappears whether or not a single sale was lost. The channel filter stays on
    // the split so the groups are balanced on the traffic being changed.
    //
    // Google Ads sourced tests keep the filter: there the units and the metric both come from the
    // ad platform, and the filter selects which campaigns are in scope rather than slicing a GA4
    // attribution bucket.
    const isGoogleAdsSource = dataSource === 'google_ads';
    const measurementChannelFilter = isGoogleAdsSource ? channelFilter : undefined;
    const measuredSitewide = Boolean(channelFilter) && !isGoogleAdsSource;
    log.info(
      'Monitor',
      `Fetching ${isGoogleAdsSource ? 'Google Ads' : 'GA4'} data for test ${testId} (${splitType}) ${baselineStart} → ${testEnd}` +
        (measuredSitewide
          ? ` — split built on "${channelFilter}", measured sitewide (holdouts measure total store revenue)`
          : ''),
    );
    const productData = await this.fetchProductData(
      websiteId,
      baselineStart,
      testEnd,
      splitType,
      splitType === 'geo' ? 'United States' : undefined,
      measurementChannelFilter,
      dataSource,
      // The cuts the test was actually built with. Without them a split scoped to Mobile, or to
      // Non-brand, was monitored across everything -- the groups balanced on one population and
      // measured on another. Null until the column exists, which is exactly today's behaviour.
      segmentAxes,
    );

    // 5. POST to Python /monitor.
    log.info(
      'Monitor',
      `POSTing ${productData.length} rows to Python /monitor for ${clientName} (test ${testId})`,
    );
    const pythonResponse = await axios.post(
      `${this.pythonServerUrl}/monitor`,
      {
        clientId: websiteId,
        websiteId,
        clientName,
        testId,
        generationId,
        controlGroupId,
        testGroupId,
        baselineStartDate: baselineStart,
        baselineEndDate: baselineEnd,
        testStartDate: testStart,
        testEndDate: testEnd,
        splitType,
        targetLift: targetLiftPct / 100,
        targetDays: 90,
        unitAssignment: { controlUnits, testUnits },
        productData,
      },
      { timeout: 300000, headers: { 'Content-Type': 'application/json' } },
    );

    const result = pythonResponse.data;
    if (!result?.success) {
      throw new Error(result?.error || 'Python /monitor failed');
    }

    // 6. Persist snapshots + stat results to DB.
    // units_reporting and sessions are derived here rather than taken from the Python response:
    // /monitor returns per-day group revenue and purchases only, and Argos already holds the
    // per-unit rows those totals were built from.
    const dailyUnitStats = this.buildDailyUnitStats(productData, controlUnits, testUnits);

    await this.saveMonitoringResults(connection, {
      testId,
      generationId,
      controlGroupId,
      testGroupId,
      controlUnitsCount: controlUnits.length,
      testUnitsCount: testUnits.length,
      revenue: result.revenue,
      transactions: result.transactions,
      snapshots: result.snapshots ?? [],
      dailyUnitStats,
    });

    log.info('Monitor', `✅ test ${testId} — ${(result.snapshots ?? []).length} snapshots written`);

    return {
      success: true,
      output: JSON.stringify({
        testId,
        generationId,
        snapshotsWritten: (result.snapshots ?? []).length,
        // What the numbers below are measured on, so a channel-scoped split is never mistaken for
        // a channel-scoped result.
        measurementScope: measuredSitewide ? 'sitewide' : (measurementChannelFilter ?? 'sitewide'),
        splitChannelFilter: channelFilter ?? null,
        diagnostics: result.diagnostics,
      }),
    };
  }

  /**
   * Per-day, per-group counts of units that actually reported, and their session totals.
   *
   * `units_reporting` used to be written as the group's full unit count, making it identical to
   * `units_total` by construction — so the "12 / 12 reporting" readout in the test list and report
   * could never show a shortfall, which is exactly the tracking outage it exists to reveal. A unit
   * counts as reporting on a day when it returned a row carrying any signal at all — revenue,
   * purchases or sessions. Sessions matter here: a small region routinely has traffic and no sales
   * on a given day, and treating that as "not reporting" would read as an outage every day.
   *
   * Sessions are summed from the same rows. Only geo splits carry them (see ProductDataRow); for
   * product splits and the Google Ads source the total stays 0 and the client hides the tab.
   */
  private buildDailyUnitStats(
    productData: ProductDataRow[],
    controlUnits: string[],
    testUnits: string[],
  ): Map<
    string,
    {
      control: { reporting: number; sessions: number };
      test: { reporting: number; sessions: number };
    }
  > {
    const controlSet = new Set(controlUnits);
    const testSet = new Set(testUnits);
    const byDate = new Map<
      string,
      {
        control: { units: Set<string>; sessions: number };
        test: { units: Set<string>; sessions: number };
      }
    >();

    for (const row of productData) {
      const group = controlSet.has(row.itemName)
        ? 'control'
        : testSet.has(row.itemName)
          ? 'test'
          : null;
      // Holdout and unassigned units (e.g. products launched after the split) are excluded — they
      // belong to neither group and must not inflate either count.
      if (!group) continue;

      let entry = byDate.get(row.date);
      if (!entry) {
        entry = {
          control: { units: new Set<string>(), sessions: 0 },
          test: { units: new Set<string>(), sessions: 0 },
        };
        byDate.set(row.date, entry);
      }

      const side = entry[group];
      if (row.itemRevenue > 0 || row.itemsPurchased > 0 || (row.sessions ?? 0) > 0) {
        side.units.add(row.itemName);
      }
      side.sessions += row.sessions ?? 0;
    }

    const out = new Map<
      string,
      {
        control: { reporting: number; sessions: number };
        test: { reporting: number; sessions: number };
      }
    >();
    for (const [date, entry] of byDate) {
      out.set(date, {
        control: { reporting: entry.control.units.size, sessions: entry.control.sessions },
        test: { reporting: entry.test.units.size, sessions: entry.test.sessions },
      });
    }
    return out;
  }

  /**
   * Persist /monitor response into ab_monitoring_snapshots + ab_test_results.
   * Replaces existing data for this test on each run (last-write-wins).
   */

  private async saveMonitoringResults(
    connection: import('mysql2/promise').PoolConnection,
    args: {
      testId: number;
      generationId: number;
      controlGroupId: number;
      testGroupId: number;
      controlUnitsCount: number;
      testUnitsCount: number;
      revenue: any;
      transactions: any;
      snapshots: Array<{
        date: string;
        control_revenue: number;
        test_revenue: number;
        control_purchases: number;
        test_purchases: number;
      }>;
      dailyUnitStats: Map<
        string,
        {
          control: { reporting: number; sessions: number };
          test: { reporting: number; sessions: number };
        }
      >;
    },
  ): Promise<void> {
    const {
      testId,
      generationId,
      controlGroupId,
      testGroupId,
      controlUnitsCount,
      testUnitsCount,
      revenue,
      transactions,
      snapshots,
      dailyUnitStats,
    } = args;

    // The rewrite below deletes this test's entire monitoring history before re-inserting it. Run
    // it in a transaction: without one, a failure part-way (GA4 timeout, dropped connection) left
    // the test with its history deleted and only some of the replacement rows written, and the
    // report rendered off that partial data until the next successful run.
    await connection.beginTransaction();
    try {
      await this.writeMonitoringRows(connection, args);
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }
  }

  /** Body of the monitoring rewrite. Always called inside the transaction opened above. */
  private async writeMonitoringRows(
    connection: import('mysql2/promise').PoolConnection,
    args: Parameters<AbTestingService['saveMonitoringResults']>[1],
  ): Promise<void> {
    const {
      testId,
      generationId,
      controlGroupId,
      testGroupId,
      controlUnitsCount,
      testUnitsCount,
      revenue,
      transactions,
      snapshots,
      dailyUnitStats,
    } = args;

    // Wipe prior monitoring data for this test.
    await connection.execute('DELETE FROM ab_test_results WHERE ab_test_id = ?', [testId]);
    await connection.execute('DELETE FROM ab_monitoring_snapshots WHERE ab_test_id = ?', [testId]);

    // Insert daily snapshots — one row per (date, group).
    for (const s of snapshots) {
      // Real per-day figures where we have them. A day Python reported on but that produced no
      // rows for a group means nothing reported that day — 0, not the group's unit count.
      const stats = dailyUnitStats.get(s.date);
      // Control row
      await connection.execute(
        `INSERT INTO ab_monitoring_snapshots
           (ab_test_id, generation_id, snapshot_date, group_id,
            sessions, transactions, revenue,
            units_reporting, units_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          testId,
          generationId,
          s.date,
          controlGroupId,
          Math.round(stats?.control.sessions ?? 0),
          Number(s.control_purchases) || 0,
          Number(s.control_revenue) || 0,
          stats?.control.reporting ?? 0,
          controlUnitsCount,
        ],
      );
      // Test row
      await connection.execute(
        `INSERT INTO ab_monitoring_snapshots
           (ab_test_id, generation_id, snapshot_date, group_id,
            sessions, transactions, revenue,
            units_reporting, units_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          testId,
          generationId,
          s.date,
          testGroupId,
          Math.round(stats?.test.sessions ?? 0),
          Number(s.test_purchases) || 0,
          Number(s.test_revenue) || 0,
          stats?.test.reporting ?? 0,
          testUnitsCount,
        ],
      );
    }

    // Insert stat results — one row per metric, attached to the test group.
    const daysInTest = Number(revenue?.days_elapsed ?? 0);

    // Probed once for both inserts. Absent, the column is left out of the statement entirely and
    // the row is written without it, exactly as it was before the column existed.
    const hasGrowthColumn = await this.hasControlGrowthColumn(connection);
    const growthColumn = hasGrowthColumn ? ', control_growth_pct' : '';
    const growthPlaceholder = hasGrowthColumn ? ', ?' : '';

    if (revenue) {
      // Python /monitor returns lift & CI as fractions (e.g. 0.176 = 17.6%); the DB columns and
      // the report/power-curve use percent. Convert here so the report renders the true magnitude
      // (otherwise a +17.6% geo lift shows as "+0.18%").
      const liftPct = Number(revenue.did_display ?? revenue.did_raw ?? 0) * 100;
      const ciLower = Number(revenue.ci_lower ?? 0) * 100;
      const ciUpper = Number(revenue.ci_upper ?? 0) * 100;
      const isSig = ciLower > 0 || ciUpper < 0 ? 1 : 0;
      // Control's own change against its baseline, matching whichever DiD the Python displayed.
      // lift_pct is a gap between two growth rates; this is what lets the UI convert it, and its
      // interval, onto the "what the ads added" scale. Null when an older Python build omits it,
      // which the UI reads as "no range available" rather than guessing.
      const controlGrowthPct =
        revenue.control_growth != null ? Number(revenue.control_growth) * 100 : null;
      await connection.execute(
        `INSERT INTO ab_test_results
           (ab_test_id, group_id, metric, control_total, test_total,
            lift_pct, ci_lower_pct, ci_upper_pct, status_label,
            is_significant, days_in_test${growthColumn})
         VALUES (?, ?, 'revenue', ?, ?, ?, ?, ?, ?, ?, ?${growthPlaceholder})`,
        [
          testId,
          testGroupId,
          Number(revenue.control_total ?? 0),
          Number(revenue.test_total ?? 0),
          liftPct,
          ciLower,
          ciUpper,
          String(revenue.status ?? ''),
          isSig,
          daysInTest,
          ...(hasGrowthColumn ? [controlGrowthPct] : []),
        ],
      );
    }

    if (transactions) {
      // Fractions → percent (see revenue block above).
      const liftPct = Number(transactions.did_display ?? transactions.did_raw ?? 0) * 100;
      const ciLower = Number(transactions.ci_lower ?? 0) * 100;
      const ciUpper = Number(transactions.ci_upper ?? 0) * 100;
      const isSig = ciLower > 0 || ciUpper < 0 ? 1 : 0;
      const controlGrowthPct =
        transactions.control_growth != null ? Number(transactions.control_growth) * 100 : null;
      await connection.execute(
        `INSERT INTO ab_test_results
           (ab_test_id, group_id, metric, control_total, test_total,
            lift_pct, ci_lower_pct, ci_upper_pct, status_label,
            is_significant, days_in_test${growthColumn})
         VALUES (?, ?, 'transactions', ?, ?, ?, ?, ?, ?, ?, ?${growthPlaceholder})`,
        [
          testId,
          testGroupId,
          Number(transactions.control_total ?? 0),
          Number(transactions.test_total ?? 0),
          liftPct,
          ciLower,
          ciUpper,
          String(transactions.status ?? ''),
          isSig,
          daysInTest,
          ...(hasGrowthColumn ? [controlGrowthPct] : []),
        ],
      );
    }
  }

  async runScript(
    clientName: string,
    mode: 'split' | 'monitoring',
    channelFilter?: string,
    country?: string,
    _granularity?: string,
    numGroups?: number,
    holdout?: number,
    targetLift?: number,
    splitMetric?: string,
    splitType?: string,
    _testStart?: string,
    _testEnd?: string,
    _baselineStart?: string,
    _baselineEnd?: string,
    _analysisEndDate?: string,
    testName?: string,
    excludedUnits?: string[],
    userId?: number,
    dataSource?: string,
    segmentAxes?: AbSegmentAxes | null,
  ): Promise<{ success: true; output: string }> {
    if (mode === 'split') {
      if (!testName) {
        throw new Error('testName is required for split mode.');
      }
      const resolvedType = (splitType === 'product' ? 'product' : 'geo') as 'geo' | 'product';
      return this.runSplitViaHttp(clientName, resolvedType, testName, {
        channelFilter,
        country,
        numGroups,
        holdout,
        targetLift,
        splitMetric,
        excludedUnits,
        userId,
        dataSource,
        segmentAxes,
      });
    }

    // mode === 'monitoring' — no longer supported via this legacy entry.
    // Use POST /api/dev-tools/ab-testing/tests/:id/run-monitoring instead,
    // which routes through runMonitoringForTest → runMonitoringViaHttp.
    throw new Error(
      'Monitoring via runScript is no longer supported. ' +
        'Call POST /api/dev-tools/ab-testing/tests/:id/run-monitoring instead.',
    );
  }

  async getTestYoy(testId: number): Promise<AbTestYoyData | null> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      throw new Error('GA4 API credentials are not configured on the server');
    }
    const connection = await argosPool.getConnection();
    try {
      const [testRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT t.website_id, t.test_type, DATE_FORMAT(t.start_date, '%Y-%m-%d') AS start_date,
               g.id AS generation_id
        FROM ab_tests t
        JOIN ab_test_generations g ON g.id = t.launched_snapshot_id
        WHERE t.id = ?
        LIMIT 1
      `,
        [testId],
      );
      if ((testRows as any[]).length === 0) return null;
      const tRow = (testRows as any[])[0];

      const ga4PropertyId = await this.getGa4PropertyId(String(tRow.website_id));
      if (!ga4PropertyId) return null;

      const [groupRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT id, group_role, group_label
        FROM ab_test_groups
        WHERE generation_id = ? AND group_role IN ('control', 'test')
        ORDER BY group_index
      `,
        [tRow.generation_id],
      );
      const groups = groupRows as any[];
      if (groups.length === 0) return null;

      const groupIdList = groups.map((g: any) => g.id);
      const placeholders = groupIdList.map(() => '?').join(',');
      const [unitRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT unit_value, group_id
        FROM ab_test_units
        WHERE generation_id = ? AND is_auto_excluded = 0
          AND group_id IN (${placeholders})
      `,
        [tRow.generation_id, ...groupIdList],
      );

      const groupUnits: Record<number, string[]> = {};
      (unitRows as any[]).forEach((r: any) => {
        (groupUnits[r.group_id] ??= []).push(String(r.unit_value));
      });

      // YoY window: cover the full monitoring window (baseline + test) shifted back 1 year
      // Using the earliest monitoring snapshot determines the baseline start date
      const [baselineRows] = await connection.execute<RowDataPacket[]>(
        `
        SELECT MIN(DATE_FORMAT(snapshot_date, '%Y-%m-%d')) AS earliest_date
        FROM ab_monitoring_snapshots
        WHERE ab_test_id = ?
      `,
        [testId],
      );
      const baselineStart = (baselineRows as any[])[0]?.earliest_date as string | null;
      const windowStart = baselineStart ? new Date(baselineStart) : new Date(tRow.start_date);
      const today = new Date();
      const yoyStart = new Date(windowStart);
      yoyStart.setFullYear(yoyStart.getFullYear() - 1);
      const yoyEnd = new Date(today);
      yoyEnd.setFullYear(yoyEnd.getFullYear() - 1);
      const yoyStartStr = yoyStart.toISOString().split('T')[0] as string;
      const yoyEndStr = yoyEnd.toISOString().split('T')[0] as string;

      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      let snapshots: AbTestYoySnapshot[];
      if (tRow.test_type === 'geo') {
        snapshots = await this.fetchYoyGeoSnapshots(
          analyticsDataClient,
          ga4PropertyId,
          yoyStartStr,
          yoyEndStr,
          groups,
          groupUnits,
        );
      } else {
        snapshots = await this.fetchYoyProductSnapshots(
          analyticsDataClient,
          ga4PropertyId,
          yoyStartStr,
          yoyEndStr,
          groups,
          groupUnits,
        );
      }

      return {
        testId,
        testType: tRow.test_type as 'geo' | 'product',
        testStartDate: tRow.start_date,
        groups: groups.map((g: any) => ({
          groupId: g.id,
          groupRole: g.group_role,
          groupLabel: g.group_label,
        })),
        snapshots,
      };
    } finally {
      connection.release();
    }
  }

  private async fetchYoyGeoSnapshots(
    client: BetaAnalyticsDataClient,
    propertyId: string,
    startDate: string,
    endDate: string,
    groups: any[],
    groupUnits: Record<number, string[]>,
  ): Promise<AbTestYoySnapshot[]> {
    const [response] = await client.runReport({
      property: `properties/${propertyId}`,
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'date' }, { name: 'region' }],
      metrics: [{ name: 'totalRevenue' }, { name: 'transactions' }, { name: 'sessions' }],
      limit: 100000,
    });

    const regionToGroup: Record<string, number> = {};
    for (const [gid, units] of Object.entries(groupUnits)) {
      for (const unit of units) regionToGroup[unit] = Number(gid);
    }

    const byDateGroup: Record<
      string,
      Record<number, { revenue: number; transactions: number; sessions: number }>
    > = {};
    for (const row of response.rows || []) {
      const rawDate = row.dimensionValues?.[0]?.value ?? '';
      const region = row.dimensionValues?.[1]?.value ?? '';
      const gid = regionToGroup[region];
      if (!gid || !rawDate) continue;
      const date =
        rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : rawDate;
      const rev = parseFloat(row.metricValues?.[0]?.value ?? '0');
      const txn = parseFloat(row.metricValues?.[1]?.value ?? '0');
      const ses = parseFloat(row.metricValues?.[2]?.value ?? '0');
      if (!byDateGroup[date]) byDateGroup[date] = {};
      if (!byDateGroup[date][gid])
        byDateGroup[date][gid] = { revenue: 0, transactions: 0, sessions: 0 };
      byDateGroup[date][gid].revenue += rev;
      byDateGroup[date][gid].transactions += txn;
      byDateGroup[date][gid].sessions += ses;
    }

    const snapshots: AbTestYoySnapshot[] = [];
    for (const [date, gMap] of Object.entries(byDateGroup)) {
      for (const [gidStr, m] of Object.entries(gMap)) {
        snapshots.push({
          date,
          groupId: Number(gidStr),
          revenue: Math.round(m.revenue * 100) / 100,
          transactions: Math.round(m.transactions * 100) / 100,
          sessions: Math.round(m.sessions * 100) / 100,
        });
      }
    }
    return snapshots.sort((a, b) => a.date.localeCompare(b.date));
  }

  private async fetchYoyProductSnapshots(
    client: BetaAnalyticsDataClient,
    propertyId: string,
    startDate: string,
    endDate: string,
    groups: any[],
    groupUnits: Record<number, string[]>,
  ): Promise<AbTestYoySnapshot[]> {
    const [response] = await client.runReport({
      property: `properties/${propertyId}`,
      dateRanges: [{ startDate, endDate }],
      // Matched against ab_test_units.unit_value, which holds item ids.
      dimensions: [{ name: 'date' }, { name: 'itemId' }],
      metrics: [{ name: 'itemRevenue' }, { name: 'itemsPurchased' }],
      limit: 100000,
    });

    const productToGroup: Record<string, number> = {};
    for (const [gid, units] of Object.entries(groupUnits)) {
      for (const unit of units) productToGroup[unit] = Number(gid);
    }

    const byDateGroup: Record<
      string,
      Record<number, { revenue: number; transactions: number }>
    > = {};
    for (const row of response.rows || []) {
      const rawDate = row.dimensionValues?.[0]?.value ?? '';
      const product = row.dimensionValues?.[1]?.value ?? '';
      const gid = productToGroup[product];
      if (!gid || !rawDate) continue;
      const date =
        rawDate.length === 8
          ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
          : rawDate;
      const rev = parseFloat(row.metricValues?.[0]?.value ?? '0');
      const txn = parseFloat(row.metricValues?.[1]?.value ?? '0');
      if (!byDateGroup[date]) byDateGroup[date] = {};
      if (!byDateGroup[date][gid]) byDateGroup[date][gid] = { revenue: 0, transactions: 0 };
      byDateGroup[date][gid].revenue += rev;
      byDateGroup[date][gid].transactions += txn;
    }

    const snapshots: AbTestYoySnapshot[] = [];
    for (const [date, gMap] of Object.entries(byDateGroup)) {
      for (const [gidStr, m] of Object.entries(gMap)) {
        snapshots.push({
          date,
          groupId: Number(gidStr),
          revenue: Math.round(m.revenue * 100) / 100,
          transactions: Math.round(m.transactions * 100) / 100,
          sessions: 0,
        });
      }
    }
    return snapshots.sort((a, b) => a.date.localeCompare(b.date));
  }
}

export const abTestingService = new AbTestingService();
