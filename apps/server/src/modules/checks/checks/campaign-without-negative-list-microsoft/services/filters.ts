// apps/server/src/modules/checks/checks/campaign-without-negative-list-microsoft/services/filters.ts
//
// Which campaigns the check considers (spec, Calculation step 3): Active, lowercased name starts
// with [sb] and does not contain "cos" as a whole word, the rule both pages settled on 3 Oct 2026
// (same as the Google twin; on Microsoft it matches the same one name as the substring).
// CampaignType is a display label only, never a filter.

import type { MicrosoftNegativeListCampaign } from '@argos/types';

export function isConsideredCampaign(campaign: MicrosoftNegativeListCampaign): boolean {
  const name = campaign.name.trim().toLowerCase();
  return campaign.status === 'Active' && name.startsWith('[sb]') && !/\bcos\b/.test(name);
}

const CAMPAIGN_TYPE_NAMES: Record<string, string> = {
  Search: 'Search',
  Shopping: 'Shopping',
  PerformanceMax: 'Performance Max',
  DynamicSearchAds: 'Dynamic Search Ads',
  Audience: 'Audience',
};

export const campaignTypeName = (type: string) => CAMPAIGN_TYPE_NAMES[type] ?? type;
