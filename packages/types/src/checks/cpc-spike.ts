// packages/types/src/checks/cpc-spike.ts
//
// Types for the CPC spike check (paid_search.cpc_spike): one target per Google Ads account
// (GoogleAdsAccountTarget), one issue per enabled non-Performance Max campaign whose cost per
// click over the last 7 days has risen sharply against its prior 30-day baseline.

/** One campaign-day row from the Google Ads daily pull (cost > 0 only). */
export interface CpcSpikeDay {
  /** 'YYYY-MM-DD'. */
  date: string;
  /** Account currency. */
  cost: number;
  clicks: number;
  /** Conversion value, lag-adjusted when the account has a conversion_lag_automation row for that day. */
  revenue: number;
}

/** One campaign with its daily rows, oldest first. */
export interface CpcSpikeCampaign {
  campaignId: string;
  name: string;
  /** enums.AdvertisingChannelType value. */
  channelType: number;
  /** The campaign's reporting_ labels with the prefix stripped, in the order Google returns them. */
  tiers: string[];
  days: CpcSpikeDay[];
}

/** One usable reporting_targets row (target parsed to a positive fraction, e.g. 0.05 = 5%). */
export interface CpcSpikeTierTarget {
  websiteId: number;
  tierName: string;
  target: number;
}

/** conversion_lag_automation multipliers for one days-ago value. */
export interface CpcSpikeLagFactor {
  search: number;
  shopping: number;
}

export type CpcSpikeTrend = 'rising' | 'recovering' | 'stable';

/** 'label': a reporting_ label matched a tier; 'blended': the average of every tier on the account's websites. */
export type CpcSpikeTargetSource = 'label' | 'blended';

/** Stored as the cpc_spike issue payload. Money in the account currency; COS values are fractions. */
export interface CpcSpikePayload {
  customerId: string;
  campaignId: string;
  campaignName: string;
  /** enums.AdvertisingChannelType name, e.g. 'SHOPPING'. */
  channelType: string;
  /** 'YYYY-MM-DD' first and last day of the 7-day detection window. */
  windowStart: string;
  windowEnd: string;
  /** 'YYYY-MM-DD' first day of the 30-day baseline. */
  baselineStart: string;
  cpcCurrent: number;
  cpcBaseline: number;
  cpcChangePct: number;
  clicks7d: number;
  spend7d: number;
  /** What the detection clicks would have cost at the baseline CPC. */
  spendAtBaselineCpc: number;
  extraSpend7d: number;
  /** Standard deviations above the baseline daily-CPC mean; 999 for a flat baseline; null when the baseline has fewer than 7 days with clicks (gate skipped). */
  zScore: number | null;
  baselineDaysWithClicks: number;
  /** Revenue per click; null when that window earned nothing. */
  vpcCurrent: number | null;
  vpcBaseline: number | null;
  vpcChangePct: number | null;
  /** First two days of the detection window against the last two; null with fewer than 4 days. */
  trend: CpcSpikeTrend | null;
  /** Trailing days of the window with CPC more than 30% above baseline. */
  consecutiveDaysElevated: number;
  /** Detection-window cost of sale; null when the window earned nothing. */
  cos: number | null;
  targetCos: number | null;
  targetSource: CpcSpikeTargetSource | null;
  /** The matched reporting_targets tier; null for the blended fallback or no target. */
  tierName: string | null;
  cosRatio: number | null;
  /** The account has conversion_lag_automation rows, so recent revenue was grossed up. */
  lagAdjusted: boolean;
  /** Set when the targets or lag table could not be read: cost of sale is not judged and severity is low. */
  cosUnavailableReason: string | null;
  isBrandCampaign: boolean;
}

/** What detection needs besides the campaign itself. */
export interface CpcSpikeDetectContext {
  customerId: string;
  windowStart: string;
  windowEnd: string;
  baselineStart: string;
  /** Usable tier targets for the account's websites, pinned website first; null when reporting_targets could not be read. */
  tiers: CpcSpikeTierTarget[] | null;
  /** The run's pinned website: the blended fallback averages only its tiers. */
  websiteId: number;
  lagAdjusted: boolean;
  /** Set when targets or lag could not be read: cost of sale is not judged (severity low). */
  cosUnavailableReason: string | null;
}

/** A campaign that cleared every gate. */
export interface CpcSpikeDetection {
  severity: 'high' | 'medium' | 'low';
  payload: CpcSpikePayload;
}
