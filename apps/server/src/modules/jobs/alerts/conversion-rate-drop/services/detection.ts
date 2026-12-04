// apps/server/src/modules/jobs/alerts/conversion-rate-drop/services/detection.ts
import { CvrDailyRow } from './google-ads';

export type { CvrDailyRow } from './google-ads';

export interface CvrDropIssue {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  severity: 'critical' | 'elevated' | 'monitor';
  baselineCvr: number; // decimal e.g. 0.05 = 5%
  currentCvr: number;
  cvrChangePct: number; // e.g. -45.0 means -45%
  consecutiveDaysDown: number;
  recentClicks: number;
  recentCost: number;
  recentConvValue: number;
  baselineClicks: number;
  currentCos: number | null; // recent cost / recent convValue
  targetCos: number | null;
  cosRatio: number | null; // currentCos / targetCos
  isBrokenTracking: boolean;
  isPromoEndScenario: boolean;
  hasLagData: boolean;
  labels: string[];
}

function isBrandCampaign(campaignName: string): boolean {
  const lower = campaignName.toLowerCase();
  if (/non.?brand/i.test(lower)) return false;
  return /brand/i.test(lower);
}

function getTargetForCampaign(
  labels: string[],
  siteTargets: Array<{ tier_name: string; target: number }>,
): number | null {
  for (const label of labels) {
    const matched = siteTargets.find((t) => t.tier_name === label);
    if (matched) return matched.target;
  }
  return null;
}

/**
 * Minimum clicks needed to detect a relative CVR drop of `relDrop` at 90% confidence (z = 1.645).
 *
 * Formula: n = z² × p(1−p) / (relDrop × p)²  =>  2.706 × (1−p) / (p × relDrop²)
 *
 * The size of the drop is a parameter rather than a fixed 50% because the alert now admits
 * smaller drops. A 25% drop needs four times the clicks of a 50% one to be distinguishable from
 * noise, and reusing the 50% figure for both would let genuinely under-powered readings through.
 *
 * Using the observed drop to set its own evidence bar is post-hoc, so this is a gate on what is
 * worth showing an analyst rather than a formal test.
 */
function requiredClicksForPower(baselineCvr: number, relDrop = 0.5): number {
  if (baselineCvr <= 0 || relDrop <= 0) return Infinity;
  return Math.ceil((2.706 * (1 - baselineCvr)) / (baselineCvr * relDrop * relDrop));
}

/**
 * Count consecutive days (from most recent backwards) where daily CVR < 75% of baseline.
 * When lag data is present, the most recent day is excluded from the streak due to
 * highest remaining attribution uncertainty.
 */
