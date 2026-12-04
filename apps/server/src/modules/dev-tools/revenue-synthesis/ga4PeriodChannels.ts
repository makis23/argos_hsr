// apps/server/src/modules/dev-tools/revenue-synthesis/ga4PeriodChannels.ts
/** GA4 channel revenue for period attribution — cache-first (ga4_website_daily), live fallback. */
import { GoogleAuth } from 'google-auth-library';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import env from '../../../config/env';
import { coverageRatio, GA4_DAILY_SITEWIDE, readGa4DailyRange, tableExistsGa4WebsiteDaily } from './ga4DailyStore';
import type { Ga4DailyRow, Ga4ChannelShareRole, Ga4ChannelRow, Ga4PeriodBridge, WeeklyChannelLogDiff, Ga4DrillDiagnostic, Ga4ChannelSourceMediumDrill } from '@argos/types';
import { log } from '../../../utils/log';

const GA4_CHANNELS = [
  'Paid Search',
  'Paid Shopping',
  'Cross-network',
  'Direct',
  'Email',
  'Organic Search',
  'Referral',
];

/** Min sitewide-day coverage to trust the daily cache for a window (else live GA4). */
const CACHE_MIN_COVERAGE = 0.85;



/**
 * A channel's share of the net change.
 *
 * The net is a poor denominator when channels moved far more than the total did: Dungarees closed
 * 1.2% down while channels moved $7.0M gross, which printed "264.5% of decline" and "563.1%
 * offset" -- arithmetically right, unreadable, and it invited people to treat Email as 2.6x the
 * problem. When the gross is several times the net we divide by the gross instead, giving each
 * channel's share of all the movement: always between 0 and 100, and the thing an analyst
 * actually wants to know on a reshuffled account.
 */
const NET_UNSTABLE_GROSS_RATIO = 3;

function channelShare(
  delta: number,
  sitewideDelta: number,
  grossMovement?: number,
): { shareOfGapPct: number | null; shareGapRole: Ga4ChannelShareRole | null } {
  const netUnstable =
    grossMovement != null &&
    grossMovement > 0 &&
    Math.abs(sitewideDelta) * NET_UNSTABLE_GROSS_RATIO < grossMovement;
  if (netUnstable) {
    return {
      shareOfGapPct: round((100 * Math.abs(delta)) / grossMovement!, 1),
      shareGapRole: 'movement',
    };
  }
  if (sitewideDelta === 0) return { shareOfGapPct: null, shareGapRole: null };
  const pct = round((100 * Math.abs(delta)) / Math.abs(sitewideDelta), 1);
  if (sitewideDelta < 0) {
    return { shareOfGapPct: pct, shareGapRole: delta < 0 ? 'driver' : 'offset' };
  }
  return { shareOfGapPct: pct, shareGapRole: delta >= 0 ? 'lift' : 'drag' };
}



export function formatShareLabel(
  pct: number | null,
  role: Ga4ChannelShareRole | null,
): string | null {
  if (pct == null || Number.isNaN(pct)) return null;
  if (role === 'driver') return `${pct}% of decline`;
  if (role === 'offset') return `${pct}% offset`;
  if (role === 'lift') return `${pct}% of growth`;
  if (role === 'drag') return `${pct}% drag`;
  if (role === 'movement') return `${pct}% of all movement`;
  return `${pct}%`;
}

