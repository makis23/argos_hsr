// apps/server/src/modules/jobs/alerts/pmax-platform-shift/services/detection.ts
//
// Detection for the PMax Platform Delivery Ratio Shift alert (ALT-029).
// Compares each PMax campaign's per-network spend mix in a recent (current) window against its
// baseline window and flags networks whose share shifted beyond a spend-scaled threshold.
// Logic signed off by Andrew Flicker (2026-08-10): absolute percentage-point shifts, sliding
// scale by campaign spend, SEARCH and SEARCH_PARTNERS kept separate, general (no per-network
// sensitivity) for v1, ≥$300/30d spend gate, exclude campaigns with <14 days of history.
// Plus a minimum dollars-moved gate (Andrew, 2026-08-11) after UAT showed 11/12 flags were
// big-%/small-$ swings on tiny campaigns.
// SEARCH arrives already split into 'SEARCH (product)' / 'SEARCH (text)' from google-ads.ts
// (Andrew, 2026-08-13): they are treated as fully separate network types here, so a text↔product
// move and a Search↔other-network move both fall out of the one network-mix comparison below.
import { PmaxNetworkRow } from './google-ads';

const MIN_HISTORY_DAYS = 14; // campaigns younger than this have no stable baseline
const MIN_WINDOW_SPEND = 300; // $ over the full 30-day window
const MIN_NETWORK_SPEND = 25; // $ — ignore trivially small networks so 0.5%→2% swings don't fire

// Dollars-moved gate (Andrew, 2026-08-11): a network's shift only counts if it moves real money —
// shift(fraction) × avg daily spend ≥ this. Kills big-%/small-$ noise on tiny campaigns while
// keeping small-% shifts on high-spend campaigns (10pp on $1,000/day = $100/day). Andrew approved
// "~$50/day" with the goal that only the material UAT case (Sunmed, ~$44/day moved) fires; set to
// $40 so that case clears the bar and the ~$5–39/day noise is suppressed. Tune here.
const MIN_DOLLARS_MOVED_PER_DAY = 40;

// Performance context (Caio, UAT feedback 2026-08-22): the mix shift says "something changed" but
// not whether it hurt, so each issue carries a campaign-level cost/conversions/COS comparison.
//
// Deliberately CAMPAIGN-level, not per-network: upper-funnel networks (GMAIL, DISCOVER, YOUTUBE)
// receive far weaker last-click credit than SEARCH, so a per-network ROAS would look poor by
// construction and read as "cut that network" — an attribution artifact, and PMax gives no network
// allocation control anyway. The honest question is whether the CAMPAIGN got worse.
//
// Conversion lag: the freshest days under-report conversions, so a naive recent-window read always
// looks like a decline. The performance comparison therefore ends CONVERSION_LAG_DAYS before the
// data end and spans PERF_WINDOW_DAYS for stability. This means a shift that began in the last few
// days may not be reflected in the performance figures yet — the formatter states the window.
export const CONVERSION_LAG_DAYS = 3;
export const PERF_WINDOW_DAYS = 7;

// Relative COS change needed before calling performance better/worse rather than stable.
const PERF_MATERIAL_CHANGE = 0.2;

// Sliding scale: bigger campaigns are held to a tighter (lower-pp) bar because a small shift on a
// high-spend campaign moves far more dollars than a large shift on a tiny one.
function tierThreshold(avgDailySpend: number): number {
  if (avgDailySpend >= 1000) return 0.1; // ≥ $1,000/day → 10pp
  if (avgDailySpend >= 300) return 0.15; // $300–$1,000/day → 15pp
  if (avgDailySpend >= 100) return 0.2; // $100–$300/day → 20pp
  return 0.3; //                          $10–$100/day  → 30pp
}

export interface NetworkShift {
  networkType: string;
  baselineRatio: number; // fraction 0..1
  currentRatio: number; // fraction 0..1
  shift: number; // absolute pp as a fraction 0..1
  dollarsMoved: number; // shift × avg daily spend — $/day of delivery that changed for this network
}

export type PerformanceVerdict = 'worse' | 'stable' | 'better' | 'no_conversion_data';

export interface CampaignPerformance {
  windowStart: string; // first day of the lag-safe current window
  windowEnd: string; // last day of the lag-safe current window
  windowDays: number;
  lagDays: number;
  currentCostPerDay: number;
  baselineCostPerDay: number;
  currentConversionsPerDay: number;
  baselineConversionsPerDay: number;
  currentCos: number | null; // cost / conversion value, as a fraction (null when no value)
  baselineCos: number | null;
  currentRoas: number | null; // conversion value / cost (null when no cost)
  baselineRoas: number | null;
  verdict: PerformanceVerdict;
}

export interface PlatformShiftIssue {
  campaignId: string;
  campaignName: string;
  avgDailySpend: number;
  tierThresholdPp: number; // 10 | 15 | 20 | 30
  totalWindowSpend: number;
  currentMix: { networkType: string; ratio: number }[];
  baselineMix: { networkType: string; ratio: number }[];
  shifts: NetworkShift[]; // networks that exceeded the threshold, largest first
  // Campaign-level performance around the shift. Null when the lag-safe window has no usable data.
  performance: CampaignPerformance | null;
}

function sumByNetwork(rows: PmaxNetworkRow[]): { total: number; byNet: Map<string, number> } {
  const byNet = new Map<string, number>();
  let total = 0;
  for (const r of rows) {
    byNet.set(r.networkType, (byNet.get(r.networkType) || 0) + r.cost);
    total += r.cost;
  }
  return { total, byNet };
}

function toMix(
  total: number,
  byNet: Map<string, number>,
): { networkType: string; ratio: number }[] {
  if (total <= 0) return [];
  return [...byNet.entries()]
    .map(([networkType, cost]) => ({ networkType, ratio: cost / total }))
    .sort((a, b) => b.ratio - a.ratio);
}

