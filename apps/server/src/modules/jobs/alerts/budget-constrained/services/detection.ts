// apps/server/src/modules/jobs/alerts/budget-constrained/services/detection.ts
import { CampaignIsData } from './google-ads';

const BRAND_IS_THRESHOLD = 0.05;
const NONBRAND_IS_THRESHOLD = 0.1;
const MIN_TOTAL_SPEND = 100;
const BUDGET_SATURATION_THRESHOLD = 0.9;
// Lost IS is the share of impressions missed to budget. Recovering it costs roughly
// spend * lostIs / (1 - lostIs). At very high Lost IS that ratio explodes (0.99 -> 99x),
// so clamp before projecting — the estimate is directional, not a bid simulation.
const LOST_IS_RECOVERY_CAP = 0.8;

export interface FlaggedCampaign {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  isBrand: boolean;
  avgDailySpend: number;
  avgBudgetLostIs: number; // 0–1, null days excluded from denominator
  isThreshold: number; // threshold that was exceeded
  currentCos: number | null;
  targetCos: number | null;
}

export interface DetectionResult {
  accountId: string;
  accountName: string;
  flaggedCampaigns: FlaggedCampaign[];
  /**
   * Fraction of prorated monthly account budget spent so far (e.g. 0.72 = 72%).
   * null means the account has no account-level budget (or it is INFINITE) —
   * in that case, there is no ceiling to report.
   */
  accountSaturationPct: number | null;
  /** Whether the account has an approved account-level budget (finite or INFINITE). */
  hasAccountBudget: boolean;
  /**
   * Which monthly budget the headroom check used. 'google_ads' = a finite in-platform
   * cap; 'argos' = the budget set in Client Management for the current month (used when
   * Google reports INFINITE, i.e. invoiced accounts); null = no budget available, so no
   * gating was possible and the campaign list is unfiltered.
   */
  budgetSource: 'google_ads' | 'argos' | null;
  /** The monthly budget used for the headroom check, in dollars. null when none exists. */
  monthlyBudgetDollars: number | null;
  /** Extra daily spend implied by raising the flagged campaigns out of their constraint. */
  impliedExtraDailyDollars: number;
  /** Daily spend the account would be on after that increase (current pace + implied). */
  postIncreaseDailyDollars: number;
  /** That daily figure over a full month — what gets compared against the monthly budget. */
  projectedRunRateDollars: number | null;
}

function isBrandCampaign(campaignName: string, labels: string[]): boolean {
  const labelStr = labels.join(' ').toLowerCase();
  if (/non.?brand/i.test(campaignName) || /non.?brand/i.test(labelStr)) return false;
  if (/brand/i.test(campaignName) || /brand/i.test(labelStr)) return true;
  return false;
}

function findTargetCos(labels: string[], cosTargets: Map<string, number>): number | null {
  for (const label of labels) {
    const target = cosTargets.get(label);
    if (target !== undefined) return target;
  }
  return null;
}

/** Account spend so far this calendar month, across all campaigns. */
function getMonthToDateSpend(campaigns: Map<string, CampaignIsData>): number {
  const today = new Date();
  const currentMonthPrefix = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

  let totalSpendThisMonth = 0;
  for (const data of campaigns.values()) {
    for (const row of data.dailyRows) {
      if (row.date.startsWith(currentMonthPrefix)) {
        totalSpendThisMonth += row.cost;
      }
    }
  }
  return totalSpendThisMonth;
}

/**
 * Saturation against the real account-level monthly budget. Returns null when no budget
 * exists — summing campaign daily budgets is not a valid proxy (Andrew Flicker, 2026-06-11).
 * Reported for context only; suppression is decided by projectMonthEndWithIncrease.
 */
function getAccountBudgetSaturation(
  spendThisMonth: number,
  monthlyLimitDollars: number | null,
): { saturated: boolean; saturationPct: number | null } {
  if (monthlyLimitDollars === null || monthlyLimitDollars <= 0) {
    return { saturated: false, saturationPct: null };
  }

  const today = new Date();
  const dayOfMonth = today.getDate();
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

  const proratedBudget = monthlyLimitDollars * (dayOfMonth / daysInMonth);
  const saturationPct = spendThisMonth / proratedBudget;
  return { saturated: saturationPct > BUDGET_SATURATION_THRESHOLD, saturationPct };
}

