// apps/server/src/modules/jobs/alerts/cpc-spike/services/detection.ts
import { CpcSpikeDailyRow } from './google-ads';

// ─── Interfaces ────────────────────────────────────────────────────────────────

export type { CpcSpikeDailyRow } from './google-ads';

export interface CpcSpikeIssue {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  // critical: >50% spike + COS >1.5x target
  // elevated: >30% spike + COS above target
  // monitor:  >30% spike + COS >= 80% of target (or no target available)
  // null:     >30% spike but COS well below target — suppressed
  severity: 'critical' | 'elevated' | 'monitor';
  cpcCurrent: number;   // 7-day avg CPC
  cpcBaseline: number;  // 30-day avg CPC
  cpcChangePct: number; // e.g. 68.0 means +68%
  cpcAbsoluteChange: number; // absolute $ increase
  cpcTrend: 'rising' | 'recovering' | 'stable' | null; // intra-window direction
  isBrandCampaign: boolean; // detected from campaign name
  isDemandGenCampaign: boolean; // DEMAND_GEN channel type
  recentCos: number | null;  // 7-day COS
  targetCos: number | null;
  cosRatio: number | null;   // recentCos / targetCos
  totalSpend7d: number;
  totalClicks7d: number;
  consecutiveDaysElevated: number; // consecutive days CPC was >30% above baseline
  vpcRecent: number | null;    // 7-day revenue per click (Value Per Click)
  vpcBaseline: number | null;  // 30-day revenue per click baseline
  vpcChangePct: number | null; // % change in VPC (negative = revenue dropped)
  tierName?: string;        // matched reporting label (e.g. 'reporting_Brand')
}

// ─── Detection Logic ────────────────────────────────────────────────────────────

/**
 * Matches a campaign to a COS target using its API-fetched reporting labels
 * (already stripped of the reporting_ prefix = tier_name in reporting_targets).
 * Falls back to a blended average of all site targets if no label matches.
 */
function getTargetForCampaign(
  labels: string[],
  siteTargets: Array<{ tier_name: string; target: number }>,
): number | null {
  for (const label of labels) {
    const matched = siteTargets.find((t) => t.tier_name === label);
    if (matched) return matched.target;
  }
  // Fallback: blended average across all site targets
  if (siteTargets.length > 0) {
    return siteTargets.reduce((sum, t) => sum + t.target, 0) / siteTargets.length;
  }
  return null;
}

function getTierNameForCampaign(
  labels: string[],
  siteTargets: Array<{ tier_name: string; target: number }>,
): string | null {
  for (const label of labels) {
    const matched = siteTargets.find((t) => t.tier_name === label);
    if (matched) return matched.tier_name;
  }
  return null;
}

/**
 * Computes intra-window CPC trend by comparing the avg CPC of the first 2 days
 * vs the last 2 days of the 7-day window.
 * rising: CPC still climbing (last 2 days > first 2 days by >10%)
 * recovering: CPC already dropping (last 2 days < first 2 days by >10%)
 * stable: flat within ±10%
 */
function calcCpcTrend(window: CpcSpikeDailyRow[]): 'rising' | 'recovering' | 'stable' | null {
  if (window.length < 4) return null;
  const cpcOf = (d: CpcSpikeDailyRow) => d.clicks > 0 ? d.cost / d.clicks : null;

  const early = window.slice(0, 2).map(cpcOf).filter((v): v is number => v !== null);
  const late = window.slice(-2).map(cpcOf).filter((v): v is number => v !== null);

  if (early.length === 0 || late.length === 0) return null;

  const earlyAvg = early.reduce((s, v) => s + v, 0) / early.length;
  const lateAvg = late.reduce((s, v) => s + v, 0) / late.length;

  if (earlyAvg === 0) return null;
  if (lateAvg > earlyAvg * 1.10) return 'rising';
  if (lateAvg < earlyAvg * 0.90) return 'recovering';
  return 'stable';
}

