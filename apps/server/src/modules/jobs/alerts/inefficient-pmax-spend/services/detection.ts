// apps/server/src/modules/jobs/alerts/inefficient-pmax-spend/services/detection.ts
import { PmaxDailyRow, PmaxNetworkRow } from './google-ads';

export type PmaxIssueType = 'active_hangover' | 'stop_loss' | 'reach_expansion';

export interface PmaxIssue {
  campaignId: string;
  campaignName: string;
  issueType: PmaxIssueType;
  cpcRecent: number;         // 3-day avg CPC
  cpcBaseline: number;       // 11-day avg CPC
  cosRecent: number | null;  // 3-day COS (lag-adjusted)
  targetCos: number | null;
  cosRatio: number | null;
  totalSpend3d: number;
  totalConversions3d: number;
  consecutiveDaysNoConversion: number;
  tierName?: string;
  reachShareRecent?: number;   // fraction of spend on reach networks in the 3-day window
  reachShareBaseline?: number; // fraction of spend on reach networks in the 11-day baseline
}

const MIN_RECENT_SPEND = 30;
const REACH_NETWORKS = new Set(['CONTENT', 'YOUTUBE', 'DISCOVER']);
// Stop Loss requires campaign to have been converting in the baseline (volume campaign)
const MIN_BASELINE_CONVERSIONS_FOR_STOP_LOSS = 3;
// Reach Expansion: CPC must be falling vs baseline
const REACH_CPC_DROP_THRESHOLD = 0.95;

// Reach Expansion: reach-network share must have grown by at least 10pp
const REACH_SHARE_INCREASE_PP = 0.10;
// Active Hangover: COS must exceed target by this ratio for flagging
const COS_RATIO_THRESHOLD = 1.5;

// CPC normality: how many standard deviations above baseline mean counts as "elevated"
const CPC_SD_MULTIPLIER = 1.5;

// Persistence gate: minimum days out of 3 that must individually exceed COS threshold
const MIN_DAYS_ABOVE_COS_THRESHOLD = 2;

// Recovery suppression: suppress if most recent day COS is this much lower than oldest day in window
const COS_RECOVERY_THRESHOLD = 0.85;

function getTargetForCampaign(
  labels: string[],
  siteTargets: Array<{ tier_name: string; target: number }>,
): number | null {
  for (const label of labels) {
    const matched = siteTargets.find((t) => t.tier_name === label);
    if (matched) return matched.target;
  }
  if (siteTargets.length > 0) {
    return siteTargets.reduce((sum, t) => sum + t.target, 0) / siteTargets.length;
  }
  return null;
}

function getTierName(
  labels: string[],
  siteTargets: Array<{ tier_name: string; target: number }>,
): string | undefined {
  for (const label of labels) {
    const matched = siteTargets.find((t) => t.tier_name === label);
    if (matched) return matched.tier_name;
  }
  return undefined;
}

/**
 * Counts consecutive trailing days with zero conversions, stopping at the first
 * day with conversions OR the first day with no spend (inactive day).
 */
function countTrailingZeroConversionDays(days: PmaxDailyRow[]): number {
  let count = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if (!d || d.cost === 0) break;
    if (d.conversions === 0) count++;
    else break;
  }
  return count;
}

function computeReachShare(
  networkRows: PmaxNetworkRow[],
  dates: Set<string>,
  totalCost: number,
): number {
  if (totalCost === 0) return 0;
  const reachCost = networkRows
    .filter(r => dates.has(r.date) && REACH_NETWORKS.has(r.networkType))
    .reduce((s, r) => s + r.cost, 0);
  return reachCost / totalCost;
}

/**
 * Returns standard deviation of daily CPCs across the baseline window.
 * Used to determine whether the recent CPC elevation is outside normal variation.
 */
function baselineCpcSd(baseline: PmaxDailyRow[]): number {
  const dailyCpcs = baseline
    .filter((d) => d.clicks > 0 && d.cost > 0)
    .map((d) => d.cost / d.clicks);
  if (dailyCpcs.length < 2) return 0;
  const mean = dailyCpcs.reduce((s, v) => s + v, 0) / dailyCpcs.length;
  const variance = dailyCpcs.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / (dailyCpcs.length - 1);
  return Math.sqrt(variance);
}

/**
 * Returns true if the CPC elevation is statistically abnormal relative to the
 * baseline distribution (> 1.5 SD above mean). Falls back to the flat 95%
 * threshold when there isn't enough baseline data to compute a meaningful SD.
 */
function isCpcElevated(cpcRecent: number, cpcBaseline: number, baseline: PmaxDailyRow[]): boolean {
  if (cpcBaseline === 0) return false;
  const sd = baselineCpcSd(baseline);
  if (sd > 0) {
    return cpcRecent > cpcBaseline + CPC_SD_MULTIPLIER * sd;
  }
  // Fallback: flat threshold when SD is unavailable (< 2 days with clicks in baseline)
  return cpcRecent >= cpcBaseline * 0.95;
}

/**
 * Returns true if the COS trend within the 3-day window shows clear recovery:
 * most recent day COS is COS_RECOVERY_THRESHOLD lower than the oldest day.
 * Returns false if either endpoint has no revenue (can't determine direction).
 */