function countConsecutiveDaysDown(
  currentRows: CvrDailyRow[],
  baselineCvr: number,
  hasLagData: boolean,
): number {
  // currentRows sorted oldest→newest; we iterate newest→oldest
  const checkRows = hasLagData ? currentRows.slice(0, -1) : currentRows;
  let streak = 0;
  for (let i = checkRows.length - 1; i >= 0; i--) {
    const row = checkRows[i]!;
    if (row.clicks === 0) break;
    const dailyCvr = row.conversions / row.clicks;
    if (dailyCvr < baselineCvr * 0.75) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

/**
 * Detects CVR drops for a single campaign.
 * Returns null if the campaign should be excluded (insufficient data or drop too small).
 */
export function detectCvrDrop(
  days: CvrDailyRow[],
  siteTargets: Array<{ tier_name: string; target: number }>,
  cutoffDate: string, // first day of 7-day detection window (YYYY-MM-DD)
  hasLagData: boolean,
): CvrDropIssue | null {
  if (days.length === 0) return null;

  const currentRows = days.filter((d) => d.date >= cutoffDate);
  const baselineRows = days.filter((d) => d.date < cutoffDate);

  // Gate 1: insufficient days
  if (currentRows.length < 5 || baselineRows.length < 14) return null;

  const recentClicks = currentRows.reduce((s, d) => s + d.clicks, 0);
  const baselineClicks = baselineRows.reduce((s, d) => s + d.clicks, 0);
  const recentConversions = currentRows.reduce((s, d) => s + d.conversions, 0);
  const baselineConversions = baselineRows.reduce((s, d) => s + d.conversions, 0);
  const recentCost = currentRows.reduce((s, d) => s + d.cost, 0);
  const recentConvValue = currentRows.reduce((s, d) => s + d.conversionValue, 0);
  const baselineCost = baselineRows.reduce((s, d) => s + d.cost, 0);

  if (baselineClicks === 0) return null;

  const baselineCvr = baselineConversions / baselineClicks;
  const currentCvr = recentClicks > 0 ? recentConversions / recentClicks : 0;

  // Gate 2: baseline CVR too low to be meaningful
  if (baselineCvr < 0.005) return null;

  // Broken tracking check (done before remaining gates so it can bypass power check)
  const isBrokenTracking = baselineCvr >= 0.005 && currentCvr === 0 && recentClicks >= 200;

  // Gate 3: minimum click volume
  const minClicks = Math.max(100, Math.ceil(1 / baselineCvr));
  if (recentClicks < minClicks) return null;

  const cvrChangePct = ((currentCvr - baselineCvr) / baselineCvr) * 100;

  // Gate 4: drop must be at least -25%.
  //
  // Was -40%, which made the whole `monitor` tier unreachable: severity assigns `elevated` at 35%
  // and above, and nothing below 40% ever got this far. The digest path built for monitor-only
  // accounts — `buildCvrMonitorDigestBlocks`, the "CVR Watch" message, the cvr_monitor_digest
  // mute entity — has therefore never run.
  //
  // 25% is where the three tiers the alert was designed around actually exist: 50%+ critical,
  // 35-50% elevated, 25-35% into the quiet digest. Sunmed's consent-tool tracking break was a 26%
  // drop and passed silently under the old gate.
  if (cvrChangePct > -25) return null;

  // Gate 5: statistical power — skip if insufficient clicks, unless broken tracking.
  //
  // Sized to the drop actually observed rather than a fixed 50%. Admitting 25% drops without this
  // would wave through readings far too small to distinguish from ordinary variance, which is the
  // usual way a loosened threshold turns into noise.
  if (!isBrokenTracking) {
    const nRequired = requiredClicksForPower(baselineCvr, Math.abs(cvrChangePct) / 100);
    if (recentClicks < nRequired) return null;
  }

  // Consecutive days down
  const consecutiveDaysDown = countConsecutiveDaysDown(currentRows, baselineCvr, hasLagData);

  // COS context
  const currentCos = recentConvValue > 0 ? recentCost / recentConvValue : null;
  const targetCos = getTargetForCampaign(days[0]!.labels, siteTargets);
  const cosRatio =
    currentCos !== null && targetCos !== null && targetCos > 0 ? currentCos / targetCos : null;

  // Severity classification
  let severity: 'critical' | 'elevated' | 'monitor';
  const dropAbs = Math.abs(cvrChangePct);

  if (isBrokenTracking || dropAbs >= 50) {
    severity = 'critical';
  } else if (dropAbs >= 35) {
    severity = 'elevated';
  } else {
    severity = 'monitor';
  }

  // COS-based severity upgrades
  if (cosRatio !== null) {
    if (severity === 'elevated' && cosRatio > 3) {
      severity = 'critical';
    } else if (severity === 'monitor' && cosRatio > 2) {
      severity = 'elevated';
    }
  }

  // Promotion-end scenario: brand campaign with significantly reduced spend
  const baselineDailySpend = baselineCost / baselineRows.length;
  const recentDailySpend = recentCost / currentRows.length;
  const isPromoEndScenario =
    isBrandCampaign(days[0]!.campaignName) && recentDailySpend < baselineDailySpend * 0.7;

  return {
    campaignId: days[0]!.campaignId,
    campaignName: days[0]!.campaignName,
    campaignType: days[0]!.campaignType,
    severity,
    baselineCvr,
    currentCvr,
    cvrChangePct,
    consecutiveDaysDown,
    recentClicks,
    recentCost,
    recentConvValue,
    baselineClicks,
    currentCos,
    targetCos,
    cosRatio,
    isBrokenTracking,
    isPromoEndScenario,
    hasLagData,
    labels: days[0]!.labels,
  };
}
