// apps/server/src/modules/checks/checks/high-spend-risk-nonbrand/detect.ts
//
// The rule, kept pure so it can be tested without the API.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/965214211

import type {
  HighSpendRiskCampaign,
  HighSpendRiskDetection,
  HighSpendRiskFinding,
  HighSpendRiskLagFactors,
  HighSpendRiskSkipped,
  HighSpendRiskTierTarget,
} from '@argos/types';

/** Spec, Calculation Steps. */
export const PEAK_FLOOR = 50;
export const ACCOUNT_SHARE_FLOOR = 0.1;
export const PEAK_RATIO = 3;

/** A target of 1 or more is the ExCOS marker, not a 100% target. Same rule as budget-constrained. */
export const EXCLUDED_TARGET_MARKER = 1;

const DAY_MS = 86_400_000;

/** Non-brand wins over brand, so "(LS) Non-Brand AIMax" is non-brand. Name only, per the spec. */
export function isBrandCampaign(name: string): boolean {
  if (/non.?brand/i.test(name)) return false;
  return /brand/i.test(name);
}

/** A usable target, or null. Zero, blank and the >= 1 marker are all "no target". */
export function parseTarget(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (text === '') return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value >= EXCLUDED_TARGET_MARKER ? null : value;
}

/**
 * The account's average daily spend: total cost over the number of distinct dates anything spent.
 *
 * Computed over the NON-BRAND campaigns only — the same set the query fetched. This is
 * load-bearing, not a detail. Measured 9 October 2026 on Weaver 4247630085: the non-brand average
 * is $854.59 a day, giving a 10% floor of $85.46, which the one flagged campaign clears at a
 * $91.08 peak. Include the account's brand campaigns and the average is $2,997.28, the floor is
 * $299.73, and the check raises nothing at all.
 */
export function accountAverageDailySpend(campaigns: readonly HighSpendRiskCampaign[]): number {
  const byDate = new Map<string, number>();
  for (const campaign of campaigns) {
    if (isBrandCampaign(campaign.name)) continue;
    for (const day of campaign.days) byDate.set(day.date, (byDate.get(day.date) ?? 0) + day.cost);
  }
  if (byDate.size === 0) return 0;
  let total = 0;
  for (const cost of byDate.values()) total += cost;
  return total / byDate.size;
}

/**
 * Revenue grossed up by the conversion-lag multiplier for how many days ago the day was.
 *
 * The handler selects the factor with `String(campaign.advertising_channel_type) === 'SHOPPING'`,
 * and the client library returns that enum as the number 4, so the comparison is never true and
 * every campaign takes the search factor. The same line is in four handlers. It changes no number
 * today: search_lag and shopping_lag are identical in all 1,216 rows of conversion_lag_automation.
 * Only the search factor is carried here, so the dead branch is not reproduced — if the two
 * columns ever diverge, this check will need the campaign type and a deliberate choice.
 */
export function laggedRevenue(
  campaign: HighSpendRiskCampaign,
  lag: HighSpendRiskLagFactors,
  endDate: string,
): number {
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  let total = 0;
  for (const day of campaign.days) {
    if (day.conversionValue === 0) continue;
    const daysAgo = Math.max(
      0,
      Math.round((endMs + DAY_MS - Date.parse(`${day.date}T00:00:00Z`)) / DAY_MS),
    );
    const factor = lag.get(daysAgo) ?? 0;
    total += factor > 0 ? day.conversionValue * factor : day.conversionValue;
  }
  return total;
}

function findTarget(
  tierLabels: readonly string[],
  targets: readonly HighSpendRiskTierTarget[],
): HighSpendRiskTierTarget | null {
  for (const target of targets) {
    if (tierLabels.includes(target.tierName)) return target;
  }
  return null;
}

function matchedExcludedTier(
  tierLabels: readonly string[],
  rawTargets: ReadonlyMap<string, number>,
): string | null {
  for (const label of tierLabels) {
    const raw = rawTargets.get(label);
    if (raw !== undefined && raw >= EXCLUDED_TARGET_MARKER) return label;
  }
  return null;
}

export function detect(
  campaigns: readonly HighSpendRiskCampaign[],
  targets: readonly HighSpendRiskTierTarget[],
  rawTargetsByTier: ReadonlyMap<string, number>,
  lag: HighSpendRiskLagFactors,
  endDate: string,
): HighSpendRiskDetection {
  const average = accountAverageDailySpend(campaigns);
  const findings: HighSpendRiskFinding[] = [];
  const skipped: HighSpendRiskSkipped[] = [];

  for (const campaign of campaigns) {
    if (isBrandCampaign(campaign.name)) continue;
    if (campaign.days.length === 0 || campaign.dailyBudget <= 0) continue;

    let peakDailySpend = 0;
    let peakDate = '';
    for (const day of campaign.days) {
      if (day.cost > peakDailySpend) {
        peakDailySpend = day.cost;
        peakDate = day.date;
      }
    }
    if (peakDailySpend < PEAK_FLOOR) continue;
    if (peakDailySpend < ACCOUNT_SHARE_FLOOR * average) continue;

    const budgetToPeakRatio = campaign.dailyBudget / peakDailySpend;
    if (budgetToPeakRatio <= PEAK_RATIO) continue;

    const target = findTarget(campaign.tierLabels, targets);
    if (target === null) {
      const excludedTier = matchedExcludedTier(campaign.tierLabels, rawTargetsByTier);
      // The legacy severity classifier returns null here and the campaign vanishes with no record.
      skipped.push({
        campaignName: campaign.name,
        reason: excludedTier === null ? 'no_target' : 'excluded_tier_marker',
        tierName: excludedTier,
      });
      continue;
    }

    const revenue = laggedRevenue(campaign, lag, endDate);
    if (revenue <= 0) {
      skipped.push({
        campaignName: campaign.name,
        reason: 'no_revenue',
        tierName: target.tierName,
      });
      continue;
    }

    const cost = campaign.days.reduce((sum, day) => sum + day.cost, 0);
    const currentCos = cost / revenue;
    if (currentCos <= target.target) {
      skipped.push({ campaignName: campaign.name, reason: 'at_target', tierName: target.tierName });
      continue;
    }

    findings.push({
      campaign,
      peakDailySpend,
      peakDate,
      budgetToPeakRatio,
      budgetHeadroom: campaign.dailyBudget - PEAK_RATIO * peakDailySpend,
      currentCos,
      targetCos: target.target,
      cosRatio: currentCos / target.target,
      tierName: target.tierName,
      websiteId: target.websiteId,
    });
  }

  findings.sort((a, b) => b.budgetHeadroom - a.budgetHeadroom);
  return { findings, skipped, accountAverageDailySpend: average };
}
