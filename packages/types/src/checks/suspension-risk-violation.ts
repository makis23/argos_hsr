// packages/types/src/checks/suspension-risk-violation.ts
//
// Types for Suspension Risk Policy Violation (paid_search.suspension_risk_violation): a live
// Google Ads ad or asset carrying a policy topic Google issues strikes or suspensions for.

import type { CheckTarget } from './index';

/** One run per Google Ads account and website. */
export interface SuspensionRiskTarget extends CheckTarget {
  /** Digits only. Also the accountRef. */
  customerId: string;
  /** This website's google_accounts row is ended (end date today or earlier, within the 7-day grace). */
  ended: boolean;
  /** The account serves several in-scope websites; campaign-bound items count only under their site_ label. */
  sharedAccount: boolean;
}

export type SuspensionRiskSurface = 'ad' | 'pmax_asset' | 'account_asset' | 'campaign_asset' | 'ad_group_asset';

/** three_strikes: Google's strike system. egregious: suspension on detection, without warning. */
export type SuspensionRiskTier = 'three_strikes' | 'egregious';

/** One live, not-approved item read from one of the five surfaces. */
export interface SuspensionRiskItem {
  surface: SuspensionRiskSurface;
  /** The ad id, or the asset link's resource name. */
  itemId: string;
  /** Null for an account-linked asset. */
  campaignId: string | null;
  campaignName: string | null;
  /** The ad group or asset group. */
  groupName: string | null;
  approvalStatus: string;
  topics: Array<{ topic: string; type: string }>;
}

export interface SuspensionRiskSample {
  surface: SuspensionRiskSurface;
  campaignName: string | null;
  groupName: string | null;
  itemId: string;
  topic: string;
  entryType: string;
  approvalStatus: string;
}

/** Stored as the suspension_risk_violation issue payload. */
export interface SuspensionRiskPayload {
  /** Formatted 123-456-7890: Policy Manager can't be deep-linked, so the specialist switches by ID. */
  customerId: string;
  descriptiveName: string | null;
  topics: Array<{ topic: string; tier: SuspensionRiskTier; publishedPolicy: string; liveItems: number }>;
  /** Up to 20 rows, one per item and listed topic. */
  samples: SuspensionRiskSample[];
  rowsBeyondSample: number;
  /** Topics on live items in this run that are not on the list: recorded for review, never flagged. */
  unlistedTopics: string[];
  /** Surfaces that failed on a partial run; the counts cover only the others. */
  failedSurfaces: SuspensionRiskSurface[];
}
