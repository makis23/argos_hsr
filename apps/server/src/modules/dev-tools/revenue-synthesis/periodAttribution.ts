// apps/server/src/modules/dev-tools/revenue-synthesis/periodAttribution.ts
/** Period attribution — live DB + GA4 spine; optional pilot cache. No DDL. */
import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import { detectRegimeChanges } from './regimeChanges';
import type {
  CausalityTier,
  RankedDriver,
  SynthesisDoseBoardRow,
  SynthesisFilmRow,
  SynthesisPeriodChangeWeek,
  SynthesisPeriodClient,
  SynthesisPeriodFactor,
  SynthesisPeriodHeadline,
  SynthesisStoreVitals,
  SynthesisStoreChange,
  SynthesisPeriodRegression,
  SynthesisPeriodSectionHelp,
  SynthesisPeriodWorkspace,
  SynthesisPeriodAlertRun,
  SynthesisSchemaCaps,
  Ga4ChannelRow,
  WeeklyChannelLogDiff,
  LiveMatrixRow,
} from '@argos/types';
import { fetchPeriodChannelBridge, fetchWeeklyChannelLogDiffs, formatShareLabel } from './ga4PeriodChannels';
import { getCapabilities, getDoseBoard, readLastTimeSeries, synthesisRoot } from './service';
import { fetchPeriodAlertRuns } from './periodAlerts';
import { fetchPeriodAlertEngagements } from './periodAlertEngagement';
import { resolveCampaignId } from './campaignId';
import { isBulkOrAutomatedAdsUser, SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';
import { getSynthesisSchemaCaps } from './schemaCaps';
import { getLivePeriodClient, listLivePeriodClients, loadLiveMatrixRows } from './periodLiveSpine';
import { buildSynthesisNextSteps } from './nextSteps';
import { buildPaidVsStore } from './paidVsStore';
import { buildStoreVitals } from './storeVitals';
import { buildBaselineStability } from './baselineStability';
import { buildCheckPreview } from './checkPreview';
import { buildTrafficQuality } from './trafficQuality';
import { buildHoldoutControllability } from './holdoutControllability';
import { buildStoreChanges, pairWithOurChanges } from './storeChanges';
import { dropTrafficQualityArtefacts } from './storeChangeFilters';
import { buildTestPlan } from './testPlan';
import { log } from '../../../utils/log';

type MatrixRow = LiveMatrixRow & Record<string, unknown>;

function readJson<T>(rel: string): T | null {
  const p = path.join(synthesisRoot(), rel);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
  } catch {
    return null;
  }
}

function round(n: number | null | undefined, d = 2): number | null {
  if (n == null || Number.isNaN(Number(n))) return null;
  const p = 10 ** d;
  return Math.round(Number(n) * p) / p;
}

function lyFromYoy(cur: number | null, yoyPct: number | null): number | null {
  if (cur == null || yoyPct == null) return null;
  const f = 1 + Number(yoyPct) / 100;
  if (f <= 0) return null;
  return Number(cur) / f;
}

function logSafe(x: number | null | undefined): number | null {
  const v = Number(x);
  if (!Number.isFinite(v) || v <= 0) return null;
  return Math.log(v);
}

function logDiff(cur: number | null, ly: number | null): number | null {
  if (cur == null || ly == null || cur <= 0 || ly <= 0) return null;
  return Math.log(cur) - Math.log(ly);
}

function ga4LyFromRow(r: MatrixRow): number | null {
  const rev = r.ga4_revenue as number | null;
  const delta = r.ga4_revenue_delta as number | null;
  if (rev != null && delta != null) return rev - delta;
  return lyFromYoy(rev, r.ga4_revenue_yoy_pct as number | null);
}

function adsLyFromRow(r: MatrixRow): number | null {
  const cv = r.ads_cv as number | null;
  const delta = r.ads_cv_delta as number | null;
  if (cv != null && delta != null) return cv - delta;
  return lyFromYoy(cv, r.ads_cv_yoy_pct as number | null);
}

function mean(arr: number[]): number | null {
  const v = arr.filter((x) => x != null && !Number.isNaN(x));
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function solve(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    }
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    const div = M[col]![col]!;
    if (Math.abs(div) < 1e-12) throw new Error('Singular matrix');
    for (let c = col; c <= n; c++) M[col]![c]! /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  return M.map((row) => row[n]!);
}

function fitOlsSafe(y: number[], X: number[][], coefNames: string[]) {
  try {
    const n = y.length;
    const k = X[0]!.length;
    const XtX = Array.from({ length: k }, () => Array(k).fill(0));
    const Xty = Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < k; a++) {
        Xty[a] += X[i]![a]! * y[i]!;
        for (let b = 0; b < k; b++) XtX[a]![b] += X[i]![a]! * X[i]![b]!;
      }
    }
    const beta = solve(XtX, Xty);
    const ybar = mean(y)!;
    const yhat = X.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));
    const sse = y.reduce((s, yi, i) => s + (yi - yhat[i]!) ** 2, 0);
    const sst = y.reduce((s, yi) => s + (yi - ybar) ** 2, 0);
    const r2 = sst > 0 ? 1 - sse / sst : null;
    return {
      n,
      r2: round(r2, 4),
      coefs: coefNames.map((name, j) => ({ name, beta: round(beta[j]!, 4) })),
    };
  } catch {
    return { n: y.length, r2: null, coefs: [] as { name: string; beta: number | null }[] };
  }
}

interface AdsPeriodMetrics {
  Clicks: number;
  Revenue: number;
  Cost: number;
  Conversions: number;
  COS: number;
  ConversionRate: number;
  AOV: number;
}

function adsWaterfall(thisYear: AdsPeriodMetrics, lastYear: AdsPeriodMetrics) {
  if (!lastYear.Revenue) return null;
  const cosCoef = lastYear.COS > 0 ? thisYear.COS / lastYear.COS : 0;
  const cvrCoef =
    lastYear.ConversionRate > 0 ? thisYear.ConversionRate / lastYear.ConversionRate : 0;
  const aovCoef = lastYear.AOV > 0 ? thisYear.AOV / lastYear.AOV : 0;
  const bidCoef = cosCoef * cvrCoef * aovCoef;
  const expClicks = bidCoef * lastYear.Clicks;
  const clickCoef = expClicks > 0 ? thisYear.Clicks / expClicks : 0;
  const wf1 = clickCoef - 1;
  const wfc2 = clickCoef * cosCoef;
  const wf2 = wfc2 - clickCoef;
  const wfc3 = wfc2 * cvrCoef ** 2;
  const wf3 = wfc3 - wfc2;
  const wfc4 = wfc3 * aovCoef ** 2;
  const wf4 = wfc4 - wfc3;
  const base = lastYear.Revenue;
  const legs = [
    { key: 'pool', name: 'Traffic (clicks)', wf: wf1 },
    { key: 'cos', name: 'Spend efficiency (COS)', wf: wf2 },
    { key: 'cvr', name: 'Conversion rate', wf: wf3 },
    { key: 'aov', name: 'Average order value', wf: wf4 },
  ];
  const totalLog = legs.reduce((s, l) => s + l.wf, 0);
  return {
    legs: legs.map((l) => ({
      ...l,
      dollars: round(base * l.wf, 2)!,
      affectionPct: totalLog !== 0 ? round((100 * l.wf) / totalLog, 1) : null,
    })),
    yoyPct: round((100 * (thisYear.Revenue - base)) / base, 2),
    totalDelta: round(thisYear.Revenue - base, 2),
  };
}

function aggregateAdsTyLy(rows: MatrixRow[]) {
  let tyClicks = 0;
  let tyCv = 0;
  let tyCost = 0;
  let tyConv = 0;
  let lyClicks = 0;
  let lyCv = 0;
  let lyCost = 0;
  let lyConv = 0;
  // Only weeks with a prior-year pair — otherwise YoY compares a full TY sum to a partial LY sum.
  for (const r of rows.filter((w) => w.ads_cv != null && w.ads_clicks != null)) {
    const clicks = Number(r.ads_clicks);
    const cv = Number(r.ads_cv);
    const cost = Number(r.ads_cost ?? 0);
    const cvr = Number(r.ads_cvr ?? 0);
    const lyRev = adsLyFromRow(r);
    const lyCl = lyFromYoy(clicks, r.ads_cv_yoy_pct as number | null);
    const lySp = lyFromYoy(cost, r.ads_cv_yoy_pct as number | null);
    if (lyRev == null || lyCl == null) continue;
    tyClicks += clicks;
    tyCv += cv;
    tyCost += cost;
    tyConv += clicks * cvr;
    lyCv += lyRev;
    lyClicks += lyCl;
    lyCost += lySp ?? 0;
    const lyCvr = lyFromYoy(cvr, r.ads_cv_yoy_pct as number | null) ?? cvr;
    lyConv += lyCl * lyCvr;
  }
  const ty: AdsPeriodMetrics = {
    Clicks: tyClicks,
    Revenue: tyCv,
    Cost: tyCost,
    Conversions: tyConv,
    COS: tyCv > 0 ? tyCost / tyCv : 0,
    ConversionRate: tyClicks > 0 ? tyConv / tyClicks : 0,
    AOV: tyConv > 0 ? tyCv / tyConv : 0,
  };
  const ly: AdsPeriodMetrics = {
    Clicks: lyClicks,
    Revenue: lyCv,
    Cost: lyCost,
    Conversions: lyConv,
    COS: lyCv > 0 ? lyCost / lyCv : 0,
    ConversionRate: lyClicks > 0 ? lyConv / lyClicks : 0,
    AOV: lyConv > 0 ? lyCv / lyConv : 0,
  };
  return { ty, ly };
}

