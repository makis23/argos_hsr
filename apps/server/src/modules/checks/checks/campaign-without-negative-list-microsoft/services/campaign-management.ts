// apps/server/src/modules/checks/checks/campaign-without-negative-list-microsoft/services/campaign-management.ts
//
// The Campaign Management v13 reads this check makes per account (spec, Data sources):
//   GetCampaignsByAccountId for Search, Shopping and PerformanceMax, no status filter;
//   GetSharedEntityAssociationsByEntityIds (Campaign → NegativeKeywordList) in batches of 100;
//   GetSharedEntities for the account's negative keyword list names (payload only).
//
// The legacy handler called GetSharedEntityAssociationsByCampaignIds, which is not a v13
// operation, so every account faulted and the run read as an all-clear. The request here is the
// contract's: <EntityIds> as an ArrayOflong in the Serialization/Arrays namespace.
//
// The shared-entity operations fault with 1029 CampaignServiceCustomerIdHasToBeSpecified unless
// the CustomerId header is sent, so they send the manager customer id as the legacy alerts do.
//
// Every faulted call, including one association batch, throws (microsoftAdsSoap throws on faults
// and PartialErrors): the run fails and closes nothing.

import type { MicrosoftNegativeListCampaign } from '@argos/types';
import env from '../../../../../config/env';
import { arrayOfLong, MicrosoftAdsError, microsoftAdsSoap, xmlElements, xmlEscape, xmlText } from '../../../services/microsoft-ads';

/** Spec, Data sources: the three types the legacy alert requests. */
export const CAMPAIGN_TYPES = 'Search Shopping PerformanceMax';
export const BATCH_SIZE = 100;

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export async function listCampaigns(accountId: string, accessToken: string): Promise<MicrosoftNegativeListCampaign[]> {
  const text = await microsoftAdsSoap({
    service: 'campaign_management',
    action: 'GetCampaignsByAccountId',
    accountId,
    accessToken,
    body: `<AccountId>${xmlEscape(accountId)}</AccountId><CampaignType>${CAMPAIGN_TYPES}</CampaignType>`,
  });
  return xmlElements(text, 'Campaign').map((block) => {
    // A Campaign's own Id, Name and Status precede any nested element with those names.
    const campaignId = xmlText(block, 'Id');
    const status = xmlText(block, 'Status');
    if (!campaignId || !/^\d+$/.test(campaignId) || !status) {
      throw new MicrosoftAdsError(`GetCampaignsByAccountId returned a campaign without Id or Status (account ${accountId})`, 'GetCampaignsByAccountId');
    }
    return { campaignId, name: xmlText(block, 'Name') ?? '', status, campaignType: xmlText(block, 'CampaignType') ?? 'Unknown' };
  });
}

/** Ids of the given campaigns with at least one NegativeKeywordList association. */
export async function campaignsWithNegativeList(accountId: string, accessToken: string, campaignIds: string[]): Promise<Set<string>> {
  const covered = new Set<string>();
  for (const batch of chunks(campaignIds, BATCH_SIZE)) {
    const text = await microsoftAdsSoap({
      service: 'campaign_management',
      action: 'GetSharedEntityAssociationsByEntityIds',
      accountId,
      customerId: env.BING_ADS_CUSTOMER_ID,
      accessToken,
      body:
        `<EntityIds>${arrayOfLong(batch)}</EntityIds>` +
        '<EntityType>Campaign</EntityType>' +
        '<SharedEntityType>NegativeKeywordList</SharedEntityType>',
    });
    for (const block of xmlElements(text, 'SharedEntityAssociation')) {
      const entityId = xmlText(block, 'EntityId');
      if (!entityId) {
        throw new MicrosoftAdsError(
          `GetSharedEntityAssociationsByEntityIds returned an association without EntityId (account ${accountId})`,
          'GetSharedEntityAssociationsByEntityIds',
        );
      }
      covered.add(entityId);
    }
  }
  return covered;
}

/** Names of the negative keyword lists the account owns, sorted. */
export async function negativeListNames(accountId: string, accessToken: string): Promise<string[]> {
  const text = await microsoftAdsSoap({
    service: 'campaign_management',
    action: 'GetSharedEntities',
    accountId,
    customerId: env.BING_ADS_CUSTOMER_ID,
    accessToken,
    body: '<SharedEntityType>NegativeKeywordList</SharedEntityType>',
  });
  return xmlElements(text, 'SharedEntity')
    .map((block) => xmlText(block, 'Name'))
    .filter((name): name is string => name !== null)
    .sort((a, b) => a.localeCompare(b));
}
