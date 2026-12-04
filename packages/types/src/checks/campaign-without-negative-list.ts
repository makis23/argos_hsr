// packages/types/src/checks/campaign-without-negative-list.ts
//
// Types for the campaign-without-negative-list check (paid_search.campaign_without_negative_list_google):
// one target per Google Ads account (GoogleAdsAccountTarget), one issue per [SB] campaign with no
// enabled shared negative keyword list attached.

/** An ENABLED campaign as read from the account. */
export interface NegativeListCampaign {
  /** campaign.id as a string (it is also the issue's entity id). */
  campaignId: string;
  name: string;
  /** enums.AdvertisingChannelType value. */
  channelType: number;
}

/** Stored as the issue payload. */
export interface CampaignWithoutNegativeListPayload {
  campaignId: string;
  campaignName: string;
  /** enums.AdvertisingChannelType name, e.g. 'SEARCH'. */
  channelType: string;
  customerId: string;
  clientName: string;
  websiteName: string;
  /** Campaign cost over the last 30 days, in the account currency. */
  cost30d: number;
  /** Names of the enabled negative keyword lists the account owns, so the reader can see which to attach. */
  negativeListsAvailable: string[];
}