/**
 * Works out the run-rate the account would be on if the flagged campaigns were raised out
 * of their budget constraint, and whether that run-rate breaches the monthly budget.
 *
 * Recovering Lost IS costs roughly `spend * lostIs / (1 - lostIs)` per campaign. Added to
 * the current daily pace, that gives the post-increase daily spend; multiplied out over a
 * full month it gives the run-rate to compare against the budget.
 *
 * Deliberately a run-rate rather than "spend so far + the rest of the month at the new
 * pace": that phrasing multiplies the increase by the days left, so on the last day of the
 * month it multiplies by zero and the check can never fire — weakest exactly when the
 * budget is tightest. The run-rate asks the question that actually matters and gives the
 * same answer on the 3rd as on the 30th.
 */
function projectRunRateWithIncrease(
  flaggedCampaigns: FlaggedCampaign[],
  spendThisMonth: number,
  monthlyLimitDollars: number | null,
): {
  wouldExceed: boolean;
  impliedExtraDaily: number;
  postIncreaseDaily: number;
  projectedRunRate: number | null;
} {
  let impliedExtraDaily = 0;
  for (const c of flaggedCampaigns) {
    const lostIs = Math.min(c.avgBudgetLostIs, LOST_IS_RECOVERY_CAP);
    impliedExtraDaily += c.avgDailySpend * (lostIs / (1 - lostIs));
  }

  const today = new Date();
  const dayOfMonth = today.getDate();
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

  const paceDaily = spendThisMonth / dayOfMonth;
  const postIncreaseDaily = paceDaily + impliedExtraDaily;

  if (monthlyLimitDollars === null || monthlyLimitDollars <= 0) {
    return { wouldExceed: false, impliedExtraDaily, postIncreaseDaily, projectedRunRate: null };
  }

  const projectedRunRate = postIncreaseDaily * daysInMonth;

  return {
    wouldExceed: projectedRunRate > monthlyLimitDollars,
    impliedExtraDaily,
    postIncreaseDaily,
    projectedRunRate,
  };
}

