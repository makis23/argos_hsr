// packages/types/src/checks/campaign-without-negative-list-microsoft.ts
//
// Types for the campaign-without-negative-list-microsoft check
// (paid_search.campaign_without_negative_list_microsoft): one target per Microsoft Ads account
// (MicrosoftAdsAccountTarget), one issue per Active [SB] campaign with no negative keyword list
// associated.

/** A campaign as returned by GetCampaignsByAccountId. */
export interface MicrosoftNegativeListCampaign {
  /** Campaign Id (it is also the issue's entity id). */
  campaignId: string;
  name: string;
  /** e.g. 'Active', 'Paused', 'BudgetPaused'. */
  status: string;
  /** Campaign Management CampaignType, e.g. 'Search', 'PerformanceMax'. */
  campaignType: string;
}

/** Stored as the issue payload. */
export interface CampaignWithoutNegativeListMicrosoftPayload {
  campaignId: string;
  campaignName: string;
  /** Display name, e.g. 'Performance Max'. */
  campaignType: string;
  /** Microsoft Ads customer account id (bing_accounts.id, digits only). */
  accountId: string;
  clientName: string;
  websiteName: string;
  /** Campaign spend over the last 30 days, in the account currency. */
  cost30d: number;
  /** Names of the negative keyword lists the account owns, so the reader can see which to associate. */
  negativeListsAvailable: string[];
}