/**
 * Campaign-level performance either side of the shift, using a lag-safe window.
 *
 * `perfStart`/`perfEnd` (YYYY-MM-DD, inclusive) bound the current window; everything in the data
 * window before `perfStart` is the baseline. Both sides exclude the freshest days, so conversion
 * lag depresses neither one.
 */
export function computeCampaignPerformance(
  networkRows: PmaxNetworkRow[],
  perfStart: string,
  perfEnd: string,
): CampaignPerformance | null {
  const currentRows = networkRows.filter((r) => r.date >= perfStart && r.date <= perfEnd);
  const baselineRows = networkRows.filter((r) => r.date < perfStart);
  if (currentRows.length === 0 || baselineRows.length === 0) return null;

  const currentDays = new Set(currentRows.map((r) => r.date)).size;
  const baselineDays = new Set(baselineRows.map((r) => r.date)).size;
  if (currentDays === 0 || baselineDays === 0) return null;

  const sum = (rows: PmaxNetworkRow[]) =>
    rows.reduce(
      (a, r) => ({
        cost: a.cost + r.cost,
        conv: a.conv + r.conversions,
        value: a.value + r.conversionValue,
      }),
      { cost: 0, conv: 0, value: 0 },
    );
  const cur = sum(currentRows);
  const base = sum(baselineRows);

  const cos = (t: { cost: number; value: number }) => (t.value > 0 ? t.cost / t.value : null);
  const roas = (t: { cost: number; value: number }) => (t.cost > 0 ? t.value / t.cost : null);
  const currentCos = cos(cur);
  const baselineCos = cos(base);

  let verdict: PerformanceVerdict;
  if (currentCos === null || baselineCos === null) {
    // No conversion value on one side — say so rather than implying a direction.
    verdict = 'no_conversion_data';
  } else {
    const rel = (currentCos - baselineCos) / baselineCos;
    // COS is cost per unit revenue: higher is worse.
    verdict =
      rel >= PERF_MATERIAL_CHANGE ? 'worse' : rel <= -PERF_MATERIAL_CHANGE ? 'better' : 'stable';
  }

  return {
    windowStart: perfStart,
    windowEnd: perfEnd,
    windowDays: currentDays,
    lagDays: CONVERSION_LAG_DAYS,
    currentCostPerDay: cur.cost / currentDays,
    baselineCostPerDay: base.cost / baselineDays,
    currentConversionsPerDay: cur.conv / currentDays,
    baselineConversionsPerDay: base.conv / baselineDays,
    currentCos,
    baselineCos,
    currentRoas: roas(cur),
    baselineRoas: roas(base),
    verdict,
  };
}

/**
 * Returns a PlatformShiftIssue if the campaign's network mix shifted beyond its spend-tier
 * threshold, otherwise null. `cutoffDate` (YYYY-MM-DD) is the first day of the current window —
 * rows on/after it are the current window, rows before it are the baseline.
 */
export function detectPlatformShift(
  campaignId: string,
  campaignName: string,
  networkRows: PmaxNetworkRow[],
  cutoffDate: string,
  perfWindow?: { start: string; end: string },
): PlatformShiftIssue | null {
  if (networkRows.length === 0) return null;

  // Exclusion: needs enough history for a stable baseline.
  const distinctDays = new Set(networkRows.map((r) => r.date)).size;
  if (distinctDays < MIN_HISTORY_DAYS) return null;

  const totalWindowSpend = networkRows.reduce((s, r) => s + r.cost, 0);
  if (totalWindowSpend < MIN_WINDOW_SPEND) return null;

  const currentRows = networkRows.filter((r) => r.date >= cutoffDate);
  const baselineRows = networkRows.filter((r) => r.date < cutoffDate);

  const cur = sumByNetwork(currentRows);
  const base = sumByNetwork(baselineRows);
  // Need spend in both windows to compare a mix.
  if (cur.total <= 0 || base.total <= 0) return null;

  const avgDailySpend = totalWindowSpend / distinctDays;
  const threshold = tierThreshold(avgDailySpend);

  const networks = new Set<string>([...cur.byNet.keys(), ...base.byNet.keys()]);
  const shifts: NetworkShift[] = [];
  for (const net of networks) {
    const curSpend = cur.byNet.get(net) || 0;
    const baseSpend = base.byNet.get(net) || 0;
    // Ignore trivially small networks so tiny-base noise (e.g. 0.5%→2%) doesn't fire.
    if (Math.max(curSpend, baseSpend) < MIN_NETWORK_SPEND) continue;

    const currentRatio = curSpend / cur.total;
    const baselineRatio = baseSpend / base.total;
    const shift = Math.abs(currentRatio - baselineRatio);
    if (shift < threshold) continue;
    // Dollars-moved gate: the shift must move meaningful daily spend, not just a big % of a tiny
    // budget — this is what suppresses the big-%/small-$ noise.
    const dollarsMoved = shift * avgDailySpend;
    if (dollarsMoved < MIN_DOLLARS_MOVED_PER_DAY) continue;
    shifts.push({ networkType: net, baselineRatio, currentRatio, shift, dollarsMoved });
  }

  if (shifts.length === 0) return null;
  shifts.sort((a, b) => b.shift - a.shift);

  return {
    campaignId,
    campaignName,
    avgDailySpend,
    tierThresholdPp: Math.round(threshold * 100),
    totalWindowSpend,
    currentMix: toMix(cur.total, cur.byNet),
    baselineMix: toMix(base.total, base.byNet),
    shifts,
    performance: perfWindow
      ? computeCampaignPerformance(networkRows, perfWindow.start, perfWindow.end)
      : null,
  };
}
