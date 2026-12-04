// packages/types/src/checks/duplicate-reporting-label.ts
//
// Types for the duplicate-reporting-label check (Google Ads): campaigns carrying more than one
// `reporting_` label, so every cost-of-sale alert reading them matches an ambiguous tier.

import type { AdsAccountWebsite } from './account-health';

/** One Google Ads campaign as read by the check, any status. */
export interface GoogleCampaignReportingLabels {
  campaignId: string;
  campaignName: string;
  /** enums.CampaignStatus value. */
  status: number;
  /** `reporting_` label names on the campaign. */
  reportingLabels: string[];
}

/** One campaign carrying two or more `reporting_` labels. */
export interface DuplicateReportingLabelCampaign {
  campaignId: string;
  campaignName: string;
  /** enums.CampaignStatus word: ENABLED, PAUSED, REMOVED… */
  status: string;
  /** Every `reporting_` label on the campaign, full names. */
  reportingLabels: string[];
  /** 30-day cost in the account currency; null when the cost query failed. */
  spend30d: number | null;
}

/** Stored as the duplicate_reporting_label issue payload. */
export interface DuplicateReportingLabelPayload {
  customerId: string;
  descriptiveName: string | null;
  /** ENABLED campaigns with duplicates: the issue. */
  campaigns: DuplicateReportingLabelCampaign[];
  /** Paused or removed campaigns with duplicates: not the issue, until one is resumed. */
  inactiveCampaigns: DuplicateReportingLabelCampaign[];
  /** Why spend30d is null, when the cost query failed. */
  spendUnavailableReason: string | null;
  /** Alerts and screens known to group campaigns by `reporting_` label (code search, 5 Oct 2026). */
  labelReaders: string[];
  websites: AdsAccountWebsite[];
}
