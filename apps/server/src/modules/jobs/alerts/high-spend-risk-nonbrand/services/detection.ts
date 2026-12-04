// apps/server/src/modules/jobs/alerts/high-spend-risk-nonbrand/services/detection.ts
import { CampaignSpendData } from './google-ads';

export type Severity = 'Critical' | 'Elevated' | 'Monitor';

export interface FlaggedCampaign {
  campaignId: string;
  campaignName: string;
  dailyBudget: number;
  peakDailySpend: number;
  suggestedBudget: number; // 3x peak daily spend
  budgetRatio: number;     // dailyBudget / peakDailySpend
  severity: Severity;
  currentCos: number | null;
  targetCos: number | null;
  cosRatio: number | null;
}

export interface DetectionResult {
  accountId: string;
  accountName: string;
  flaggedCampaigns: FlaggedCampaign[];
}

/**
 * Returns peak daily spend across the 28-day lookback window.
 */
function getPeakDailySpend(dailyRows: { date: string; cost: number; conversionValue: number }[]): number {
  if (dailyRows.length === 0) return 0;
  return Math.max(...dailyRows.map(r => r.cost));
}

/**
 * Returns true if a campaign passes the minimum spend gate:
 * peak daily spend must be >= 10% of the account's average daily spend.
 */
const MIN_PEAK_DAILY_SPEND = 50;

function passesMinSpendGate(peakDailySpend: number, accountAvgDailySpend: number): boolean {
  if (peakDailySpend < MIN_PEAK_DAILY_SPEND) return false;
  if (accountAvgDailySpend === 0) return false;
  return peakDailySpend >= accountAvgDailySpend * 0.10;
}

/**
 * Determines severity based on budget ratio and COS condition.
 *
 * Critical:  budget > 5x peak AND COS >= target * 1.20
 * Elevated:  budget > 3x peak AND COS >= target * 1.20
 * Monitor:   budget > 3x peak AND COS > target (any amount)
 *
 * Returns null if no threshold is met.
 */
function classifySeverity(
  budgetRatio: number,
  cosRatio: number | null,
): Severity | null {
  const cosAboveTargetBy20 = cosRatio !== null && cosRatio >= 1.20;
  const cosAboveTarget = cosRatio !== null && cosRatio > 1.0;

  if (budgetRatio > 5 && cosAboveTargetBy20) return 'Critical';
  if (budgetRatio > 3 && cosAboveTargetBy20) return 'Elevated';
  if (budgetRatio > 3 && cosAboveTarget) return 'Monitor';

  return null;
}

export function detectHighSpendRisk(
  accountId: string,
  accountName: string,
  campaigns: Map<string, CampaignSpendData>,
  cosTargets: Map<string, number>, // tier_name → target COS (e.g. 0.25 for 25%)
): DetectionResult {
  // Calculate account-level average daily spend across all non-brand campaigns
  let accountTotalSpend = 0;
  const accountActiveDays = new Set<string>();

  for (const data of campaigns.values()) {
    for (const row of data.dailyRows) {
      if (row.cost > 0) {
        accountTotalSpend += row.cost;
        accountActiveDays.add(row.date);
      }
    }
  }

  const accountAvgDailySpend = accountActiveDays.size > 0
    ? accountTotalSpend / accountActiveDays.size
    : 0;

  const flaggedCampaigns: FlaggedCampaign[] = [];

  for (const data of campaigns.values()) {
    const peakDailySpend = getPeakDailySpend(data.dailyRows);

    if (peakDailySpend === 0) continue;
    if (!passesMinSpendGate(peakDailySpend, accountAvgDailySpend)) continue;
    if (data.dailyBudget === 0) continue;

    const budgetRatio = data.dailyBudget / peakDailySpend;
    if (budgetRatio <= 3) continue; // below any threshold

    // Match COS target via API-fetched reporting labels (stripped of reporting_ prefix)
    const targetCos = findTargetCosFromLabels(data.labels, cosTargets);
    const totalCost = data.dailyRows.reduce((s, r) => s + r.cost, 0);
    const totalRevenue = data.dailyRows.reduce((s, r) => s + r.conversionValue, 0);
    const currentCos = totalRevenue > 0 ? totalCost / totalRevenue : null;
    const cosRatio = currentCos !== null && targetCos !== null ? currentCos / targetCos : null;

    const severity = classifySeverity(budgetRatio, cosRatio);
    if (!severity) continue;

    flaggedCampaigns.push({
      campaignId: data.campaignId,
      campaignName: data.campaignName,
      dailyBudget: data.dailyBudget,
      peakDailySpend,
      suggestedBudget: Math.round(peakDailySpend * 3 * 100) / 100,
      budgetRatio: Math.round(budgetRatio * 10) / 10,
      severity,
      currentCos,
      targetCos,
      cosRatio,
    });
  }

  // Sort by peak daily spend descending (highest-spend campaigns first)
  flaggedCampaigns.sort((a, b) => b.peakDailySpend - a.peakDailySpend);

  return { accountId, accountName, flaggedCampaigns };
}

/**
 * Finds the COS target for a campaign using its API-fetched labels.
 * Labels are already stripped of the reporting_ prefix and match tier_name in reporting_targets.
 * Returns the first match, or null if no label matches any configured target.
 */
function findTargetCosFromLabels(
  labels: string[],
  cosTargets: Map<string, number>,
): number | null {
  for (const label of labels) {
    const target = cosTargets.get(label);
    if (target !== undefined) return target;
  }
  return null;
}
