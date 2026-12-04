// apps/server/src/modules/jobs/alerts/high-budget-ratio/services/detection.ts
import { CampaignBudgetRow } from './google-ads';

const BUDGET_RATIO_THRESHOLD = 5;
const MIN_DAILY_BUDGET = 10;
const MIN_DAYS_WITH_SPEND = 2;

export interface FlaggedCampaign {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  dailyBudget: number;
  avgDailySpend: number;
  budgetRatio: number;
  suggestedBudget: number;
}

export interface DetectionResult {
  accountId: string;
  accountName: string;
  flaggedCampaigns: FlaggedCampaign[];
  totalExcessBudget: number;
}

export function detectHighBudgetRatio(
  accountId: string,
  accountName: string,
  campaigns: Map<string, CampaignBudgetRow>,
): DetectionResult {
  const flaggedCampaigns: FlaggedCampaign[] = [];

  for (const data of campaigns.values()) {
    if (data.isShared) continue;
    if (data.dailyBudget < MIN_DAILY_BUDGET) continue;

    // days only contains rows with cost > 0 (GAQL filtered)
    if (data.days.length < MIN_DAYS_WITH_SPEND) continue;

    const totalCost = data.days.reduce((s, d) => s + d.cost, 0);
    const avgDailySpend = totalCost / data.days.length;
    if (avgDailySpend <= 0) continue;

    const budgetRatio = data.dailyBudget / avgDailySpend;
    if (budgetRatio <= BUDGET_RATIO_THRESHOLD) continue;

    const suggestedBudget = Math.round(avgDailySpend * BUDGET_RATIO_THRESHOLD);

    flaggedCampaigns.push({
      campaignId: data.campaignId,
      campaignName: data.campaignName,
      campaignType: data.campaignType,
      dailyBudget: data.dailyBudget,
      avgDailySpend,
      budgetRatio,
      suggestedBudget,
    });
  }

  flaggedCampaigns.sort((a, b) => b.budgetRatio - a.budgetRatio);

  const totalExcessBudget = flaggedCampaigns.reduce(
    (s, c) => s + (c.dailyBudget - c.suggestedBudget),
    0,
  );

  return { accountId, accountName, flaggedCampaigns, totalExcessBudget };
}