export async function listPeriodClients(): Promise<SynthesisPeriodClient[]> {
  return listLivePeriodClients();
}

async function loadMatrixRows(websiteId: number, from: string, to: string): Promise<MatrixRow[]> {
  return loadLiveMatrixRows(websiteId, from, to);
}

function buildHeadline(
  rows: MatrixRow[],
  liveGa4?: {
    tyRevenue: number;
    lyRevenue: number;
    deltaUsd: number;
    yoyPct: number | null;
  } | null,
  vitals?: SynthesisStoreVitals | null,
): SynthesisPeriodHeadline {
  const from = String(rows[0]?.week_start ?? '');
  const to = String(rows[rows.length - 1]?.week_start ?? '');
  let ga4Ty = 0;
  let ga4Ly = 0;
  let ga4N = 0;
  for (const r of rows) {
    if (r.ga4_revenue == null) continue;
    ga4N += 1;
    ga4Ty += Number(r.ga4_revenue);
    const ly = ga4LyFromRow(r);
    if (ly != null) ga4Ly += ly;
  }
  const { ty, ly } = aggregateAdsTyLy(rows);
  const matrixGa4Delta = ga4Ly > 0 ? ga4Ty - ga4Ly : null;
  const matrixGa4Yoy = ga4Ly > 0 ? round((100 * (ga4Ty - ga4Ly)) / ga4Ly, 2) : null;

  const ga4Delta = liveGa4?.deltaUsd ?? matrixGa4Delta;
  const ga4Yoy = liveGa4?.yoyPct ?? matrixGa4Yoy;
  const ga4TyOut = liveGa4?.tyRevenue ?? (ga4N > 0 ? ga4Ty : null);
  const ga4LyOut = liveGa4?.lyRevenue ?? (ga4N > 0 ? ga4Ly : null);
  const adsYoy = ly.Revenue > 0 ? round((100 * (ty.Revenue - ly.Revenue)) / ly.Revenue, 2) : null;

  let mismatchNote: string | null = null;
  if (ga4Yoy != null && adsYoy != null) {
    if (ga4Yoy < -3 && adsYoy > 3) {
      mismatchNote =
        'Store is down while Ads CV is up — the gap is mostly outside Ads. Use the channel table.';
    } else if (ga4Yoy > 3 && adsYoy < -3) {
      mismatchNote = 'Store is up but Ads CV is down — possible non-Ads lift or attribution mix.';
    }
  }

  return {
    window: { from, to, nWeeks: rows.length },
    ga4:
      ga4TyOut != null && ga4LyOut != null && ga4Delta != null
        ? {
            tyRevenue: round(ga4TyOut, 2)!,
            lyRevenue: round(ga4LyOut, 2)!,
            deltaUsd: round(ga4Delta, 2)!,
            yoyPct: ga4Yoy,
          }
        : null,
    ads:
      ty.Revenue > 0
        ? {
            tyConversionValue: round(ty.Revenue, 2)!,
            lyConversionValue: round(ly.Revenue, 2)!,
            yoyPct: adsYoy,
            tyClicks: ty.Clicks,
            lyClicks: round(ly.Clicks, 0)!,
            tyCosPct: round(ty.COS * 100, 2),
            lyCosPct: round(ly.COS * 100, 2),
          }
        : null,
    mismatchNote,
    vitals: vitals ?? null,
  };
}

function buildAdsFactors(rows: MatrixRow[]): SynthesisPeriodFactor[] {
  const { ty, ly } = aggregateAdsTyLy(rows);
  const wf = adsWaterfall(ty, ly);
  if (!wf) return [];
  return wf.legs.map((l) => ({
    factor: l.name,
    layer: 'ads' as const,
    shareOfChangePct: l.affectionPct,
    dollarsVsLy: l.dollars,
    yoyPct: null,
    tier: 'D' as CausalityTier,
    note: 'Google Ads reporting campaigns only. This is not the full GA4 store total.',
  }));
}

function r2ToMatchPct(r2: number | null | undefined): number | null {
  if (r2 == null || Number.isNaN(r2)) return null;
  return round(Math.max(0, Math.min(1, r2)) * 100, 0);
}

function computeChannelMatchPct(
  rows: MatrixRow[],
  weeklyChannels: WeeklyChannelLogDiff[],
): { pct: number | null; nWeeks: number } {
  const wcMap = new Map(weeklyChannels.map((w) => [w.week, w]));
  const complete = rows
    .filter((r) => r.ads_cv != null)
    .map((r) => {
      const week = String(r.week_start);
      const wc = wcMap.get(week);
      const ga4FromLive = wc?.ga4SitewideLogdiff ?? null;
      const ga4FromMatrix = logDiff(Number(r.ga4_revenue), ga4LyFromRow(r));
      return {
        ga4: ga4FromLive ?? ga4FromMatrix,
        ads: logDiff(Number(r.ads_cv), adsLyFromRow(r)),
        ps: wc?.chPaidSearchLogdiff ?? null,
        dir: wc?.chDirectLogdiff ?? null,
      };
    })
    .filter((r) => r.ga4 != null && r.ads != null && r.ps != null && r.dir != null);
  if (complete.length < 6) return { pct: null, nWeeks: complete.length };
  const y = complete.map((r) => r.ga4!);
  const m = fitOlsSafe(
    y,
    complete.map((r) => [1, r.ads!, r.ps!, r.dir!]),
    ['intercept', 'ads', 'paid_search', 'direct'],
  );
  return { pct: r2ToMatchPct(m.r2), nWeeks: complete.length };
}

function computeAdsOnlyMatchPct(
  rows: MatrixRow[],
  weeklyChannels: WeeklyChannelLogDiff[],
): { pct: number | null; nWeeks: number } {
  const wcMap = new Map(weeklyChannels.map((w) => [w.week, w]));
  const complete = rows
    .filter((r) => r.ads_cv != null)
    .map((r) => {
      const week = String(r.week_start);
      const wc = wcMap.get(week);
      const ga4FromLive = wc?.ga4SitewideLogdiff ?? null;
      const ga4FromMatrix = logDiff(Number(r.ga4_revenue), ga4LyFromRow(r));
      return {
        ga4: ga4FromLive ?? ga4FromMatrix,
        ads: logDiff(Number(r.ads_cv), adsLyFromRow(r)),
      };
    })
    .filter((r) => r.ga4 != null && r.ads != null);
  if (complete.length < 6) return { pct: null, nWeeks: complete.length };
  const y = complete.map((r) => r.ga4!);
  const m = fitOlsSafe(
    y,
    complete.map((r) => [1, r.ads!]),
    ['intercept', 'ads_logdiff'],
  );
  return { pct: r2ToMatchPct(m.r2), nWeeks: complete.length };
}

function interpretAdsYoYMatch(pct: number | null): string {
  if (pct == null) return 'Not enough shared weeks to compare.';
  if (pct < 25) {
    return 'Ads reporting and store revenue usually do not move together week to week. The store gap is mostly outside Ads (organic, email, direct, promos).';
  }
  if (pct < 50) {
    return 'Ads reporting only partly lines up with the store week to week. Use the channel table before changing spend.';
  }
  return 'Ads reporting and store revenue often move together week to week. That does not prove Ads caused the change.';
}

function interpretChannelYoYMatch(pct: number | null, unexplained: number | null): string {
  if (pct == null) return 'Not enough weeks to compare Paid Search and Direct.';
  const tail =
    unexplained != null && unexplained > 0
      ? ` About ${unexplained}% of the week-to-week bounce is still elsewhere (other channels or noise).`
      : '';
  if (pct >= 55) {
    return `When we include Paid Search and Direct, the weekly pattern lines up more closely.${tail} The dollar table above is still the main full-year story.`;
  }
  if (pct >= 35) {
    return `Paid Search and Direct help explain some of the weekly pattern.${tail}`;
  }
  return `Even with Paid Search and Direct, the weekly pattern is mostly elsewhere.${tail}`;
}

