// packages/types/src/checks/high-spend-risk-nonbrand.ts
//
// Types for the high-spend-risk-nonbrand check (paid_search.high_spend_risk_nonbrand): one target
// per Google Ads account (GoogleAdsAccountTarget), one issue per ENABLED non-brand, non-PMax
// campaign whose daily budget is more than three times its biggest day, while it runs over its
// cost-of-sale target.

export interface HighSpendRiskDay {
  date: string;
  cost: number;
  /** Raw conversions value, before the conversion-lag gross-up. */
  conversionValue: number;
}

export interface HighSpendRiskCampaign {
  campaignId: string;
  /** customers/{customer_id}/campaigns/{campaign_id} — the issue's entity id. */
  resourceName: string;
  name: string;
  /** 'SEARCH' | 'SHOPPING' | … — never 'PERFORMANCE_MAX', which the query excludes. */
  channelType: string;
  dailyBudget: number;
  /** reporting_ tier names with the prefix stripped — the reporting_targets key. */
  tierLabels: string[];
  days: HighSpendRiskDay[];
}

/** days-ago → multiplier. The search factor; see the note in detect.ts. */
export type HighSpendRiskLagFactors = Map<number, number>;

/** A usable cost-of-sale target: a tier name on a website. */
export interface HighSpendRiskTierTarget {
  websiteId: number;
  tierName: string;
  /** A fraction, e.g. 0.30 for a 30% target. Never 0, and never 1 or more. */
  target: number;
}

/** Why a campaign past the ratio gate was not raised. Recorded, never flagged. */
export type HighSpendRiskSkipReason =
  | 'no_target'
  | 'excluded_tier_marker'
  | 'no_revenue'
  | 'at_target';

export interface HighSpendRiskSkipped {
  campaignName: string;
  reason: HighSpendRiskSkipReason;
  tierName: string | null;
}

export interface HighSpendRiskFinding {
  campaign: HighSpendRiskCampaign;
  /** The biggest single day of spend in the window. */
  peakDailySpend: number;
  /** The date that peak fell on, so a reader can check what caused it. */
  peakDate: string;
  budgetToPeakRatio: number;
  /** Daily budget minus three times the peak day. The primary measure. */
  budgetHeadroom: number;
  /** Cost of sale over the window, on lag-adjusted revenue. */
  currentCos: number;
  targetCos: number;
  /** currentCos / targetCos. Always above 1, because the issue is not raised at or under target. */
  cosRatio: number;
  tierName: string;
  websiteId: number;
}

/** Stored as the high_spend_risk_nonbrand issue payload. */
export interface HighSpendRiskPayload {
  accountId: string;
  clientName: string;
  websiteName: string;
  campaignId: string;
  campaignName: string;
  channelType: string;
  campaignUrl: string;
  currentDailyBudget: number;
  peakDailySpend: number;
  peakDate: string;
  /** Three times the peak day, rounded. What to cap the budget near. */
  suggestedDailyBudget: number;
  budgetToPeakRatio: number;
  currentCos: number;
  targetCos: number;
  tierName: string;
  /**
   * The account's average daily spend over the window, across NON-BRAND non-PMax campaigns, and
   * the 10% floor derived from it. Carried because the floor is what the single finding in the
   * portfolio clears by $5.62, so a reader should be able to see how close it was.
   */
  accountAverageDailySpend: number;
  accountShareFloor: number;
  /** Campaigns past the ratio gate that were not raised, and why. */
  skipped: HighSpendRiskSkipped[];
}

export interface HighSpendRiskDetection {
  findings: HighSpendRiskFinding[];
  skipped: HighSpendRiskSkipped[];
  accountAverageDailySpend: number;
}

/** The account's cost-of-sale targets, as the check reads them. */
export interface HighSpendRiskTargets {
  /** Usable targets, pinned website first, as cpc-spike resolves a shared account. */
  usable: HighSpendRiskTierTarget[];
  /** Tier name to its raw numeric target, including the >= 1 markers that are rejected. */
  raw: Map<string, number>;
  anyRows: boolean;
}
