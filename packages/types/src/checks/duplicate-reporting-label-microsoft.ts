// packages/types/src/checks/duplicate-reporting-label-microsoft.ts
//
// Types for the duplicate-reporting-label-microsoft check: Microsoft Ads campaigns carrying two
// or more `reporting_` labels, read from Campaign Management v13 (spec 968949784).

import type { AdsAccountWebsite } from './account-health';

/** A Microsoft Ads campaign with its `reporting_` labels, as read from Campaign Management. */
export interface MicrosoftLabelledCampaign {
  campaignId: string;
  campaignName: string;
  /** Microsoft's own Status: Active, Paused, BudgetPaused, BudgetAndManualPaused, Suspended… */
  status: string;
  /** Every `reporting_` label on the campaign, HTML-decoded, sorted. */
  reportingLabels: string[];
}

/** One account's Campaign Management read. */
export interface MicrosoftAccountLabels {
  /** Campaigns read from GetCampaignsByAccountId. */
  campaignsChecked: number;
  /** Campaigns with two or more distinct `reporting_` labels, any status. */
  duplicates: MicrosoftLabelledCampaign[];
}

/** One Microsoft Ads campaign carrying two or more `reporting_` labels. */
export interface MicrosoftDuplicateLabelCampaign {
  campaignId: string;
  campaignName: string;
  /** Microsoft's own Status: Active, Paused, BudgetPaused, BudgetAndManualPaused, Suspended… */
  status: string;
  /** Every `reporting_` label on the campaign, HTML-decoded, sorted. */
  reportingLabels: string[];
  /** Last-30-day spend in the account currency; null when the spend report failed or wasn't run. */
  spend30d: number | null;
}

/** Stored as the duplicate_reporting_label_microsoft issue payload. */
export interface DuplicateReportingLabelMicrosoftPayload {
  /** bing_accounts.id, digits only. */
  accountId: string;
  /** Active campaigns with duplicates: the issue. Same layout as the Google twin's payload. */
  campaigns: MicrosoftDuplicateLabelCampaign[];
  /** Non-Active campaigns with duplicates (Paused, BudgetPaused, Suspended…): not the issue. */
  inactiveCampaigns: MicrosoftDuplicateLabelCampaign[];
  /** Campaigns read from GetCampaignsByAccountId. */
  campaignsChecked: number;
  /** Why spend30d is null, when the spend report failed (the run is partial). */
  spendUnavailableReason: string | null;
  websites: AdsAccountWebsite[];
}
