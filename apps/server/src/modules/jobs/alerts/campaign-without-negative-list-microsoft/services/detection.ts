// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-microsoft/services/detection.ts
import { RawCampaign } from './bing-ads';

const CAMPAIGN_TYPE_NAMES: Record<string, string> = {
  Search: 'Search',
  Shopping: 'Shopping',
  PerformanceMax: 'Performance Max',
  DynamicSearchAds: 'Dynamic Search Ads',
  Audience: 'Audience',
};

export interface FlaggedCampaign {
  name: string;
  type: string;
}

/**
 * Given all active [SB] campaigns and the set of campaign IDs that already
 * have a negative keyword list attached, returns those that are missing one.
 */
export function detectCampaignsWithoutNegativeList(
  campaigns: RawCampaign[],
  campaignIdsWithLists: Set<string>,
): FlaggedCampaign[] {
  return campaigns
    .filter(c => !campaignIdsWithLists.has(c.id))
    .map(c => ({
      name: c.name,
      type: CAMPAIGN_TYPE_NAMES[c.type] ?? c.type,
    }));
}