/**
 * Returns true if the campaign name suggests a brand campaign.
 * Uses substring match (not word boundary) to catch "Branded_Exact" style names
 * where underscore prevents \b from matching. Explicitly excludes "nonbrand" names.
 */
function isBrandCampaign(campaignName: string): boolean {
  const lower = campaignName.toLowerCase();
  if (/non.?brand/i.test(lower)) return false;
  return /brand/i.test(lower);
}

/**
 * Returns true if the campaign is a Demand Gen type or has "demand gen" in the name.
 * Covers both actual DEMAND_GEN channel type and DISPLAY/other campaigns that use
 * demand gen audiences and include the term in their name.
 */
function isDemandGenCampaign(campaignName: string, campaignType: string): boolean {
  if (campaignType === 'DEMAND_GEN') return true;
  return /demand.?gen/i.test(campaignName);
}

/**
 * Computes the z-score of cpcCurrent against the distribution of daily CPCs
 * in the 30-day baseline window.
 *
 * z > 2.0 means the current CPC is more than 2 standard deviations above
 * the baseline mean — statistically significant regardless of % change size.
 *
 * Returns null if there are fewer than 7 days with clicks (insufficient data).
 * Returns 999 if baseline stdDev is 0 (perfectly flat campaign — any change is significant).
 */
function calcZScore(prior30: CpcSpikeDailyRow[], cpcCurrent: number): number | null {
  const dailyCpcs = prior30
    .filter((d) => d.clicks > 0)
    .map((d) => d.cost / d.clicks);

  if (dailyCpcs.length < 7) return null; // not enough baseline data points

  const mean = dailyCpcs.reduce((s, v) => s + v, 0) / dailyCpcs.length;
  const variance = dailyCpcs.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / dailyCpcs.length;
  const stdDev = Math.sqrt(variance);

  if (stdDev === 0) return cpcCurrent > mean ? 999 : 0;

  return (cpcCurrent - mean) / stdDev;
}

/**
 * Detects CPC spikes for a single campaign.
 *
 * Exclusions (returns null):
 * - Fewer than 100 clicks in the 7-day detection window (noisy data)
 * - CPC increase below 30% (Confluence threshold)
 * - Z-score < 2.0 — spike is within normal volatility for this campaign (filtered silently)
 * - Campaigns with no prior data (new campaign — caught by zero/invalid baseline guard)
 *
 * Severity matrix (from Confluence):
 * - critical:  >50% spike AND COS >1.5× target
 * - elevated:  >30% spike AND COS above target
 * - monitor:   anything else above the 30% threshold that passes z-score gate
 */