function interpretSeasonalSizeMatch(pct: number | null): string {
  if (pct == null) return 'Not enough weeks to score.';
  return 'Both systems follow big vs small calendar weeks. Ignore for “winning vs losing vs last year” — a site can be down YoY while this stays high.';
}

function buildRegressionVerdict(
  yoyAdsMatchPct: number | null,
  channelMatchPct: number | null,
  regressionWeeks: number,
): string {
  if (yoyAdsMatchPct == null) {
    return 'Not enough shared weeks yet to compare Ads with the store.';
  }
  if (yoyAdsMatchPct < 25 && channelMatchPct != null && channelMatchPct >= 55) {
    return `Ads alone does not track this store (${yoyAdsMatchPct}% over ${regressionWeeks} weeks) — Paid Search and Direct matter more (${channelMatchPct}%). Use the channel table.`;
  }
  if (yoyAdsMatchPct < 25) {
    return `Ads does not track this store week to week (${yoyAdsMatchPct}% over ${regressionWeeks} weeks). Treat the store gap as mostly outside Ads.`;
  }
  if (channelMatchPct != null && channelMatchPct > yoyAdsMatchPct + 15) {
    return `Prefer the channel table for the store story — Ads ${yoyAdsMatchPct}%, with Paid Search + Direct ${channelMatchPct}% (${regressionWeeks} weeks).`;
  }
  if (yoyAdsMatchPct < 40) {
    return `Ads only partly lines up with the store (${yoyAdsMatchPct}% over ${regressionWeeks} weeks). Prefer the channel table.`;
  }
  return `Ads belongs in this story (${yoyAdsMatchPct}% match over ${regressionWeeks} weeks).`;
}

function buildRegression(
  rows: MatrixRow[],
  channelMatch: { pct: number | null; nWeeks: number },
  adsOnlyMatch: { pct: number | null; nWeeks: number },
  ga4WeeklySource: 'live_ga4' | 'ga4_daily_cache' | 'matrix_cache' | 'mixed',
): SynthesisPeriodRegression {
  const channelMatchPct = channelMatch.pct;
  const yoyAdsMatchPct = adsOnlyMatch.pct;
  const regressionWeeks = adsOnlyMatch.nWeeks;
  const channelRegressionWeeks = channelMatch.nWeeks;

  const levelsData = rows
    .filter((r) => r.ga4_revenue != null && r.ads_cv != null && r.ads_clicks != null)
    .map((r) => ({
      y: logSafe(Number(r.ga4_revenue)),
      x_cv: logSafe(Number(r.ads_cv)),
      x_clicks: logSafe(Number(r.ads_clicks)),
      x_cvr: logSafe(Number(r.ads_cvr)),
    }))
    .filter((d) => d.y != null && d.x_cv != null && d.x_clicks != null);

  let levelsMatchPct: number | null = null;
  if (levelsData.length >= 6) {
    const y = levelsData.map((d) => d.y!);
    const m = fitOlsSafe(
      y,
      levelsData.map((d) => [1, d.x_cv!, d.x_clicks!, d.x_cvr ?? 0]),
      ['intercept', 'log_ads_cv', 'log_clicks', 'log_cvr'],
    );
    levelsMatchPct = r2ToMatchPct(m.r2);
  }

  const bestYoy = channelMatchPct ?? yoyAdsMatchPct;
  const unexplained = bestYoy != null ? round(100 - bestYoy, 0) : null;
  const ga4SourceNote =
    ga4WeeklySource === 'live_ga4'
      ? 'live GA4'
      : ga4WeeklySource === 'ga4_daily_cache'
        ? 'ga4_website_daily cache'
        : ga4WeeklySource === 'mixed'
          ? 'live GA4 where available (matrix fallback)'
          : 'cached matrix GA4';

  const verdict = buildRegressionVerdict(yoyAdsMatchPct, channelMatchPct, regressionWeeks);

  const cards: SynthesisPeriodRegression['cards'] = {
    adsTracksStoreYoY: {
      title: 'Recap Ads vs store (start here)',
      question:
        'Each week vs last year: when total store revenue was up or down, did recap Ads conversion value move the same way?',
      matchPct: yoyAdsMatchPct,
      interpretation: interpretAdsYoYMatch(yoyAdsMatchPct),
      emphasis: 'primary',
    },
    withGa4Channels: {
      title: 'Adds GA4 Paid Search + Direct',
      question:
        'Same weekly vs-last-year test, but also includes GA4 Paid Search and Direct channel moves (plus recap Ads).',
      matchPct: channelMatchPct,
      interpretation: interpretChannelYoYMatch(channelMatchPct, unexplained),
      emphasis: 'secondary',
    },
    seasonalSize: {
      title: 'Big weeks vs small weeks (background)',
      question:
        'Ignore for diagnosis. Do big calendar weeks look big in both GA4 and Ads, and slow weeks look small?',
      matchPct: levelsMatchPct,
      interpretation: interpretSeasonalSizeMatch(levelsMatchPct),
      emphasis: 'background',
    },
  };

  let read: string;
  if (yoyAdsMatchPct == null) {
    read =
      'We do not have enough weeks with both GA4 and recap Ads to compare week-by-week movement.';
  } else {
    read = `${verdict} Scores use ${regressionWeeks} weeks (${ga4SourceNote} + recap Ads${
      channelMatchPct != null ? `; channel model uses ${channelRegressionWeeks} weeks` : ''
    }). Each % is how much of the weekly up/down pattern is explained.`;
  }

  return {
    nWeeks: regressionWeeks,
    levelsMatchPct,
    yoyAdsMatchPct,
    yoyChannelsMatchPct: channelMatchPct,
    unexplainedPct: unexplained,
    verdict,
    cards,
    read,
  };
}

function readPilotCache(websiteId: number) {
  const dir = path.join(synthesisRoot(), 'period_pilot', `site_${websiteId}`);
  const ch5 = path.join(dir, 'step5_ga4_channels.json');
  const ch6 = path.join(dir, 'step6_analyst_changes.json');
  const step5 = fs.existsSync(ch5) ? JSON.parse(fs.readFileSync(ch5, 'utf8')) : null;
  const step6 = fs.existsSync(ch6) ? JSON.parse(fs.readFileSync(ch6, 'utf8')) : null;
  return { step5, step6 };
}

function buildGa4ChannelFactors(channels: Ga4ChannelRow[]): SynthesisPeriodFactor[] {
  // Prefer largest |$| moves so expanded leftovers (Organic Social, Affiliates, …) rank correctly.
  return [...channels]
    .sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd))
    .slice(0, 10)
    .map((c) => ({
      factor: c.channel,
      layer: 'ga4_channel' as const,
      shareOfChangePct: c.shareOfGapPct,
      dollarsVsLy: c.deltaUsd,
      yoyPct: c.yoyPct,
      tier: 'C' as CausalityTier,
      shareGapRole: c.shareGapRole,
      note: [
        formatShareOfChangePct(c.shareOfGapPct, c.shareGapRole),
        'GA4 purchase revenue vs same calendar weeks last year.',
      ]
        .filter(Boolean)
        .join(' · '),
    }));
}

function formatShareOfChangePct(
  pct: number | null | undefined,
  role?: 'driver' | 'offset' | 'lift' | 'drag' | 'movement' | null,
): string | null {
  if (pct == null || Number.isNaN(pct)) return null;
  if (role === 'driver') return `${pct}% of decline`;
  if (role === 'offset') return `${pct}% offset`;
  if (role === 'lift') return `${pct}% of growth`;
  if (role === 'drag') return `${pct}% drag`;
  if (role === 'movement') return `${pct}% of all movement`;
  return `${pct}% of total change`;
}

function formatDriverUsd(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
}

function channelDriverMagnitude(ch: SynthesisPeriodFactor, shareText: string | null): string {
  const parts: string[] = [];
  if (ch.dollarsVsLy != null) parts.push(`${formatDriverUsd(ch.dollarsVsLy)} vs last year`);
  if (shareText) parts.push(shareText);
  else if (ch.yoyPct != null) parts.push(`${ch.yoyPct >= 0 ? '+' : ''}${ch.yoyPct}% YoY`);
  return parts.join(' · ') || '—';
}