export function detectBudgetConstrained(
  accountId: string,
  accountName: string,
  campaigns: Map<string, CampaignIsData>,
  cosTargets: Map<string, number>,
  hasActiveAccountBudget: boolean,
  monthlyLimitDollars: number | null,
  argosMonthlyBudgetDollars: number | null,
): DetectionResult {
  // Invoiced accounts report an INFINITE in-platform cap, so Google gives us no ceiling to
  // check against. Fall back to the monthly budget set in Argos (Client Management) for the
  // current month. Only the current month is used — a stale prior-month figure is not a safe
  // basis for suppressing a real finding.
  const effectiveBudget = monthlyLimitDollars ?? argosMonthlyBudgetDollars;
  const budgetSource: DetectionResult['budgetSource'] =
    monthlyLimitDollars !== null
      ? 'google_ads'
      : argosMonthlyBudgetDollars !== null
        ? 'argos'
        : null;

  // Suppressed results still carry the numbers behind the decision, so a run that goes quiet
  // can be explained without re-deriving it.
  const emptyResult = (
    saturation: number | null,
    projection?: {
      impliedExtraDaily: number;
      postIncreaseDaily: number;
      projectedRunRate: number | null;
    },
  ): DetectionResult => ({
    accountId,
    accountName,
    flaggedCampaigns: [],
    accountSaturationPct: saturation,
    hasAccountBudget: hasActiveAccountBudget,
    budgetSource,
    monthlyBudgetDollars: effectiveBudget,
    impliedExtraDailyDollars: projection?.impliedExtraDaily ?? 0,
    postIncreaseDailyDollars: projection?.postIncreaseDaily ?? 0,
    projectedRunRateDollars: projection?.projectedRunRate ?? null,
  });

  const dayOfMonth = new Date().getDate();
  if (hasActiveAccountBudget && dayOfMonth <= 6) {
    console.log(
      `[BudgetConstrained] Account ${accountName} has account budget, suppressing for first 6 days of month`,
    );
    return emptyResult(null);
  }

  const spendThisMonth = getMonthToDateSpend(campaigns);
  const { saturationPct } = getAccountBudgetSaturation(spendThisMonth, effectiveBudget);

  const flaggedCampaigns: FlaggedCampaign[] = [];

  for (const data of campaigns.values()) {
    const totalCost = data.dailyRows.reduce((s, r) => s + r.cost, 0);

    if (totalCost < MIN_TOTAL_SPEND) continue;

    // Average Lost IS excluding null days
    const isRows = data.dailyRows.filter((r) => r.budgetLostIs !== null);
    if (isRows.length === 0) continue;
    const avgBudgetLostIs = isRows.reduce((s, r) => s + r.budgetLostIs!, 0) / isRows.length;

    // PMax always uses the non-brand threshold
    const isPmax = data.campaignType === 'PERFORMANCE_MAX';
    const brand = !isPmax && isBrandCampaign(data.campaignName, data.labels);
    const threshold = brand ? BRAND_IS_THRESHOLD : NONBRAND_IS_THRESHOLD;

    if (avgBudgetLostIs <= threshold) continue;

    const totalRevenue = data.dailyRows.reduce((s, r) => s + r.conversionValue, 0);
    const currentCos = totalRevenue > 0 ? totalCost / totalRevenue : null;
    const targetCos = findTargetCos(data.labels, cosTargets);

    // Exclude campaigns with no COS target or a zero target (invalid/placeholder value)
    if (targetCos === null || targetCos === 0) continue;

    // Skip if campaign COS is at 80%+ of target — performance is acceptable, budget constraint is appropriate
    if (currentCos !== null && currentCos >= 0.8 * targetCos) continue;

    const daysWithSpend = data.dailyRows.filter((r) => r.cost > 0).length;
    const avgDailySpend = daysWithSpend > 0 ? totalCost / daysWithSpend : 0;

    flaggedCampaigns.push({
      campaignId: data.campaignId,
      campaignName: data.campaignName,
      campaignType: data.campaignType,
      isBrand: brand,
      avgDailySpend,
      avgBudgetLostIs,
      isThreshold: threshold,
      currentCos,
      targetCos,
    });
  }

  // Sort by avg Lost IS descending — highest-constrained campaigns first
  flaggedCampaigns.sort((a, b) => b.avgBudgetLostIs - a.avgBudgetLostIs);

  // Headroom gate. Runs after flagging because the projection needs the flagged campaigns:
  // suppress only when acting on this alert — raising these budgets — would push month-end
  // spend past the account's monthly budget. With no budget available nothing is suppressed
  // and the message says so.
  const { wouldExceed, impliedExtraDaily, postIncreaseDaily, projectedRunRate } =
    projectRunRateWithIncrease(flaggedCampaigns, spendThisMonth, effectiveBudget);

  if (flaggedCampaigns.length > 0 && wouldExceed) {
    console.log(
      `[BudgetConstrained] Account ${accountName} suppressed — raising ${flaggedCampaigns.length} campaign(s) ` +
        `implies +$${impliedExtraDaily.toFixed(0)}/day ($${postIncreaseDaily.toFixed(0)}/day run-rate, ` +
        `$${projectedRunRate!.toFixed(0)}/month) against a $${effectiveBudget!.toFixed(0)} ${budgetSource} budget`,
    );
    return emptyResult(saturationPct, { impliedExtraDaily, postIncreaseDaily, projectedRunRate });
  }

  return {
    accountId,
    accountName,
    flaggedCampaigns,
    accountSaturationPct: saturationPct,
    hasAccountBudget: hasActiveAccountBudget,
    budgetSource,
    monthlyBudgetDollars: effectiveBudget,
    impliedExtraDailyDollars: impliedExtraDaily,
    postIncreaseDailyDollars: postIncreaseDaily,
    projectedRunRateDollars: projectedRunRate,
  };
}