function round(n: number, d = 2): number {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function lyWeekRange(weekStart: string) {
  const lyStart = addDays(weekStart, -364);
  const lyEnd = addDays(lyStart, 6);
  return { start: lyStart, end: lyEnd };
}

function logDiff(cur: number, ly: number): number | null {
  if (cur <= 0 || ly <= 0) return null;
  return Math.log(cur) - Math.log(ly);
}

async function ga4Client(): Promise<BetaAnalyticsDataClient | null> {
  if (!env.GA4_CLIENT_ID || !env.GA4_REFRESH_TOKEN) return null;
  const auth = new GoogleAuth({
    credentials: {
      client_id: env.GA4_CLIENT_ID,
      client_secret: env.GA4_CLIENT_SECRET,
      refresh_token: env.GA4_REFRESH_TOKEN,
      type: 'authorized_user',
    },
    scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
  });
  return new BetaAnalyticsDataClient({ auth });
}

/**
 * Sitewide purchase revenue for one date range.
 *
 * Same metric as the channel table (purchaseRevenue), so a window total and the channel rows that
 * make it up can be compared without one being a different definition of "store revenue". No
 * dimensions: one row, one number, the cheapest request the API offers — which matters because
 * this is called twice per site (the window and the same window last year) and GA4's per-property
 * token quota is hourly.
 *
 * Returns null when GA4 is unconfigured or the call fails, so callers can drop the comparison
 * rather than showing a zero that reads as "the store made nothing".
 */
export async function fetchSitewideRevenue(
  propertyId: string,
  startDate: string,
  endDate: string,
): Promise<number | null> {
  const client = await ga4Client();
  if (!client) return null;
  const pid = propertyId.replace(/^properties\//, '');
  try {
    const [resp] = await client.runReport({
      property: `properties/${pid}`,
      dateRanges: [{ startDate, endDate }],
      metrics: [{ name: 'purchaseRevenue' }],
    });
    const raw =
      resp.rows?.[0]?.metricValues?.[0]?.value ?? resp.totals?.[0]?.metricValues?.[0]?.value;
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch (e: unknown) {
    log.error('Synthesis', `sitewide revenue fetch failed for ${pid} ${startDate}..${endDate}:`, e);
    return null;
  }
}

/**
 * Sessions, orders and revenue for the whole property over one window.
 *
 * Kept beside fetchSitewideRevenue rather than folded into it: that one is on the headline path
 * and is called for every website in the list, and widening its metric set would make every one
 * of those calls carry two metrics nobody reads.
 */
export async function fetchSitewideVitals(
  propertyId: string,
  startDate: string,
  endDate: string,
): Promise<{ sessions: number; transactions: number; revenue: number } | null> {
  const client = await ga4Client();
  if (!client) return null;
  const pid = propertyId.replace(/^properties\//, '');
  try {
    const [resp] = await client.runReport({
      property: `properties/${pid}`,
      dateRanges: [{ startDate, endDate }],
      metrics: [{ name: 'sessions' }, { name: 'transactions' }, { name: 'purchaseRevenue' }],
    });
    const vals = resp.rows?.[0]?.metricValues ?? resp.totals?.[0]?.metricValues;
    if (!vals) return null;
    const n = (i: number) => {
      const v = Number(vals[i]?.value);
      return Number.isFinite(v) ? v : 0;
    };
    return { sessions: n(0), transactions: n(1), revenue: n(2) };
  } catch (e: unknown) {
    log.error('Synthesis', `sitewide vitals fetch failed for ${pid} ${startDate}..${endDate}:`, e);
    return null;
  }
}

/**
 * Sitewide sessions and orders per day, straight from GA4.
 *
 * The daily cache table is optional -- it does not exist on every environment, and the dev
 * database has no ga4_website_daily at all -- so anything that needs a daily series has to be able
 * to ask GA4 directly or it simply never runs. One request for a year of days, which is the same
 * cost as the handful of window totals already fetched for this screen.
 */
export async function fetchDailySitewide(
  propertyId: string,
  startDate: string,
  endDate: string,
): Promise<{ date: string; sessions: number; transactions: number; revenue: number }[]> {
  const client = await ga4Client();
  if (!client) return [];
  const pid = propertyId.replace(/^properties\//, '');
  try {
    const [resp] = await client.runReport({
      property: `properties/${pid}`,
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: 'date' }],
      metrics: [{ name: 'sessions' }, { name: 'transactions' }, { name: 'purchaseRevenue' }],
      orderBys: [{ dimension: { dimensionName: 'date' } }],
      limit: 400,
    });
    return (resp.rows ?? []).map((r) => {
      const raw = r.dimensionValues?.[0]?.value ?? '';
      const n = (i: number) => {
        const v = Number(r.metricValues?.[i]?.value);
        return Number.isFinite(v) ? v : 0;
      };
      return {
        date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
        sessions: n(0),
        transactions: n(1),
        revenue: n(2),
      };
    });
  } catch (e: unknown) {
    log.error('Synthesis', `daily sitewide fetch failed for ${pid} ${startDate}..${endDate}:`, e);
    return [];
  }
}

async function channelRevenueMap(
  client: BetaAnalyticsDataClient,
  propertyId: string,
  startDate: string,
  endDate: string,
): Promise<Map<string, number>> {
  const [resp] = await client.runReport({
    property: `properties/${propertyId}`,
    dateRanges: [{ startDate, endDate }],
    dimensions: [{ name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'purchaseRevenue' }],
    limit: 100,
  });
  const m = new Map<string, number>();
  for (const r of resp.rows || []) {
    const raw = r.dimensionValues?.[0]?.value || '';
    m.set(displayChannelName(raw), Number(r.metricValues?.[0]?.value || 0));
  }
  return m;
}

/** Normalize blank / (not set) GA4 labels for the channel table. */
export function displayChannelName(raw: string): string {
  const t = (raw || '').trim();
  if (!t || t === '(not set)') return 'Unassigned';
  return t;
}

function sumChannelRevenue(rows: Ga4DailyRow[], from: string, to: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (r.reportDate < from || r.reportDate > to) continue;
    if (r.channel === GA4_DAILY_SITEWIDE) continue;
    const name = displayChannelName(r.channel);
    m.set(name, (m.get(name) || 0) + r.revenue);
  }
  return m;
}

function pushChannelRow(
  channels: Ga4ChannelRow[],
  ch: string,
  ty: number,
  ly: number,
  sitewideDelta: number,
  grossMovement?: number,
): void {
  if (ty === 0 && ly === 0) return;
  const delta = ty - ly;
  const share = channelShare(delta, sitewideDelta, grossMovement);
  channels.push({
    channel: ch,
    tyRevenue: round(ty, 2),
    lyRevenue: round(ly, 2),
    deltaUsd: round(delta, 2),
    yoyPct: ly > 0 ? round((100 * delta) / ly, 2) : null,
    shareOfGapPct: share.shareOfGapPct,
    shareGapRole: share.shareGapRole,
  });
}

/**
 * Build the period channel bridge.
 * Named core channels always appear when they have TY/LY revenue; every other
 * sessionDefaultChannelGroup (Organic Social, Affiliates, Unassigned, …) is
 * listed as its own row — no opaque "Other channels" bucket.
 */
function bridgeFromChannelMaps(
  tyMap: Map<string, number>,
  lyMap: Map<string, number>,
  source: Ga4PeriodBridge['source'],
): Ga4PeriodBridge {
  const coreSet = new Set<string>(GA4_CHANNELS);
  const allNames = new Set<string>([...tyMap.keys(), ...lyMap.keys()]);

  let sitewideTy = 0;
  let sitewideLy = 0;
  for (const ch of allNames) {
    sitewideTy += tyMap.get(ch) || 0;
    sitewideLy += lyMap.get(ch) || 0;
  }
  const sitewideDelta = sitewideTy - sitewideLy;
  const sitewideYoyPct = sitewideLy > 0 ? round((100 * sitewideDelta) / sitewideLy, 2) : null;
  // Total distance travelled by the channels, which is what the share divides by when the net is
  // too small to be a stable denominator.
  let grossMovement = 0;
  for (const ch of allNames) {
    grossMovement += Math.abs((tyMap.get(ch) || 0) - (lyMap.get(ch) || 0));
  }

  const channels: Ga4ChannelRow[] = [];
  for (const ch of GA4_CHANNELS) {
    pushChannelRow(
      channels,
      ch,
      tyMap.get(ch) || 0,
      lyMap.get(ch) || 0,
      sitewideDelta,
      grossMovement,
    );
  }
  const extras = [...allNames]
    .filter((ch) => !coreSet.has(ch))
    .sort((a, b) => {
      const da = (tyMap.get(a) || 0) - (lyMap.get(a) || 0);
      const db = (tyMap.get(b) || 0) - (lyMap.get(b) || 0);
      return sitewideDelta < 0 ? da - db : db - da;
    });
  for (const ch of extras) {
    pushChannelRow(
      channels,
      ch,
      tyMap.get(ch) || 0,
      lyMap.get(ch) || 0,
      sitewideDelta,
      grossMovement,
    );
  }
  channels.sort((a, b) => (sitewideDelta < 0 ? a.deltaUsd - b.deltaUsd : b.deltaUsd - a.deltaUsd));
  return {
    channels,
    sitewideTy: round(sitewideTy, 2),
    sitewideLy: round(sitewideLy, 2),
    sitewideDelta: round(sitewideDelta, 2),
    sitewideYoyPct,
    source,
  };
}

async function fetchPeriodChannelBridgeLive(
  propertyId: string,
  tyStart: string,
  tyEnd: string,
): Promise<Ga4PeriodBridge | null> {
  const client = await ga4Client();
  const pid = propertyId.replace(/^properties\//, '');
  if (!client || !/^\d+$/.test(pid)) return null;

  const lyStart = addDays(tyStart, -364);
  const lyEnd = addDays(tyEnd, -364);
  const tyMap = await channelRevenueMap(client, pid, tyStart, tyEnd);
  const lyMap = await channelRevenueMap(client, pid, lyStart, lyEnd);
  return bridgeFromChannelMaps(tyMap, lyMap, 'live_ga4');
}

async function fetchPeriodChannelBridgeFromCache(
  websiteId: number,
  tyStart: string,
  tyEnd: string,
): Promise<Ga4PeriodBridge | null> {
  const lyStart = addDays(tyStart, -364);
  const lyEnd = addDays(tyEnd, -364);
  const rows = await readGa4DailyRange(websiteId, lyStart, tyEnd);
  if (!rows.length) return null;
  const tyMap = sumChannelRevenue(rows, tyStart, tyEnd);
  const lyMap = sumChannelRevenue(rows, lyStart, lyEnd);
  return bridgeFromChannelMaps(tyMap, lyMap, 'ga4_daily_cache');
}

/**
 * Prefer ga4_website_daily when TY+LY windows are well covered; else live GA4.
 */
export async function fetchPeriodChannelBridge(
  propertyId: string,
  tyStart: string,
  tyEnd: string,
  opts?: { websiteId?: number; minCoverage?: number },
): Promise<Ga4PeriodBridge | null> {
  const minCov = opts?.minCoverage ?? CACHE_MIN_COVERAGE;
  const websiteId = opts?.websiteId;

  if (websiteId != null && (await tableExistsGa4WebsiteDaily())) {
    try {
      const lyStart = addDays(tyStart, -364);
      const lyEnd = addDays(tyEnd, -364);
      const tyCov = await coverageRatio(websiteId, tyStart, tyEnd);
      const lyCov = await coverageRatio(websiteId, lyStart, lyEnd);
      if (tyCov >= minCov && lyCov >= minCov) {
        const cached = await fetchPeriodChannelBridgeFromCache(websiteId, tyStart, tyEnd);
        if (cached) return cached;
      }
    } catch (err) {
      log.error('ga4PeriodChannels', 'daily cache bridge failed; falling back to live', err);
    }
  }

  return fetchPeriodChannelBridgeLive(propertyId, tyStart, tyEnd);
}

async function fetchOneWeekLogDiffs(
  client: BetaAnalyticsDataClient,
  pid: string,
  weekStart: string,
): Promise<WeeklyChannelLogDiff> {
  const weekEnd = addDays(weekStart, 6);
  const ly = lyWeekRange(weekStart);
  const cur = await channelRevenueMap(client, pid, weekStart, weekEnd);
  const prev = await channelRevenueMap(client, pid, ly.start, ly.end);
  const sitewideTy = [...cur.values()].reduce((s, v) => s + v, 0);
  const sitewideLy = [...prev.values()].reduce((s, v) => s + v, 0);
  return {
    week: weekStart,
    ga4SitewideLogdiff: logDiff(sitewideTy, sitewideLy),
    chPaidSearchLogdiff: logDiff(cur.get('Paid Search') || 0, prev.get('Paid Search') || 0),
    chDirectLogdiff: logDiff(cur.get('Direct') || 0, prev.get('Direct') || 0),
    chPaidShoppingLogdiff: logDiff(cur.get('Paid Shopping') || 0, prev.get('Paid Shopping') || 0),
  };
}

function weekLogDiffFromRows(rows: Ga4DailyRow[], weekStart: string): WeeklyChannelLogDiff {
  const weekEnd = addDays(weekStart, 6);
  const ly = lyWeekRange(weekStart);
  const sum = (from: string, to: string, channel: string | null) => {
    let s = 0;
    for (const r of rows) {
      if (r.reportDate < from || r.reportDate > to) continue;
      if (channel == null) {
        if (r.channel === GA4_DAILY_SITEWIDE) s += r.revenue;
      } else if (r.channel === channel) {
        s += r.revenue;
      }
    }
    return s;
  };
  const sitewideTy = sum(weekStart, weekEnd, null);
  const sitewideLy = sum(ly.start, ly.end, null);
  return {
    week: weekStart,
    ga4SitewideLogdiff: logDiff(sitewideTy, sitewideLy),
    chPaidSearchLogdiff: logDiff(
      sum(weekStart, weekEnd, 'Paid Search'),
      sum(ly.start, ly.end, 'Paid Search'),
    ),
    chDirectLogdiff: logDiff(sum(weekStart, weekEnd, 'Direct'), sum(ly.start, ly.end, 'Direct')),
    chPaidShoppingLogdiff: logDiff(
      sum(weekStart, weekEnd, 'Paid Shopping'),
      sum(ly.start, ly.end, 'Paid Shopping'),
    ),
  };
}

export async function fetchWeeklyChannelLogDiffs(
  propertyId: string,
  weeks: string[],
  opts?: { websiteId?: number; minCoverage?: number },
): Promise<WeeklyChannelLogDiff[]> {
  const client = await ga4Client();
  const pid = propertyId.replace(/^properties\//, '');
  if (!/^\d+$/.test(pid) || !weeks.length) return [];

  const minCov = opts?.minCoverage ?? CACHE_MIN_COVERAGE;
  const websiteId = opts?.websiteId;

  if (websiteId != null && (await tableExistsGa4WebsiteDaily())) {
    try {
      const sorted = [...weeks].sort();
      const from = sorted[0]!;
      const to = addDays(sorted[sorted.length - 1]!, 6);
      const lyFrom = addDays(from, -364);
      const tyCov = await coverageRatio(websiteId, from, to);
      const lyCov = await coverageRatio(websiteId, lyFrom, addDays(to, -364));
      if (tyCov >= minCov && lyCov >= minCov) {
        const rows = await readGa4DailyRange(websiteId, lyFrom, to);
        if (rows.length) {
          return weeks.map((w) => weekLogDiffFromRows(rows, w));
        }
      }
    } catch (err) {
      log.error('ga4PeriodChannels', 'daily cache weekly diffs failed; live fallback', err);
    }
  }

  if (!client) return [];

  const out: WeeklyChannelLogDiff[] = [];
  const chunkSize = 6;
  for (let i = 0; i < weeks.length; i += chunkSize) {
    const chunk = weeks.slice(i, i + chunkSize);
    const chunkRows = await Promise.all(
      chunk.map((weekStart) => fetchOneWeekLogDiffs(client, pid, weekStart)),
    );
    out.push(...chunkRows);
  }
  return out;
}

/** Map UI channel label → exact GA4 sessionDefaultChannelGroup filter value. */
export function ga4ChannelFilterValue(displayChannel: string): string {
  const t = (displayChannel || '').trim();
  if (!t || /^unassigned$/i.test(t)) return '(not set)';
  return t;
}

/**
 * Every GA4 value the display name can appear as. "Unassigned" was mapped to '(not set)' alone,
 * but GA4 returns the literal string "Unassigned" in sessionDefaultChannelGroup — so the drill
 * matched nothing and reported $0 for a channel worth millions, with no error. Match both.
 */
export function ga4ChannelFilterValues(displayChannel: string): string[] {
  const t = (displayChannel || '').trim();
  if (!t || /^unassigned$/i.test(t)) return ['Unassigned', '(not set)'];
  return [t];
}

async function sourceMediumRevenueMap(
  client: BetaAnalyticsDataClient,
  propertyId: string,
  startDate: string,
  endDate: string,
  ga4Channels: string[],
): Promise<Map<string, number>> {
  const [resp] = await client.runReport({
    property: `properties/${propertyId}`,
    dateRanges: [{ startDate, endDate }],
    dimensions: [{ name: 'sessionSourceMedium' }],
    metrics: [{ name: 'purchaseRevenue' }],
    dimensionFilter: {
      filter: {
        fieldName: 'sessionDefaultChannelGroup',
        ...(ga4Channels.length > 1
          ? { inListFilter: { values: ga4Channels } }
          : { stringFilter: { matchType: 'EXACT' as const, value: ga4Channels[0] ?? '' } }),
      },
    },
    orderBys: [{ metric: { metricName: 'purchaseRevenue' }, desc: true }],
    limit: 50,
  });
  const m = new Map<string, number>();
  for (const r of resp.rows || []) {
    const raw = (r.dimensionValues?.[0]?.value || '').trim() || '(not set)';
    m.set(raw, Number(r.metricValues?.[0]?.value || 0));
  }
  return m;
}



/** Ignore pennies — these checks are for things worth an analyst's attention. */
const DIAGNOSTIC_MIN_USD = 5_000;

type DrillRowLike = {
  sourceMedium: string;
  tyRevenue: number;
  lyRevenue: number;
  deltaUsd: number;
};

function usd(n: number): string {
  return `${n < 0 ? '−' : '+'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

/** "Klaviyo / email" → "klaviyo". Empty when the source is not host-like. */
function sourceHostLabel(sourceMedium: string): string {
  const source = (sourceMedium.split('/')[0] ?? '').trim().toLowerCase();
  if (!source.includes('.')) return '';
  return source.replace(/^www\./, '').split('.')[0] ?? '';
}

/**
 * Channel totals can be arithmetically right and still unreadable. These four checks name the
 * cases we hit on real accounts, each with the dollars attached so it is not just a warning.
 */
export function buildDrillDiagnostics(opts: {
  channelDelta: number;
  channelTy: number;
  channelLy: number;
  rows: DrillRowLike[];
  websiteName?: string | null;
}): Ga4DrillDiagnostic[] {
  const { channelDelta, channelTy, channelLy, rows } = opts;
  const out: Ga4DrillDiagnostic[] = [];

  // 1. Same source/medium written more than one way. The channel nets them out and the analyst
  //    sees a move that is really a casing change.
  const byLower = new Map<string, DrillRowLike[]>();
  for (const row of rows) {
    const key = row.sourceMedium.toLowerCase();
    const list = byLower.get(key);
    if (list) list.push(row);
    else byLower.set(key, [row]);
  }
  const casingSplitNames = new Set<string>();
  for (const [, group] of byLower) {
    if (group.length < 2) continue;
    const variants = [...group].sort((a, b) => b.tyRevenue - a.tyRevenue);
    const grossTy = variants.reduce((s, r) => s + r.tyRevenue, 0);
    // The second-largest variant has to matter too, or a $400 stray casing flags a $4M source.
    if (grossTy < DIAGNOSTIC_MIN_USD || (variants[1]?.tyRevenue ?? 0) < DIAGNOSTIC_MIN_USD)
      continue;
    for (const v of variants) casingSplitNames.add(v.sourceMedium);
    const names = variants.map((v) => `"${v.sourceMedium}"`).join(', ');
    out.push({
      kind: 'case_variants',
      message:
        `${names} are the same source written ${variants.length} ways. ` +
        `They hold $${Math.round(grossTy).toLocaleString('en-US')} this year between them, so each row's move is partly a casing change, not a real one.`,
      dollarsUsd: Math.round(grossTy),
    });
  }

  // 2. The site referring to itself — a cross-domain tracking gap, not a channel. Matched on the
  //    website name against the source's first host label, so it only fires on an exact match.
  const siteToken = (opts.websiteName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (siteToken.length >= 4) {
    for (const row of rows) {
      if (sourceHostLabel(row.sourceMedium) !== siteToken) continue;
      if (row.tyRevenue < DIAGNOSTIC_MIN_USD) continue;
      out.push({
        kind: 'self_referral',
        message:
          `"${row.sourceMedium}" is this site referring to itself — $${Math.round(row.tyRevenue).toLocaleString('en-US')} this year. ` +
          `That is a cross-domain tracking gap, not a traffic source, and it inflates this channel.`,
        dollarsUsd: Math.round(row.tyRevenue),
      });
    }
  }

  // 3. A growing bucket with no identifiable source. Real, but it is measurement loss rather than
  //    anything an analyst can act on inside the channel.
  const unattributed = rows.filter(
    (r) =>
      /\(not set\)|\(data not available\)/i.test(r.sourceMedium) &&
      !/^\(direct\)\s*\/\s*\(none\)$/i.test(r.sourceMedium.trim()),
  );
  if (unattributed.length > 0 && channelTy > 0 && channelLy > 0) {
    const tyU = unattributed.reduce((s, r) => s + r.tyRevenue, 0);
    const lyU = unattributed.reduce((s, r) => s + r.lyRevenue, 0);
    const tyShare = tyU / channelTy;
    const lyShare = lyU / channelLy;
    if (tyShare >= 0.05 && tyShare > lyShare && tyU >= DIAGNOSTIC_MIN_USD) {
      // The share can rise while the dollars fall, when the channel shrinks faster than its
      // unattributed part. Saying "grew ... $15,839 → $7,027" read as a contradiction, so name
      // which of the two actually rose.
      const dollarsRose = tyU > lyU;
      out.push({
        kind: 'unattributed_growth',
        message:
          `Revenue with no identifiable source is now ${(100 * tyShare).toFixed(1)}% of this channel, up from ${(100 * lyShare).toFixed(1)}% ` +
          `(${dollarsRose ? 'and grew' : 'even though it fell'} $${Math.round(lyU).toLocaleString('en-US')} → $${Math.round(tyU).toLocaleString('en-US')}` +
          `${dollarsRose ? '' : ' — the rest of the channel shrank faster'}). The channel is losing attribution resolution.`,
        dollarsUsd: Math.round(tyU),
      });
    }
  }

  // 4. Google moving one way while the rest of the platforms move the other. A channel-wide read
  //    ("demand is down") is wrong when only Google fell.
  //    Unattributed rows are excluded from both sides — "(data not available)" is not a platform,
  //    and counting it as one turned PMax's attribution loss into a false "Google-specific" read.
  const isGoogle = (r: DrillRowLike) => /^google\b/i.test(r.sourceMedium.trim());
  const platformRows = rows.filter(
    (r) => !/\(not set\)|\(data not available\)/i.test(r.sourceMedium),
  );
  const googleDelta = platformRows.filter(isGoogle).reduce((s, r) => s + r.deltaUsd, 0);
  const otherDelta = platformRows.filter((r) => !isGoogle(r)).reduce((s, r) => s + r.deltaUsd, 0);
  const bothMaterial =
    Math.abs(googleDelta) >= DIAGNOSTIC_MIN_USD && Math.abs(otherDelta) >= DIAGNOSTIC_MIN_USD;
  if (bothMaterial && Math.sign(googleDelta) !== Math.sign(otherDelta)) {
    const googleFell = googleDelta < 0;
    out.push({
      kind: 'platform_split',
      message:
        `Google sources ${googleFell ? 'fell' : 'rose'} ${usd(googleDelta)} while every other platform ` +
        `${googleFell ? 'rose' : 'fell'} ${usd(otherDelta)}. ` +
        `${googleFell ? 'That points at something Google-specific — ranking, SERP layout, or policy — not at demand for this channel.' : 'The channel total hides that the non-Google platforms went the other way.'}`,
      dollarsUsd: Math.round(googleDelta),
    });
  }

  // 5. One source carrying the whole channel move. "Paid Search fell" is really "Bing fell" when
  //    bing/ppc is 89% of it, and the channel name sends the analyst to the wrong place. This is
  //    the case platform_split misses, because there both sides moved the same way.
  if (rows.length >= 2 && Math.abs(channelDelta) >= DIAGNOSTIC_MIN_USD) {
    const top = [...rows].sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd))[0];
    const topShare = top ? Math.abs(top.deltaUsd) / Math.abs(channelDelta) : 0;
    // A placeholder is not a source to go and work on, and inside Unassigned it is the channel's
    // whole definition — saying "(not set) is 115% of the move" tells the analyst nothing.
    const topIsPlaceholder = top
      ? /\(not set\)|\(data not available\)|\(none\)|\(direct\)/i.test(top.sourceMedium)
      : true;
    // If the top row is one half of a casing split, its move is partly an artifact of that split.
    // case_variants already says so; pointing at it again as "the source to work on" is wrong.
    //
    // And when Google is a single row, platform_split has already reported this exact figure —
    // Paid Shopping showed "Google sources rose +$2,609,732" and "google / cpc moved +$2,609,732"
    // one under the other. Same observation twice reads as two findings, so keep the one that also
    // says what the other platforms did.
    const alreadyCoveredByPlatformSplit =
      top != null &&
      out.some((d) => d.kind === 'platform_split' && d.dollarsUsd === Math.round(top.deltaUsd));
    if (
      top &&
      !topIsPlaceholder &&
      !casingSplitNames.has(top.sourceMedium) &&
      !alreadyCoveredByPlatformSplit &&
      topShare >= 0.8 &&
      Math.sign(top.deltaUsd) === Math.sign(channelDelta)
    ) {
      out.push({
        kind: 'single_source',
        message:
          topShare > 1.05
            ? `"${top.sourceMedium}" moved ${usd(top.deltaUsd)} against a channel net of ${usd(channelDelta)} — more than the whole move, ` +
              `partly offset by other sources. The work is on that source, not the channel.`
            : `"${top.sourceMedium}" is ${(100 * topShare).toFixed(0)}% of this channel's move ` +
              `(${usd(top.deltaUsd)} of ${usd(channelDelta)}). The work is on that source, not the channel.`,
        dollarsUsd: Math.round(top.deltaUsd),
      });
    }
  }

  // Biggest dollars first — the analyst reads the top one.
  return out.sort((a, b) => Math.abs(b.dollarsUsd ?? 0) - Math.abs(a.dollarsUsd ?? 0));
}