function channelFocusAction(factor: string, role: 'hurt' | 'offset' | 'lift'): string {
  const name = factor.replace(/\s*·.*$/, '').trim();
  if (role === 'offset') {
    if (/paid search|paid shopping|cross-network|pmax/i.test(name)) {
      return `${name} held up — don’t cut spend here to fix a store gap led elsewhere.`;
    }
    return `${name} helped offset the decline — keep it in the story; it isn’t the hole.`;
  }
  if (/organic search/i.test(name)) {
    return 'Start with organic: SEO, landing pages, and promos — not a blanket Ads spend cut.';
  }
  if (/organic social/i.test(name)) {
    return 'Organic Social is soft — check social posts, landing pages, and tagging (not Google Ads spend).';
  }
  if (/paid social/i.test(name)) {
    return 'Paid Social is soft — review Meta/TikTok (etc.) separately from Google Ads.';
  }
  if (/affiliat/i.test(name)) {
    return 'Affiliates are soft — review partner mix and commission/tracking before Ads cuts.';
  }
  if (/display/i.test(name)) {
    return 'Display is soft — check Display/DV360 (or misc display) apart from Search/Shopping.';
  }
  if (/unassigned/i.test(name)) {
    return 'Unassigned traffic is soft — fix UTMs / (not set) tagging so revenue is attributed correctly.';
  }
  if (/email/i.test(name)) {
    return 'Review email campaigns, timing, and offers.';
  }
  if (/direct/i.test(name)) {
    return 'Review direct traffic (brand, bookmarks, untagged links).';
  }
  if (/paid search/i.test(name)) {
    return 'Check Paid Search efficiency on its own — sitewide revenue may still be driven elsewhere.';
  }
  if (/organic shopping/i.test(name)) {
    return 'Organic Shopping is soft — open source / medium (often Shopify or free listings, not Ads spend).';
  }
  if (/paid shopping/i.test(name)) {
    return 'Paid Shopping is soft — check feed, product coverage, and Shopping campaigns before a sitewide cut.';
  }
  if (/cross-network|pmax/i.test(name)) {
    return 'Cross-network (PMax) is soft — audit PMax efficiency; do not cut Search to fund a guess.';
  }
  return `Look at ${name} before changing total Ads spend.`;
}

function buildRankedDrivers(
  period: SynthesisPeriodHeadline,
  _adsFactors: SynthesisPeriodFactor[],
  ga4Factors: SynthesisPeriodFactor[],
  _regression: SynthesisPeriodRegression,
): RankedDriver[] {
  const drivers: RankedDriver[] = [];
  const ga4Up = (period.ga4?.yoyPct ?? 0) > 5;
  const ga4Down = (period.ga4?.yoyPct ?? 0) < -3;
  const totalGa4Delta = Math.abs(period.ga4?.deltaUsd ?? 0);
  const materialHurtUsd = Math.max(75_000, totalGa4Delta * 0.1);

  const helpChannels = ga4Factors
    .filter((f) => (f.dollarsVsLy ?? 0) > 0)
    .sort((a, b) => (b.dollarsVsLy ?? 0) - (a.dollarsVsLy ?? 0));
  const hurtChannels = ga4Factors
    .filter((f) => (f.dollarsVsLy ?? 0) < 0)
    .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0));

  if (ga4Up) {
    for (const [i, ch] of helpChannels.slice(0, 3).entries()) {
      const share = formatShareOfChangePct(ch.shareOfChangePct, ch.shareGapRole);
      drivers.push({
        rank: drivers.length + 1,
        factor: ch.factor,
        plainRole: i === 0 ? 'Top lift' : 'Also helped',
        magnitude: channelDriverMagnitude(ch, share),
        magnitudeUsdApprox: ch.dollarsVsLy,
        magnitudePct: ch.yoyPct,
        statGate: 'GA4 channel',
        gatePass: true,
        causalityTier: 'C',
        week: null,
        evidence: [],
        action: `Keep ${ch.factor} healthy — it carried growth this period.`,
        play: 'WATCH',
      });
    }
    for (const ch of hurtChannels
      .filter((c) => Math.abs(c.dollarsVsLy ?? 0) >= materialHurtUsd)
      .slice(0, 1)) {
      const share = formatShareOfChangePct(ch.shareOfChangePct, ch.shareGapRole);
      drivers.push({
        rank: drivers.length + 1,
        factor: ch.factor,
        plainRole: 'Watch',
        magnitude: channelDriverMagnitude(ch, share),
        magnitudeUsdApprox: ch.dollarsVsLy,
        magnitudePct: ch.yoyPct,
        statGate: 'GA4 channel',
        gatePass: true,
        causalityTier: 'C',
        week: null,
        evidence: [],
        action: `${ch.factor} dipped but the store still grew — check mix before cutting spend elsewhere.`,
        play: 'WATCH',
      });
    }
  } else if (ga4Down) {
    for (const [i, ch] of hurtChannels.slice(0, 2).entries()) {
      const share = formatShareOfChangePct(ch.shareOfChangePct, ch.shareGapRole);
      drivers.push({
        rank: drivers.length + 1,
        factor: ch.factor,
        plainRole: i === 0 ? 'Start here' : 'Also down',
        magnitude: channelDriverMagnitude(ch, share),
        magnitudeUsdApprox: ch.dollarsVsLy,
        magnitudePct: ch.yoyPct,
        statGate: 'GA4 channel',
        gatePass: true,
        causalityTier: 'C',
        week: null,
        evidence: [],
        action: channelFocusAction(ch.factor, 'hurt'),
        play: /paid search|paid shopping|cross-network/i.test(ch.factor) ? 'IMPROVE' : 'TEST',
      });
    }
    const offsets = ga4Factors
      .filter((f) => f.shareGapRole === 'offset')
      .sort((a, b) => (b.dollarsVsLy ?? 0) - (a.dollarsVsLy ?? 0));
    if (offsets[0]) {
      const ch = offsets[0];
      const share = formatShareOfChangePct(ch.shareOfChangePct, ch.shareGapRole);
      drivers.push({
        rank: drivers.length + 1,
        factor: ch.factor,
        plainRole: 'Hold steady',
        magnitude: channelDriverMagnitude(ch, share),
        magnitudeUsdApprox: ch.dollarsVsLy,
        magnitudePct: ch.yoyPct,
        statGate: 'GA4 channel',
        gatePass: true,
        causalityTier: 'C',
        week: null,
        evidence: [],
        action: channelFocusAction(ch.factor, 'offset'),
        play: 'WATCH',
      });
    }
  }

  return drivers.slice(0, 4);
}

function buildFirstMove(
  period: SynthesisPeriodHeadline,
  ga4Factors: SynthesisPeriodFactor[],
  adsFactors: SynthesisPeriodFactor[],
  dose: SynthesisDoseBoardRow | null,
): { firstMove: string; guardrail: string | null } {
  const ga4Up = (period.ga4?.yoyPct ?? 0) > 5;

  if (ga4Up) {
    const topHelp = ga4Factors
      .filter((f) => (f.dollarsVsLy ?? 0) > 0)
      .sort((a, b) => (b.dollarsVsLy ?? 0) - (a.dollarsVsLy ?? 0));
    const summary = topHelp
      .slice(0, 3)
      .map((ch) => {
        const share = formatShareOfChangePct(ch.shareOfChangePct, ch.shareGapRole);
        return `${ch.factor} ${formatDriverUsd(ch.dollarsVsLy)}${share ? ` · ${share}` : ''}`;
      })
      .join('; ');
    const hurtAds = adsFactors
      .filter((f) => (f.dollarsVsLy ?? 0) < 0)
      .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0))[0];
    return {
      firstMove: summary
        ? `Store revenue is up. Main lifts: ${summary}.${
            hurtAds
              ? ` If you tune Ads, watch ${hurtAds.factor.toLowerCase()} — it lagged in reporting.`
              : ''
          }`
        : 'Store revenue is up vs last year. Hold spend steady unless COS is off target.',
      guardrail:
        'Do not cut Ads spend while sitewide GA4 is growing unless COS is clearly over target.',
    };
  }

  if (period.mismatchNote) {
    const hurtCh = ga4Factors
      .filter((f) => (f.dollarsVsLy ?? 0) < 0)
      .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0))[0];
    const guardrail = 'Don’t cut Ads when Ads CV is flat or up.';
    if (hurtCh?.factor === 'Paid Search') {
      return {
        firstMove: 'Paid Search is soft — audit mix/CVR before any spend cut.',
        guardrail,
      };
    }
    return {
      firstMove: hurtCh
        ? `${hurtCh.factor} is the largest soft channel — open source / medium before blaming Ads.`
        : 'Map channels vs Ads — the store gap is mostly outside Ads CV.',
      guardrail,
    };
  }
  const hurtAds = adsFactors
    .filter((f) => (f.dollarsVsLy ?? 0) < 0)
    .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0))[0];
  if (hurtAds) {
    return {
      firstMove: dose?.safeDose || `Focus Ads ${hurtAds.factor.toLowerCase()} for this period.`,
      guardrail: dose?.guardrail || null,
    };
  }
  return {
    firstMove: 'Review GA4 channels and Ads efficiency together before changing spend.',
    guardrail: dose?.guardrail || null,
  };
}

