// apps/server/src/modules/checks/checks/campaign-without-negative-list/services/filters.test.ts
//
// The COS exemption: "cos" as a whole word (spec, 3 Oct 2026), over live names the legacy
// substring test got wrong.

import { describe, expect, it } from 'vitest';
import { enums } from 'google-ads-api';
import { isConsideredCampaign, isCosExemptName } from './filters';

describe('isCosExemptName', () => {
  it.each([
    '[SB] Tier Brand: High COS Terms - US/CA',
    '[SB] COS Search - US',
    '[SB] Tier B: Search (cos) - US',
  ])('exempts %s', (name) => {
    expect(isCosExemptName(name)).toBe(true);
  });

  it.each([
    '[SB] Tier NoCOS: YouTube Brand Lift 1 (Oct 2022) - US',
    '[SB] Tier ExCOS: Tactical PMax (Non-Brand) (AC) - US',
    '[SB] Tier exCOS: PMax Non-Menards Areas - US', // ScaffoldMart: a real issue the substring rule hid
    '[SB] Cosmetics',
    '[SB] Tier B: Costumes',
  ])('does not exempt %s', (name) => {
    expect(isCosExemptName(name)).toBe(false);
  });
});

describe('isConsideredCampaign', () => {
  const search = enums.AdvertisingChannelType.SEARCH;
  it('keeps [SB] campaigns, case-insensitively', () => {
    expect(isConsideredCampaign({ campaignId: '1', name: '[sb] Tier B: X', channelType: search })).toBe(true);
    expect(isConsideredCampaign({ campaignId: '1', name: 'Brand - US', channelType: search })).toBe(false);
  });
  it('drops Demand Gen and COS campaigns', () => {
    expect(
      isConsideredCampaign({ campaignId: '1', name: '[SB] Tier B: X', channelType: enums.AdvertisingChannelType.DEMAND_GEN }),
    ).toBe(false);
    expect(isConsideredCampaign({ campaignId: '1', name: '[SB] Tier ExCOS: X', channelType: search })).toBe(true);
    expect(isConsideredCampaign({ campaignId: '1', name: '[SB] Tier Brand: High COS Terms - US/CA', channelType: search })).toBe(false);
  });
});