/**
 * Live GA4: break one sessionDefaultChannelGroup into sessionSourceMedium rows (TY vs LY).
 * Not served from ga4_website_daily (channel grain only).
 */
export async function fetchChannelSourceMediumDrill(
  propertyId: string,
  displayChannel: string,
  tyStart: string,
  tyEnd: string,
  websiteName?: string | null,
): Promise<Ga4ChannelSourceMediumDrill | null> {
  const client = await ga4Client();
  const pid = propertyId.replace(/^properties\//, '');
  if (!client || !/^\d+$/.test(pid)) return null;

  const channel = displayChannelName(displayChannel);
  const ga4ChannelFilters = ga4ChannelFilterValues(channel);
  const ga4ChannelFilter = ga4ChannelFilters.join(' | ');
  const lyStart = addDays(tyStart, -364);
  const lyEnd = addDays(tyEnd, -364);

  const [tyMap, lyMap] = await Promise.all([
    sourceMediumRevenueMap(client, pid, tyStart, tyEnd, ga4ChannelFilters),
    sourceMediumRevenueMap(client, pid, lyStart, lyEnd, ga4ChannelFilters),
  ]);

  const names = new Set<string>([...tyMap.keys(), ...lyMap.keys()]);
  let channelTy = 0;
  let channelLy = 0;
  for (const name of names) {
    channelTy += tyMap.get(name) || 0;
    channelLy += lyMap.get(name) || 0;
  }
  const channelDelta = channelTy - channelLy;

  const rows = [...names]
    .map((sourceMedium) => {
      const ty = tyMap.get(sourceMedium) || 0;
      const ly = lyMap.get(sourceMedium) || 0;
      const delta = ty - ly;
      const share = channelShare(delta, channelDelta);
      return {
        sourceMedium,
        tyRevenue: round(ty, 2),
        lyRevenue: round(ly, 2),
        deltaUsd: round(delta, 2),
        yoyPct: ly > 0 ? round((100 * delta) / ly, 2) : null,
        shareOfChannelGapPct: share.shareOfGapPct,
        shareGapRole: share.shareGapRole,
      };
    })
    .filter((r) => r.tyRevenue !== 0 || r.lyRevenue !== 0)
    .sort((a, b) => (channelDelta < 0 ? a.deltaUsd - b.deltaUsd : b.deltaUsd - a.deltaUsd));

  return {
    channel,
    ga4ChannelFilter,
    window: { from: tyStart, to: tyEnd },
    channelTyRevenue: round(channelTy, 2),
    channelLyRevenue: round(channelLy, 2),
    channelDeltaUsd: round(channelDelta, 2),
    rows,
    diagnostics: buildDrillDiagnostics({
      channelDelta,
      channelTy,
      channelLy,
      rows,
      websiteName,
    }),
  };
}