function buildFactorsHelp(
  period: SynthesisPeriodHeadline,
  ga4Channels: { shareOfGapPct: number | null; shareGapRole: string | null }[],
  adsFactors: SynthesisPeriodFactor[],
): { factorsGa4: string; factorsAds: string } {
  const netUsd = period.ga4?.deltaUsd ?? 0;
  const netLabel = formatDriverUsd(netUsd);
  const declined = netUsd < 0;
  const grew = netUsd > 0;

  const hurts = ga4Channels.filter((c) => c.shareGapRole === 'driver' || c.shareGapRole === 'drag');
  const helps = ga4Channels.filter((c) => c.shareGapRole === 'offset' || c.shareGapRole === 'lift');
  const hurtPctSum = round(
    hurts.reduce((s, c) => s + (c.shareOfGapPct ?? 0), 0),
    0,
  );
  const helpPctSum = round(
    helps.reduce((s, c) => s + (c.shareOfGapPct ?? 0), 0),
    0,
  );

  let factorsGa4: string;
  if (declined) {
    factorsGa4 = `Net store gap: ${netLabel} vs last year. Each "% of decline" compares that channel's dollar loss to that single net gap. Several channels shrank at once, so hurt rows can add to about ${hurtPctSum}% — that is normal, not a math error. "Offset" rows are channels that grew and partly closed the gap (about ${helpPctSum}% combined). Do not add every row expecting 100%.`;
  } else if (grew) {
    factorsGa4 = `Net store gain: ${netLabel} vs last year. "% of growth" and "% drag" rows are each measured against that net gain — they are not slices of one pie that must total 100%.`;
  } else {
    factorsGa4 =
      "Each share compares a channel's dollar change to the net store gap vs last year. Rows do not need to add to 100%.";
  }

  const adsYoy = period.ads?.yoyPct;
  const shareSum = round(
    adsFactors.reduce((s, f) => s + (f.shareOfChangePct ?? f.affectionPct ?? 0), 0),
    0,
  );

  let factorsAds =
    'Google Ads reporting only — not GA4 store revenue. No share column until waterfall legs are available.';
  if (adsFactors.length) {
    factorsAds = `Splits the change in reporting conversion value${
      adsYoy != null ? ` (${adsYoy >= 0 ? '+' : ''}${adsYoy}% vs LY)` : ''
    } into four levers. The four shares add to about ${shareSum}% of this waterfall decomposition. Negative dollars = that lever pulled CV down; positive = pushed CV up. This is Ads efficiency math — not the store revenue table above.`;
  }

  return { factorsGa4, factorsAds };
}

function buildSectionHelp(opts: {
  nWeeks: number;
  weeksWithGa4Matrix: number;
  weeksWithAds: number;
  ga4HeadlineSource: 'live_ga4' | 'ga4_daily_cache' | 'matrix_cache' | 'none';
}): SynthesisPeriodSectionHelp {
  const windowLabel =
    opts.nWeeks >= 48
      ? `About one year (${opts.nWeeks} Sunday weeks).`
      : `${opts.nWeeks} Sunday weeks in the panel window.`;

  let dataCoverage = `${windowLabel} Google Ads edit history only goes back to early 2026 — weeks before that have no change log.`;
  if (opts.ga4HeadlineSource === 'live_ga4') {
    dataCoverage += ' Store revenue headline and channels use live GA4 for the full window.';
  } else if (opts.ga4HeadlineSource === 'ga4_daily_cache') {
    dataCoverage +=
      ' Store revenue headline and channels use ga4_website_daily cache (live GA4 only if coverage is thin).';
  } else if (opts.weeksWithGa4Matrix > 0) {
    dataCoverage += ` Store revenue headline uses cached GA4 on ${opts.weeksWithGa4Matrix} of ${opts.nWeeks} weeks only — reopen after a matrix refresh or wait for live GA4.`;
  }
  if (opts.weeksWithAds < opts.nWeeks * 0.5) {
    dataCoverage += ' Weekly recap Ads data is sparse — efficiency reads are noisy.';
  }

  return {
    headline:
      'Total store revenue from GA4 vs the same calendar weeks last year, next to Google Ads reporting conversion value for the same window.',
    dataCoverage,
    firstMove:
      'One bounded next step based on whether revenue is up or down and where GA4 vs Ads disagree. Not a full strategy.',
    factors:
      'Two different tables: GA4 = where store revenue landed by channel. Ads = how reporting conversion value moved through SEM levers. Read the note under each table — shares work differently.',
    factorsGa4:
      'Each share compares a channel to the net store gap vs last year. Hurt and offset rows are listed separately; they do not add to 100%.',
    factorsAds:
      'Waterfall shares for reporting conversion value only. Four levers should add to about 100% of the Ads CV decomposition.',
    regression:
      'Three scores ask whether weekly store moves line up with Ads data. Read the bold takeaway first, then the “start here” card. Percent = how much of the weekly up/down pattern is explained.',
    rankedDrivers:
      'A short action list from the channel table above — where we would start the conversation.',
    changes:
      'When people changed budgets, status, or target ROAS in Google Ads (Bulk Actions / Recommendations Auto-Apply excluded). Use with Compare edited vs left alone.',
    alerts:
      'When Argos performance alerts ran for this site in the period. Rows matched on job_execution_logs.website_id when set; otherwise from summary_json per site.',
  };
}

async function fetchChangeWeeks(
  websiteId: number,
  from: string,
  toExclusive: string,
  caps: SynthesisSchemaCaps,
): Promise<{
  weeks: SynthesisPeriodChangeWeek[];
  topDays: { day: string; score: number }[];
  historyFrom: string | null;
  historyTo: string | null;
}> {
  const connection = await argosPool.getConnection();
  try {
    const [[bounds]] = await connection.execute<RowDataPacket[]>(
      `SELECT MIN(DATE(change_date_time)) AS min_d, MAX(DATE(change_date_time)) AS max_d
       FROM google_ads_change_history WHERE website_id = ?`,
      [websiteId],
    );
    const campaignSelect = caps.changeHistoryCampaignId ? ', campaign_id' : '';
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(
          DATE_SUB(DATE(change_date_time), INTERVAL DAYOFWEEK(change_date_time)-1 DAY),
          '%Y-%m-%d') AS week_start,
          change_description, DATE(change_date_time) AS change_day, user_email,
          resource_type, resource_id, resource_name${campaignSelect}
       FROM google_ads_change_history
       WHERE website_id = ? AND change_date_time >= ? AND change_date_time < ?
         AND (
           change_description LIKE 'Budget changed%'
           OR change_description LIKE 'Status changed%'
           OR change_description LIKE 'Target ROAS changed%'
           OR change_description LIKE 'CPC bid changed%'
         )
         ${SQL_AND_NOT_BULK_ADS_USER}
       ORDER BY change_date_time`,
      [websiteId, from, toExclusive],
    );
    const byWeek = new Map<string, SynthesisPeriodChangeWeek & { _campaigns: Set<string> }>();
    for (const r of rows) {
      if (isBulkOrAutomatedAdsUser(r.user_email as string | null)) continue;
      const w = String(r.week_start).slice(0, 10);
      if (!byWeek.has(w)) {
        byWeek.set(w, {
          week: w,
          signalCount: 0,
          budget: 0,
          status: 0,
          troas: 0,
          distinctCampaigns: 0,
          samples: [],
          _campaigns: new Set(),
        });
      }
      const bucket = byWeek.get(w)!;
      bucket.signalCount += 1;
      const d = String(r.change_description || '');
      const cid = resolveCampaignId(r);
      if (cid) bucket._campaigns.add(cid);
      if (/^Budget changed/i.test(d)) bucket.budget += 1;
      else if (/^Status changed/i.test(d)) bucket.status += 1;
      else if (/^Target ROAS changed/i.test(d)) bucket.troas += 1;
      if (bucket.samples.length < 2) {
        const day =
          r.change_day instanceof Date
            ? r.change_day.toISOString().slice(0, 10)
            : String(r.change_day).slice(0, 10);
        bucket.samples.push({
          day,
          desc: String(d).slice(0, 100),
          who: (r.user_email as string | null) ?? null,
          campaignId: cid,
        });
      }
    }
    const weeks = [...byWeek.values()]
      .map(({ _campaigns, ...rest }) => ({
        ...rest,
        distinctCampaigns: _campaigns.size,
      }))
      .sort((a, b) => b.signalCount - a.signalCount)
      .slice(0, 10);
    // Same Sunday week starts as the "Busy Ads edit weeks" table (top 3 by edit count).
    const topDays = weeks.slice(0, 3).map((w) => ({
      day: w.week,
      score: w.signalCount,
    }));
    return {
      weeks,
      topDays,
      historyFrom: bounds?.min_d ? String(bounds.min_d).slice(0, 10) : null,
      historyTo: bounds?.max_d ? String(bounds.max_d).slice(0, 10) : null,
    };
  } finally {
    connection.release();
  }
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function fetchFilm(
  websiteId: number,
  from: string,
  to: string,
  caps: SynthesisSchemaCaps,
): Promise<SynthesisFilmRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const campaignSelect = caps.changeHistoryCampaignId ? ', campaign_id' : '';
    const nameSelect = caps.changeHistoryCampaignName ? ', campaign_name' : '';
    const channelSelect = caps.changeHistoryChannelType ? ', channel_type' : '';
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT change_date_time, resource_type, operation_type, resource_name, resource_id,
              change_description, user_email, old_value, new_value${campaignSelect}${nameSelect}${channelSelect}
       FROM google_ads_change_history
       WHERE website_id = ? AND DATE(change_date_time) >= ? AND DATE(change_date_time) <= ?
         AND operation_type = 'UPDATE'
         ${SQL_AND_NOT_BULK_ADS_USER}
       ORDER BY change_date_time DESC LIMIT 30`,
      [websiteId, from, to],
    );
    return (rows || [])
      .filter((r) => !isBulkOrAutomatedAdsUser(r.user_email as string | null))
      .map((r) => ({
        changeDateTime: String(r.change_date_time ?? ''),
        resourceType: String(r.resource_type ?? ''),
        operationType: String(r.operation_type ?? ''),
        resourceName: (r.resource_name as string | null) ?? null,
        resourceId: (r.resource_id as string | null) ?? null,
        campaignId: resolveCampaignId(r),
        campaignName: caps.changeHistoryCampaignName
          ? ((r.campaign_name as string | null) ?? null)
          : null,
        channelType: caps.changeHistoryChannelType
          ? ((r.channel_type as string | null) ?? null)
          : null,
        changeDescription: (r.change_description as string | null) ?? null,
        userEmail: (r.user_email as string | null) ?? null,
        oldValue: (r.old_value as string | null) ?? null,
        newValue: (r.new_value as string | null) ?? null,
      }));
  } finally {
    connection.release();
  }
}

