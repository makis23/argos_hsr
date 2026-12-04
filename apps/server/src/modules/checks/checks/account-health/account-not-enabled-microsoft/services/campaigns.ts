// apps/server/src/modules/checks/checks/account-health/account-not-enabled-microsoft/services/campaigns.ts
//
// How many campaigns on a Microsoft Ads account are themselves Active: the ones the account's
// status has stopped. GetCampaignsByAccountId returns Search only unless asked, so every v13
// campaign type is requested. Throws on any fault (microsoftAdsSoap), so a refused count is
// never read as 0.

import { MicrosoftAdsError, microsoftAdsSoap, xmlElements, xmlText } from '../../../../services/microsoft-ads';

const ALL_CAMPAIGN_TYPES = 'Search Shopping DynamicSearchAds Audience Hotel PerformanceMax App';

export async function countActiveCampaigns(accountId: string, accessToken: string): Promise<number> {
  const text = await microsoftAdsSoap({
    service: 'campaign_management',
    action: 'GetCampaignsByAccountId',
    accountId,
    accessToken,
    body: `<AccountId>${accountId}</AccountId><CampaignType>${ALL_CAMPAIGN_TYPES}</CampaignType>`,
  });
  let active = 0;
  for (const block of xmlElements(text, 'Campaign')) {
    // A Campaign's own Status precedes any nested element with that name.
    const status = xmlText(block, 'Status');
    if (!status) {
      throw new MicrosoftAdsError(`GetCampaignsByAccountId returned a campaign without Status (account ${accountId})`, 'GetCampaignsByAccountId');
    }
    if (status === 'Active') active++;
  }
  return active;
}