export function detectCpcSpike(
  days: CpcSpikeDailyRow[],
  siteTargets: Array<{ tier_name: string; target: number }>,
  cutoffDate: string, // first day of 7-day window (YYYY-MM-DD); days >= this are "current"
): CpcSpikeIssue | null {
  if (days.length === 0) return null;

  const head = days[0];
  if (!head) return null;

  const recent7 = days.filter((d) => d.date >= cutoffDate);
  const prior30 = days.filter((d) => d.date < cutoffDate);

  // Exclusion: insufficient clicks for reliable signal
  const totalClicksRecent = recent7.reduce((s, d) => s + d.clicks, 0);
  if (totalClicksRecent < 100) return null;

  const totalClicksPrior = prior30.reduce((s, d) => s + d.clicks, 0);

  const totalCostRecent = recent7.reduce((s, d) => s + d.cost, 0);
  const totalCostPrior = prior30.reduce((s, d) => s + d.cost, 0);

  const cpcCurrent = totalCostRecent / totalClicksRecent;
  const cpcBaseline = totalCostPrior / totalClicksPrior;

  if (!cpcBaseline || !isFinite(cpcBaseline)) return null;

  const cpcAbsoluteChange = cpcCurrent - cpcBaseline;
  const cpcChangePct = (cpcAbsoluteChange / cpcBaseline) * 100;

  // Below % threshold — not a spike (Confluence: flag only if >30%)
  if (cpcChangePct < 30) return null;

  // Z-score gate: only surface alerts that are statistically significant
  // for this specific campaign's volatility profile (z > 2.0 = >2 std devs above baseline mean)
  // Falls back to % threshold alone if there's insufficient baseline data (<7 active days)
  const zScore = calcZScore(prior30, cpcCurrent);
  if (zScore !== null && zScore < 1.645) return null; // p < 0.05 one-tailed significance

  // Improvement #2: intra-window trend
  const cpcTrend = calcCpcTrend(recent7);

  // Improvement #3: brand campaign detection
  const brandCampaign = isBrandCampaign(head.campaignName);

  // Count consecutive days elevated (>30% above baseline) from end of window
  let consecutiveDaysElevated = 0;
  for (let i = recent7.length - 1; i >= 0; i--) {
    const d = recent7[i];
    if (d === undefined || d.clicks === 0) break;
    const dayCpc = d.cost / d.clicks;
    if (dayCpc > cpcBaseline * 1.30) consecutiveDaysElevated++;
    else break;
  }

  // COS for the 7-day window
  const totalRevenue7d = recent7.reduce((s, d) => s + d.conversionValue, 0);
  const recentCos = totalRevenue7d > 0 ? totalCostRecent / totalRevenue7d : null;

  // VPC (Value Per Click) — revenue per click for 7d window vs 30d baseline
  // A falling VPC with a rising CPC is a revenue problem, not a bid problem.
  const totalRevenuePrior = prior30.reduce((s, d) => s + d.conversionValue, 0);
  const vpcRecent = totalRevenue7d > 0 && totalClicksRecent > 0
    ? totalRevenue7d / totalClicksRecent : null;
  const vpcBaseline = totalRevenuePrior > 0 && totalClicksPrior > 0
    ? totalRevenuePrior / totalClicksPrior : null;
  const vpcChangePct = vpcRecent !== null && vpcBaseline !== null && vpcBaseline > 0
    ? ((vpcRecent - vpcBaseline) / vpcBaseline) * 100 : null;

  const targetCos = getTargetForCampaign(head.labels, siteTargets);
  const tierName = getTierNameForCampaign(head.labels, siteTargets) ?? undefined;
  const cosRatio = recentCos !== null && targetCos && targetCos > 0
    ? recentCos / targetCos
    : null;
  const cosAboveTarget = targetCos !== null && recentCos !== null && recentCos > targetCos;

  // Severity matrix (Confluence)
  // Monitor requires COS >= 80% of target — spikes on campaigns well below target are suppressed.
  let severity: 'critical' | 'elevated' | 'monitor';
  if (cpcChangePct >= 50 && cosRatio !== null && cosRatio >= 1.5) {
    severity = 'critical';
  } else if (cpcChangePct >= 30 && cosAboveTarget) {
    severity = 'elevated';
  } else if (cosRatio === null || cosRatio >= 0.8) {
    severity = 'monitor';
  } else {
    return null; // COS well below target — CPC spike but efficiency not at risk
  }

  return {
    campaignId: head.campaignId,
    campaignName: head.campaignName,
    campaignType: head.campaignType,
    severity,
    cpcCurrent,
    cpcBaseline,
    cpcChangePct,
    cpcAbsoluteChange,
    cpcTrend,
    isBrandCampaign: brandCampaign,
    isDemandGenCampaign: isDemandGenCampaign(head.campaignName, head.campaignType),
    recentCos,
    targetCos,
    cosRatio,
    totalSpend7d: totalCostRecent,
    totalClicks7d: totalClicksRecent,
    consecutiveDaysElevated,
    vpcRecent,
    vpcBaseline,
    vpcChangePct,
    tierName,
  };
}

