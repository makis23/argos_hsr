// apps/server/src/modules/checks/checks/campaign-without-negative-list/services/filters.ts
//
// Which ENABLED campaigns the check considers (spec, Calculation step 4): names starting [SB],
// not Demand Gen, not a COS campaign.

import { enums } from 'google-ads-api';
import type { NegativeListCampaign } from '@argos/types';

const COS_WORD = /\bcos\b/i;

/**
 * True when "cos" appears in the name as a whole word (spec, Edge Cases 2 and 3 Oct 2026). The
 * legacy bare substring also exempted NoCOS/ExCOS tiers, which are not COS campaigns, and
 * names like "Cosmetics".
 */
export function isCosExemptName(name: string): boolean {
  return COS_WORD.test(name);
}

export function isConsideredCampaign(campaign: NegativeListCampaign): boolean {
  return (
    campaign.name.trim().toLowerCase().startsWith('[sb]') &&
    campaign.channelType !== enums.AdvertisingChannelType.DEMAND_GEN &&
    !isCosExemptName(campaign.name)
  );
}
