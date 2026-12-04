// packages/types/src/ab-testing/campaign-touch-contrast.ts

/**
 * Retrospective touched vs untouched campaign contrast around a treatment date.
 * Association / DiD-ish only — never Tier A (no randomization) or Tier B (no forecast).
 */

export type CampaignTouchCausalityTier = 'C' | 'D';

export interface CampaignTouchContrastRequest {
  websiteId: number;
  /** Peak edit day (YYYY-MM-DD). After window starts on this day. */
  treatmentDate: string;
  /** Sunday week to scan for material edits. Defaults to Sunday of treatmentDate. */
  weekStart?: string;
  /** Calendar days before treatmentDate (exclusive of treatment). Default 28. */
  beforeDays?: number;
  /** Calendar days from treatmentDate inclusive. Default 28. */
  afterDays?: number;
}

export interface CampaignTouchPeriodMetrics {
  days: number;
  /** Days with any cost or conversion value. */
  activeDays: number;
  convValue: number;
  conversions: number;
  cost: number;
  clicks: number;
  /** Daily averages (totals / days). */
  convValuePerDay: number;
  conversionsPerDay: number;
  costPerDay: number;
  clicksPerDay: number;
}

export interface CampaignTouchEditSample {
  changeDateTime: string;
  userEmail: string | null;
  operationType: string;
  resourceType: string;
  description: string;
}

export interface CampaignTouchRow {
  campaignId: string;
  campaignName: string | null;
  channelType: string | null;
  group: 'touched' | 'untouched';
  materialEditCount: number;
  sampleEdits: CampaignTouchEditSample[];
  before: CampaignTouchPeriodMetrics;
  after: CampaignTouchPeriodMetrics;
  /** Raw % change in convValuePerDay (null if before was 0). */
  rawConvValuePct: number | null;
  rawCostPct: number | null;
}

export interface CampaignTouchPoolSummary {
  campaignCount: number;
  before: CampaignTouchPeriodMetrics;
  after: CampaignTouchPeriodMetrics;
  rawConvValuePct: number | null;
  rawCostPct: number | null;
}

export interface CampaignTouchContrastResult {
  websiteId: number;
  treatmentDate: string;
  weekStart: string;
  weekEndExclusive: string;
  beforeStart: string;
  beforeEnd: string;
  afterStart: string;
  afterEnd: string;
  beforeDays: number;
  afterDays: number;
  /** Campaigns with ≥1 material edit (budget/status/tROAS/CPC) in the week. */
  touched: CampaignTouchRow[];
  /** Campaigns with cost or CV in the metrics window, not in touched. */
  untouched: CampaignTouchRow[];
  /** Material edits that could not be mapped to a campaign_id. */
  unresolvedEditCount: number;
  touchedPool: CampaignTouchPoolSummary;
  untouchedPool: CampaignTouchPoolSummary;
  /**
   * DiD-ish on daily CV: (touched raw %) − (untouched raw %).
   * Null when either side lacks a usable before baseline.
   */
  didConvValuePct: number | null;
  didCostPct: number | null;
  causalityTier: CampaignTouchCausalityTier;
  /**
   * False when after window is too short, touched has no before CV,
   * or unresolved edits swamp the mapped set — discard DiD, do not act on %.
   */
  usable: boolean;
  /** Why usable is false (empty when usable). */
  refuseReasons: string[];
  /**
   * Earliest material Ads edit we hold for this site. A before window that starts earlier than
   * this cannot tell "left alone" from "edited before we were watching".
   */
  changeHistoryStart: string | null;
  /** Left-alone share of both pools' before-period conversion value (0–1), for the size gate. */
  controlShareOfBeforeCv: number | null;
  /**
   * Edited share of the same total (0–1). Carried separately rather than derived as 1 - control:
   * the refusal text names a side, and a reader shown the wrong side's number reads the refusal as
   * the opposite of what happened.
   */
  touchedShareOfBeforeCv: number | null;
  /** Plain ops notes — gates, empty control, etc. */
  notes: string[];
}