function buildAlertChangeCampaignOverlap(
  alertRuns: SynthesisPeriodAlertRun[],
  film: SynthesisFilmRow[],
): string[] {
  const alertIds = new Set<string>();
  for (const run of alertRuns) {
    for (const r of run.results) {
      if (r.campaignId) alertIds.add(String(r.campaignId));
    }
  }
  const changeIds = new Set<string>();
  for (const row of film) {
    if (row.campaignId) changeIds.add(row.campaignId);
  }
  return [...alertIds].filter((id) => changeIds.has(id)).sort();
}

export async function getPeriodWorkspace(
  websiteId: number,
  window?: { from?: string; to?: string },
): Promise<SynthesisPeriodWorkspace | null> {
  const client = await getLivePeriodClient(websiteId);
  if (!client) return null;

  const schemaCaps = await getSynthesisSchemaCaps();

  const from = window?.from || client.defaultWindow.from;
  const to = window?.to || client.defaultWindow.to;
  const rows = await loadMatrixRows(websiteId, from, to);
  if (!rows.length) return null;

  const weeksWithGa4Matrix = rows.filter((r) => r.ga4_revenue != null).length;
  const weeksWithAds = rows.filter((r) => r.ads_cv != null).length;

  let ga4ChannelSource: SynthesisPeriodWorkspace['dataCoverage']['ga4ChannelSource'] =
    'unavailable';
  let ga4HeadlineSource: 'live_ga4' | 'ga4_daily_cache' | 'matrix_cache' | 'none' =
    weeksWithGa4Matrix > 0 ? 'matrix_cache' : 'none';
  let liveGa4Headline: {
    tyRevenue: number;
    lyRevenue: number;
    deltaUsd: number;
    yoyPct: number | null;
  } | null = null;

  let ga4Channels: SynthesisPeriodWorkspace['ga4Channels'] = [];
  let ga4ChannelFactors: SynthesisPeriodFactor[] = [];
  let channelMatch = { pct: null as number | null, nWeeks: 0 };
  let adsOnlyMatch = { pct: null as number | null, nWeeks: 0 };
  let ga4WeeklySource: 'live_ga4' | 'ga4_daily_cache' | 'matrix_cache' | 'mixed' = 'matrix_cache';
  const pilot = readPilotCache(websiteId);

  const tyEnd = addDays(to, 6);
  const regressionWeeks = rows.filter((r) => r.ads_cv != null).map((r) => String(r.week_start));

  if (client.ga4Property) {
    try {
      const bridge = await fetchPeriodChannelBridge(client.ga4Property, from, tyEnd, {
        websiteId,
      });
      if (bridge) {
        ga4ChannelSource = bridge.source === 'ga4_daily_cache' ? 'ga4_daily_cache' : 'live_ga4';
        ga4HeadlineSource = bridge.source === 'ga4_daily_cache' ? 'ga4_daily_cache' : 'live_ga4';
        liveGa4Headline = {
          tyRevenue: bridge.sitewideTy,
          lyRevenue: bridge.sitewideLy,
          deltaUsd: bridge.sitewideDelta,
          yoyPct: bridge.sitewideYoyPct,
        };
        ga4Channels = bridge.channels.map((c) => ({
          channel: c.channel,
          tyRevenue: c.tyRevenue,
          lyRevenue: c.lyRevenue,
          deltaUsd: c.deltaUsd,
          yoyPct: c.yoyPct,
          shareOfGapPct: c.shareOfGapPct,
          shareGapRole: c.shareGapRole,
          shareLabel: formatShareLabel(c.shareOfGapPct, c.shareGapRole),
        }));
        ga4ChannelFactors = buildGa4ChannelFactors(bridge.channels);
      }
      if (regressionWeeks.length >= 6) {
        const weeklyCh = await fetchWeeklyChannelLogDiffs(client.ga4Property, regressionWeeks, {
          websiteId,
        });
        const usableWeeks = weeklyCh.filter((w) => w.ga4SitewideLogdiff != null).length;
        ga4WeeklySource =
          bridge?.source === 'ga4_daily_cache' && usableWeeks >= regressionWeeks.length
            ? 'ga4_daily_cache'
            : usableWeeks >= regressionWeeks.length
              ? 'live_ga4'
              : usableWeeks > 0
                ? 'mixed'
                : 'matrix_cache';
        channelMatch = computeChannelMatchPct(rows, weeklyCh);
        adsOnlyMatch = computeAdsOnlyMatchPct(rows, weeklyCh);
      }
    } catch (err) {
      log.error('periodAttribution', 'GA4 channels failed', websiteId, err);
    }
  }

  // Over the same window section 1 reports, so the two answers cannot disagree about which days
  // they describe. Failure is non-fatal: the rest of the screen stands without it.
  let storeVitals: SynthesisStoreVitals | null = null;
  if (client.ga4Property) {
    try {
      storeVitals = await buildStoreVitals({
        propertyId: client.ga4Property,
        from,
        to: tyEnd,
      });
    } catch (err) {
      log.error('periodAttribution', 'store vitals failed', websiteId, err);
    }
  }

  const period = buildHeadline(rows, liveGa4Headline, storeVitals);
  const adsFactors = buildAdsFactors(rows);

  if (!ga4Channels.length && pilot.step5?.period_bridge?.channels) {
    ga4ChannelSource = 'cached_pilot';
    ga4Channels = pilot.step5.period_bridge.channels.map((c: Record<string, unknown>) => {
      const delta = Number(c.delta_usd ?? 0);
      const sharePct = (c.share_of_sitewide_gap_pct as number | null) ?? null;
      const role =
        delta < 0 && (period?.ga4?.deltaUsd ?? 0) < 0
          ? ('driver' as const)
          : delta > 0 && (period?.ga4?.deltaUsd ?? 0) < 0
            ? ('offset' as const)
            : null;
      return {
        channel: String(c.channel)
          .replace('(other GA4 channels)', 'Unassigned')
          .replace(/^Other channels$/i, 'Unassigned'),
        tyRevenue: Number(c.ty_revenue ?? 0),
        lyRevenue: Number(c.ly_revenue ?? 0),
        deltaUsd: delta,
        yoyPct: (c.yoy_pct as number | null) ?? null,
        shareOfGapPct: sharePct != null ? Math.abs(sharePct) : null,
        shareGapRole: role,
        shareLabel: formatShareLabel(sharePct != null ? Math.abs(sharePct) : null, role),
      };
    });
    ga4ChannelFactors = buildGa4ChannelFactors(
      ga4Channels.map((c) => ({
        channel: c.channel,
        tyRevenue: c.tyRevenue,
        lyRevenue: c.lyRevenue,
        deltaUsd: c.deltaUsd,
        yoyPct: c.yoyPct,
        shareOfGapPct: c.shareOfGapPct,
        shareGapRole: c.shareGapRole,
      })),
    );
    if (pilot.step5?.channel_regressions?.with_paid_search_and_direct?.r2 != null) {
      channelMatch = {
        pct: r2ToMatchPct(pilot.step5.channel_regressions.with_paid_search_and_direct.r2),
        nWeeks: channelMatch.nWeeks,
      };
    }
  }

  const regression = buildRegression(rows, channelMatch, adsOnlyMatch, ga4WeeklySource);

  const factors = [...ga4ChannelFactors, ...adsFactors]
    .map((f) => ({
      ...f,
      affectionPct: f.shareOfChangePct,
    }))
    .sort((a, b) => (a.dollarsVsLy ?? 0) - (b.dollarsVsLy ?? 0));

  const ga4ChannelsSorted = [...ga4Channels].sort((a, b) =>
    (period.ga4?.deltaUsd ?? 0) < 0 ? a.deltaUsd - b.deltaUsd : b.deltaUsd - a.deltaUsd,
  );

  const regressionWithLegacy = {
    ...regression,
    levelsR2: regression.levelsMatchPct != null ? round(regression.levelsMatchPct / 100, 4) : null,
    yoyAdsOnlyR2:
      regression.yoyAdsMatchPct != null ? round(regression.yoyAdsMatchPct / 100, 4) : null,
    yoyWithChannelsR2:
      regression.yoyChannelsMatchPct != null
        ? round(regression.yoyChannelsMatchPct / 100, 4)
        : null,
  };

  const doseBoard = getDoseBoard();
  const doseHint = doseBoard.rows.find((r) => r.websiteId === websiteId) ?? null;

  let changeWeeks: SynthesisPeriodChangeWeek[] = [];
  let topTreatmentDays: { day: string; score: number }[] = [];
  // Dated interventions, ranked as treatment dates. Two of the three detectors are database-only;
  // the campaign-launch one reads campaign-grain daily spend from the Ads API, because the change
  // log does not reach back past the sync floor. Every detector fails soft on its own, and this
  // catch is the outer net: a failure here leaves the list empty rather than failing the page.
  const regimeChanges = await detectRegimeChanges({
    websiteId,
    from,
    to: addDays(to, 7),
    dataEnd: addDays(to, 7),
  }).catch((e: unknown) => {
    log.error('Synthesis', `regime-change scan failed for website ${websiteId}:`, e);
    return [];
  });
  let historyFrom: string | null = null;
  let historyTo: string | null = null;
  try {
    const ch = await fetchChangeWeeks(websiteId, from, addDays(to, 7), schemaCaps);
    changeWeeks = ch.weeks;
    // Always live change history — same weeks as "Busy Ads edit weeks" (ignore stale pilot days).
    topTreatmentDays = ch.topDays;
    historyFrom = ch.historyFrom;
    historyTo = ch.historyTo;
  } catch (err) {
    log.error('periodAttribution', 'change history failed', err);
    if (pilot.step6?.weeks_with_most_changes) {
      changeWeeks = pilot.step6.weeks_with_most_changes
        .slice(0, 10)
        .map((w: Record<string, unknown>) => ({
          week: String(w.week),
          signalCount: Number(w.signal ?? 0),
          budget: Number(w.budget ?? 0),
          status: Number(w.status ?? 0),
          troas: Number(w.troas ?? 0),
          distinctCampaigns: 0,
          samples: ((w.samples as Array<Record<string, unknown>>) || []).map((s) => ({
            day: String(s.day ?? '').slice(0, 10),
            desc: String(s.desc ?? ''),
            who: (s.who as string | null) ?? null,
            campaignId: null,
          })),
        }));
      topTreatmentDays = changeWeeks.slice(0, 3).map((w) => ({
        day: w.samples[0]?.day || w.week,
        score: w.signalCount,
      }));
    }
  }

  const rankedDrivers = buildRankedDrivers(
    period,
    adsFactors,
    ga4ChannelFactors,
    regressionWithLegacy,
  );
  const { firstMove, guardrail } = buildFirstMove(period, ga4ChannelFactors, adsFactors, doseHint);
  const nextSteps = buildSynthesisNextSteps({
    period,
    ga4Factors: ga4ChannelFactors,
    regression: regressionWithLegacy,
    firstMove,
    guardrail,
  });

  /**
   * Stability for the dates the plan will choose between, not only the one it picks.
   *
   * Capped at four candidates: each is a GA4 call, and past the first few the dates are too old to
   * be the recommendation anyway.
   */
  const MAX_STABILITY_PROBES = 4;
  const stabilityByDate = new Map<
    string,
    { verdict: 'stable' | 'already_moving'; gapPp: number }
  >();
  if (client.ga4Property) {
    const probeDates = regimeChanges
      .filter((rc) => rc.measurable)
      .slice(0, MAX_STABILITY_PROBES)
      .map((rc) => rc.date);
    await Promise.all(
      probeDates.map(async (date) => {
        const st = await buildBaselineStability({
          propertyId: client.ga4Property!,
          treatmentDate: date,
          periodEnd: tyEnd,
        }).catch(() => null);
        if (st) stabilityByDate.set(date, { verdict: st.verdict, gapPp: st.gapPp });
      }),
    );
  }

  const testPlan = buildTestPlan({
    period,
    ga4Factors: ga4ChannelFactors,
    regimeChanges,
    abTest: nextSteps.abTest,
    storeTyRevenue: period.ga4?.tyRevenue ?? null,
    channelTyRevenue: Object.fromEntries(ga4ChannelsSorted.map((c) => [c.channel, c.tyRevenue])),
    stabilityByDate,
  });

  // How much of the Ads gain the store kept, over exactly the window step 1 proposes to measure.
  // Read off the plan rather than recomputed, so the two can never quote different windows for
  // the same change -- the whole point is that the reader stops doing the arithmetic themselves.
  const tsStep = testPlan.steps.find((st) => st.params?.kind === 'time_series');
  const tsParams = tsStep?.params?.kind === 'time_series' ? tsStep.params : null;
  let paidVsStore = null;
  if (tsParams && client.ga4Property) {
    paidVsStore = await buildPaidVsStore({
      websiteId,
      propertyId: client.ga4Property,
      from: tsParams.treatmentDate,
      // No end date means the plan found nothing following this change, so the window runs to the
      // end of the period rather than to today: `to` is what the rest of this screen is measured on.
      to: tsParams.endDate ?? to,
    }).catch((e: unknown) => {
      log.error('Synthesis', `paid-vs-store failed for website ${websiteId}:`, e);
      return null;
    });
  }

  // Whether the date the plan ranked first can isolate anything. Read off the same tsParams the
  // plan used, so the warning and the proposal can never describe different dates.
  let baselineStability = null;
  if (tsParams && client.ga4Property) {
    baselineStability = await buildBaselineStability({
      propertyId: client.ga4Property,
      treatmentDate: tsParams.treatmentDate,
      periodEnd: tyEnd,
    }).catch((e: unknown) => {
      log.error('Synthesis', `baseline stability failed for website ${websiteId}:`, e);
      return null;
    });
  }

  // What step 1 will actually say. Same window the step proposes, read off the same tsParams, so
  // the preview and the button can never describe different days.
  let checkPreview = null;
  if (tsParams && client.ga4Property) {
    checkPreview = await buildCheckPreview({
      propertyId: client.ga4Property,
      treatmentDate: tsParams.treatmentDate,
      endDate: tsParams.endDate ?? tyEnd,
    }).catch((e: unknown) => {
      log.error('Synthesis', `check preview failed for website ${websiteId}:`, e);
      return null;
    });
  }

  // Runs on the daily cache over the whole window, so it can name the stretches rather than only
  // flag that the window as a whole looks wrong.
  const trafficQuality = await buildTrafficQuality({
    websiteId,
    propertyId: client.ga4Property ?? null,
    from,
    to: tyEnd,
  }).catch((e: unknown) => {
    log.error('Synthesis', `traffic quality failed for website ${websiteId}:`, e);
    return null;
  });

  // Only when a holdout is actually on the plan, and only for the channel it names.
  const splitStep = testPlan.steps.find((st) => st.params?.kind === 'split');
  const splitParams = splitStep?.params?.kind === 'split' ? splitStep.params : null;
  let holdoutControllability = null;
  if (splitParams?.channelFilter && client.ga4Property) {
    holdoutControllability = await buildHoldoutControllability({
      propertyId: client.ga4Property,
      channel: splitParams.channelFilter,
      from,
      to: tyEnd,
      websiteName: client.websiteName ?? null,
    }).catch((e: unknown) => {
      log.error('Synthesis', `holdout controllability failed for website ${websiteId}:`, e);
      return null;
    });
  }

  // The other half of section 3: what the store did on its own. Paired with the nearest thing we
  // did purely by proximity, so the screen can put the two side by side without claiming a link.
  let storeChanges: SynthesisStoreChange[] = [];
  let storeChangesDroppedAsTraffic = 0;
  if (client.ga4Property) {
    storeChanges = await buildStoreChanges({
      propertyId: client.ga4Property,
      from,
      to: tyEnd,
    })
      .then((found) => {
        // A visits-driven step on the edge of a junk-traffic stretch is that stretch opening or
        // closing, not the store changing. Runs before pairing so a dropped date never gets an
        // Ads change hung beside it.
        const { kept, dropped } = dropTrafficQualityArtefacts(
          found,
          trafficQuality?.stretches ?? [],
        );
        storeChangesDroppedAsTraffic = dropped.length;
        return pairWithOurChanges(
          kept,
          regimeChanges.map((rc) => ({ date: rc.date, label: rc.label })),
        );
      })
      .catch((e: unknown) => {
        log.error('Synthesis', `store changes failed for website ${websiteId}:`, e);
        return [];
      });
  }

  const caveats: string[] = [
    `${period.window.nWeeks} Sunday weeks in this view — ${from} through ${to}.`,
  ];
  if (storeChangesDroppedAsTraffic > 0) {
    caveats.push(
      `${storeChangesDroppedAsTraffic} store-change date${storeChangesDroppedAsTraffic > 1 ? 's were' : ' was'} ` +
        `the traffic-quality stretch starting or ending, not the store changing, and ` +
        `${storeChangesDroppedAsTraffic > 1 ? 'are' : 'is'} not listed above.`,
    );
  }
  if (
    ga4HeadlineSource !== 'live_ga4' &&
    ga4HeadlineSource !== 'ga4_daily_cache' &&
    weeksWithGa4Matrix > 0
  ) {
    caveats.push(
      `Store revenue headline uses cached matrix GA4 on ${weeksWithGa4Matrix} of ${period.window.nWeeks} weeks — channel table may disagree until live GA4 loads.`,
    );
  }
  if (ga4HeadlineSource === 'ga4_daily_cache') {
    caveats.push('Store revenue headline/channels served from ga4_website_daily cache.');
  }
  if (regression.nWeeks > 0) {
    caveats.push(
      ga4WeeklySource === 'live_ga4'
        ? `${regression.nWeeks} weeks use live GA4 + recap Ads for week-by-week comparison.`
        : ga4WeeklySource === 'ga4_daily_cache'
          ? `${regression.nWeeks} weeks use ga4_website_daily cache + recap Ads for week-by-week comparison.`
          : ga4WeeklySource === 'mixed'
            ? `${regression.nWeeks} weeks for week-by-week comparison (live GA4 where fetched, matrix fallback otherwise).`
            : `${regression.nWeeks} weeks use cached matrix GA4 + recap Ads for week-by-week comparison.`,
    );
  } else {
    caveats.push('Too few weeks with both GA4 and recap Ads for week-by-week comparison.');
  }
  if (!client.panelReady) {
    caveats.unshift(
      'This website is flagged — treat headline stats and weekly match as directional only until coverage improves.',
    );
  }
  for (const note of client.flagNotes) {
    if (!caveats.includes(note)) caveats.push(note);
  }
  if (historyFrom) {
    caveats.push(
      `Google Ads edit history in our database starts ${historyFrom} and runs through ${historyTo || 'today'}.`,
    );
  }
  if (ga4ChannelSource === 'unavailable') {
    caveats.push('GA4 channel breakdown could not be loaded for this website.');
  } else if (ga4ChannelSource === 'cached_pilot') {
    caveats.push(
      'GA4 channels from an older cached pull — reopen after server refresh for live data.',
    );
  }
  if (!schemaCaps.changeHistoryCampaignId) {
    caveats.push(
      'Connected database has no google_ads_change_history.campaign_id — campaign links use resource_id parsing only (Fulcrum copy or pre-DDL).',
    );
  }
  if (!schemaCaps.alertLogWebsiteId) {
    caveats.push(
      'Connected database has no job_execution_logs.website_id — alerts matched from summary_json only until argos-db is wired.',
    );
  }

  let film: SynthesisFilmRow[];
  const filmWindow = { from, to: addDays(to, 6) };
  try {
    film = await fetchFilm(websiteId, from, addDays(to, 6), schemaCaps);
  } catch {
    film = [];
  }

  const ga4Pct = period.ga4?.yoyPct;
  const displayName = client.websiteName;

  let alertRuns: Awaited<ReturnType<typeof fetchPeriodAlertRuns>>;
  try {
    alertRuns = await fetchPeriodAlertRuns(websiteId, displayName, from, addDays(to, 7));
  } catch {
    alertRuns = [];
  }
  // Still computed and returned for callers that want the ids; no longer a caveat line, because
  // "3 campaign id(s) appear in both" is a count with no names and nothing to do about it.
  const alertChangeCampaignOverlap = buildAlertChangeCampaignOverlap(alertRuns, film);

  let alertEngagements: Awaited<ReturnType<typeof fetchPeriodAlertEngagements>>;
  try {
    alertEngagements = await fetchPeriodAlertEngagements(websiteId, from, addDays(to, 7));
  } catch {
    alertEngagements = [];
  }
  if (alertEngagements.length > 0) {
    const withReply = alertEngagements.filter((e) => e.replyClass !== 'no_reply').length;
    const withChanges = alertEngagements.filter((e) => e.changeCount > 0).length;
    const uatN = alertEngagements.filter((e) => e.slackChannelKind === 'uat').length;
    const clientN = alertEngagements.filter((e) => e.slackChannelKind === 'client').length;
    const samples = alertEngagements.flatMap((e) => e.changeSamples);
    const isStatbid = (email: string | null) =>
      Boolean(email && /statbid\.com$/i.test(email.trim()));
    const analystEdits = samples.filter((s) => isStatbid(s.userEmail)).length;
    const clientEdits = samples.filter((s) => s.userEmail && !isStatbid(s.userEmail)).length;
    caveats.push(
      `Alert↔reply↔edit join: ${alertEngagements.length} Slack-linked alert(s) (${uatN} from #_alerts_uat, ${clientN} from client channels); ${withReply} with analyst reply; ${withChanges} with material Ads edits (budget/status/tROAS) in ${alertEngagements[0]?.changeWindowDays ?? 7}d after fire — includes StatBid and client Google Ads users (${analystEdits} StatBid / ${clientEdits} client in sample edits shown). Keyword CREATE noise and Bulk Actions / Recommendations Auto-Apply excluded.`,
    );
  }
  const headline =
    ga4Pct != null
      ? `${displayName}: store revenue ${ga4Pct >= 0 ? '+' : ''}${ga4Pct}% vs same weeks last year.`
      : `${displayName}: period view ${from} through ${to}.`;

  const factorsHelp = buildFactorsHelp(period, ga4ChannelsSorted, adsFactors);

  return {
    localOnly: false,
    websiteId,
    websiteName: client.websiteName,
    clientName: client.clientName,
    clientId: client.clientId,
    headline,
    sectionHelp: {
      ...buildSectionHelp({
        nWeeks: period.window.nWeeks,
        weeksWithGa4Matrix,
        weeksWithAds,
        ga4HeadlineSource,
      }),
      factorsGa4: factorsHelp.factorsGa4,
      factorsAds: factorsHelp.factorsAds,
    },
    period,
    dataCoverage: {
      matrixWeeks: period.window.nWeeks,
      regressionWeeks: regression.nWeeks,
      changeHistoryFrom: historyFrom,
      changeHistoryTo: historyTo,
      ga4ChannelSource,
      panelReady: client.panelReady,
      flags: client.flags,
      flagNotes: client.flagNotes,
      caveats,
    },
    factors,
    regression: regressionWithLegacy,
    ga4Channels: ga4ChannelsSorted,
    changeWeeks,
    alertRuns,
    alertEngagements,
    alertChangeCampaignOverlap,
    schemaCaps,
    topTreatmentDays,
    regimeChanges,
    paidVsStore,
    baselineStability,
    checkPreview,
    trafficQuality,
    holdoutControllability,
    storeChanges,
    testPlan,
    firstMove,
    guardrail,
    nextSteps,
    rankedDrivers,
    doseHint,
    film,
    filmWindow,
    lastTimeSeries: readLastTimeSeries(websiteId),
    capabilities: getCapabilities(schemaCaps),
    generatedAt: new Date().toISOString(),
  };
}