function isCosRecovering(recent3: PmaxDailyRow[]): boolean {
  const sorted = [...recent3].sort((a, b) => a.date.localeCompare(b.date));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last || first.date === last.date) return false;
  if (first.conversionValue === 0 || last.conversionValue === 0) return false;
  const firstCos = first.cost / first.conversionValue;
  const lastCos = last.cost / last.conversionValue;
  return lastCos <= firstCos * COS_RECOVERY_THRESHOLD;
}

/**
 * Returns the number of individual days in the 3-day window where COS exceeds
 * the threshold. Days with no spend are excluded. Days with spend but zero
 * revenue count as infinite COS (above threshold).
 */
function daysAboveCosThreshold(
  recent3: PmaxDailyRow[],
  targetCos: number,
): number {
  return recent3.filter((d) => {
    if (d.cost === 0) return false;
    if (d.conversionValue === 0) return true; // infinite COS
    return (d.cost / d.conversionValue) / targetCos > COS_RATIO_THRESHOLD;
  }).length;
}

export function detectPmaxIssue(
  campaignId: string,
  campaignName: string,
  labels: string[],
  days: PmaxDailyRow[],
  networkRows: PmaxNetworkRow[],
  siteTargets: Array<{ tier_name: string; target: number }>,
  cutoffDate: string,
): PmaxIssue | null {
  if (days.length === 0) return null;

  const recent3 = days.filter((d) => d.date >= cutoffDate);
  const baseline11 = days.filter((d) => d.date < cutoffDate);

  const totalCostRecent = recent3.reduce((s, d) => s + d.cost, 0);
  if (totalCostRecent < MIN_RECENT_SPEND) return null;

  const totalClicksRecent = recent3.reduce((s, d) => s + d.clicks, 0);
  const totalClicksBaseline = baseline11.reduce((s, d) => s + d.clicks, 0);
  const totalCostBaseline = baseline11.reduce((s, d) => s + d.cost, 0);
  const totalConversionsRecent = recent3.reduce((s, d) => s + d.conversions, 0);
  const totalConversionsBaseline = baseline11.reduce((s, d) => s + d.conversions, 0);
  const totalRevenueRecent = recent3.reduce((s, d) => s + d.conversionValue, 0);

  const cpcRecent = totalClicksRecent > 0 ? totalCostRecent / totalClicksRecent : 0;
  const cpcBaseline = totalClicksBaseline > 0 ? totalCostBaseline / totalClicksBaseline : 0;

  const cosRecent = totalRevenueRecent > 0 ? totalCostRecent / totalRevenueRecent : null;
  const targetCos = getTargetForCampaign(labels, siteTargets);
  const tierName = getTierName(labels, siteTargets);
  const cosRatio = cosRecent !== null && targetCos !== null && targetCos > 0
    ? cosRecent / targetCos
    : null;

  const consecutiveDaysNoConversion = countTrailingZeroConversionDays(days);

  const baseIssue = {
    campaignId,
    campaignName,
    cpcRecent,
    cpcBaseline,
    cosRecent,
    targetCos,
    cosRatio,
    totalSpend3d: totalCostRecent,
    totalConversions3d: totalConversionsRecent,
    consecutiveDaysNoConversion,
    tierName,
  };

  // --- Active Hangover ---
  // Requires ALL of:
  // 1. CPC is statistically elevated vs baseline (SD-based normality check)
  // 2. 3-day aggregate COS > 1.5x target
  // 3. At least 2 of 3 individual days exceed the COS threshold (persistence gate)
  // 4. COS is not on a clear recovery trajectory within the window
  if (
    targetCos !== null &&
    cosRatio !== null &&
    cosRatio > COS_RATIO_THRESHOLD &&
    isCpcElevated(cpcRecent, cpcBaseline, baseline11) &&
    daysAboveCosThreshold(recent3, targetCos) >= MIN_DAYS_ABOVE_COS_THRESHOLD &&
    !isCosRecovering(recent3)
  ) {
    return { ...baseIssue, issueType: 'active_hangover' };
  }

  // --- Stop Loss ---
  if (
    consecutiveDaysNoConversion >= 3 &&
    totalConversionsBaseline >= MIN_BASELINE_CONVERSIONS_FOR_STOP_LOSS
  ) {
    return { ...baseIssue, issueType: 'stop_loss' };
  }

  // --- Reach Expansion ---
  // CPC falling + spend shifting to Display/YouTube/Discover by 10pp+ + COS above target
  if (
    cpcBaseline > 0 &&
    cpcRecent < cpcBaseline * REACH_CPC_DROP_THRESHOLD &&
    targetCos !== null &&
    cosRatio !== null &&
    cosRatio > 1.0 &&
    networkRows.length > 0
  ) {
    const recentDates = new Set(recent3.map(d => d.date));
    const baselineDates = new Set(baseline11.map(d => d.date));
    const reachShareRecent = computeReachShare(networkRows, recentDates, totalCostRecent);
    const reachShareBaseline = computeReachShare(networkRows, baselineDates, totalCostBaseline);

    if (reachShareRecent - reachShareBaseline >= REACH_SHARE_INCREASE_PP) {
      return { ...baseIssue, issueType: 'reach_expansion', reachShareRecent, reachShareBaseline };
    }
  }

  return null;
}
