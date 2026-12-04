// apps/server/src/modules/checks/checks/duplicate-reporting-label-microsoft/services/campaign-labels.ts
//
// Every campaign in a Microsoft Ads account with its `reporting_` labels, read from Campaign
// Management v13 the spec's way (entity-first): GetCampaignsByAccountId for every campaign type,
// GetLabelAssociationsByEntityIds in batches of 100, then GetLabelsByIds for the distinct label
// ids in batches of 100. No date window, so a campaign that never served is still read.
//
// Any faulted call — including one association batch of the ~75 on the largest account — throws
// (microsoftAdsSoap throws on faults and PartialErrors). Carrying on would under-count duplicates
// and report a clean account, the legacy handler's defect.

import type { MicrosoftAccountLabels, MicrosoftLabelledCampaign } from '@argos/types';
import { arrayOfLong, MicrosoftAdsError, microsoftAdsSoap, xmlElements, xmlText } from '../../../services/microsoft-ads';

/** GetCampaignsByAccountId returns Search only unless asked; this is every v13 CampaignType. */
export const ALL_CAMPAIGN_TYPES = 'Search Shopping DynamicSearchAds Audience Hotel PerformanceMax App';
export const BATCH_SIZE = 100;
export const REPORTING_PREFIX = 'reporting_';

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

interface Campaign {
  campaignId: string;
  campaignName: string;
  status: string;
}

async function listCampaigns(accountId: string, accessToken: string): Promise<Campaign[]> {
  const text = await microsoftAdsSoap({
    service: 'campaign_management',
    action: 'GetCampaignsByAccountId',
    accountId,
    accessToken,
    body: `<AccountId>${accountId}</AccountId><CampaignType>${ALL_CAMPAIGN_TYPES}</CampaignType>`,
  });
  return xmlElements(text, 'Campaign').map((block) => {
    // A Campaign's own Id, Name and Status precede any nested element with those names.
    const campaignId = xmlText(block, 'Id');
    const status = xmlText(block, 'Status');
    if (!campaignId || !/^\d+$/.test(campaignId) || !status) {
      throw new MicrosoftAdsError(`GetCampaignsByAccountId returned a campaign without Id or Status (account ${accountId})`, 'GetCampaignsByAccountId');
    }
    return { campaignId, campaignName: xmlText(block, 'Name') ?? '', status };
  });
}

/** campaign id → label ids. */
async function labelAssociations(accountId: string, accessToken: string, campaignIds: string[]): Promise<Map<string, Set<string>>> {
  const byCampaign = new Map<string, Set<string>>();
  for (const batch of chunks(campaignIds, BATCH_SIZE)) {
    const text = await microsoftAdsSoap({
      service: 'campaign_management',
      action: 'GetLabelAssociationsByEntityIds',
      accountId,
      accessToken,
      body: `<EntityIds>${arrayOfLong(batch)}</EntityIds><EntityType>Campaign</EntityType>`,
    });
    for (const block of xmlElements(text, 'LabelAssociation')) {
      const entityId = xmlText(block, 'EntityId');
      const labelId = xmlText(block, 'LabelId');
      if (!entityId || !labelId) {
        throw new MicrosoftAdsError(`GetLabelAssociationsByEntityIds returned an association without EntityId or LabelId (account ${accountId})`, 'GetLabelAssociationsByEntityIds');
      }
      const set = byCampaign.get(entityId) ?? new Set<string>();
      set.add(labelId);
      byCampaign.set(entityId, set);
    }
  }
  return byCampaign;
}

/** label id → decoded name, for every id asked. A label id that comes back unnamed throws. */
async function labelNames(accountId: string, accessToken: string, labelIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const batch of chunks(labelIds, BATCH_SIZE)) {
    const text = await microsoftAdsSoap({
      service: 'campaign_management',
      action: 'GetLabelsByIds',
      accountId,
      accessToken,
      body: `<LabelIds>${arrayOfLong(batch)}</LabelIds><PageInfo><Index>0</Index><Size>1000</Size></PageInfo>`,
    });
    for (const block of xmlElements(text, 'Label')) {
      const id = xmlText(block, 'Id');
      const name = xmlText(block, 'Name');
      if (id && name !== null) names.set(id, name);
    }
  }
  const missing = labelIds.filter((id) => !names.has(id));
  if (missing.length > 0) {
    throw new MicrosoftAdsError(`GetLabelsByIds did not return ${missing.length} label(s), e.g. ${missing[0]} (account ${accountId})`, 'GetLabelsByIds');
  }
  return names;
}

export async function readAccountLabels(accountId: string, accessToken: string): Promise<MicrosoftAccountLabels> {
  const campaigns = await listCampaigns(accountId, accessToken);
  if (campaigns.length === 0) return { campaignsChecked: 0, duplicates: [] };

  const associations = await labelAssociations(accountId, accessToken, campaigns.map((c) => c.campaignId));
  const labelIds = [...new Set([...associations.values()].flatMap((set) => [...set]))];
  const names = labelIds.length > 0 ? await labelNames(accountId, accessToken, labelIds) : new Map<string, string>();

  const duplicates: MicrosoftLabelledCampaign[] = [];
  for (const campaign of campaigns) {
    const ids = associations.get(campaign.campaignId);
    if (!ids) continue;
    const reportingLabels = [...new Set([...ids].map((id) => names.get(id)!).filter((name) => name.startsWith(REPORTING_PREFIX)))].sort();
    if (reportingLabels.length >= 2) duplicates.push({ ...campaign, reportingLabels });
  }
  return { campaignsChecked: campaigns.length, duplicates };
}
