// apps/server/src/modules/checks/checks/conflicting-negative-keywords/detection.test.ts
//
// The shared detection (modules/shared/negative-keywords/google-ads.ts) with its queries stubbed:
// scope by ad group / campaign / attached list, the [SB] filter, isBlocked per match type, the
// identifiers findConflicts adds, and that the SEM report's rows keep their original 7 fields.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { googleAdsConflictingNegativesService as service } from '../../../shared/negative-keywords/google-ads';

vi.mock('../../../../config/env', () => ({ default: {} }));

const positive = (id: number, adGroupId: number, campaignId: number, campaignName: string, text: string, matchType: number) => ({
  campaign: { id: campaignId, name: campaignName },
  ad_group: { id: adGroupId, name: `AG${adGroupId}` },
  ad_group_criterion: { keyword: { text, match_type: matchType }, resource_name: `customers/1/adGroupCriteria/${adGroupId}~${id}`, criterion_id: id },
});

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(service, 'getAccountInfo').mockResolvedValue({ status: 2, name: 'Acct' });
  vi.spyOn(service, 'getEnabledPositiveKeywords').mockResolvedValue([
    positive(900, 55, 7, '[SB] Desk', 'Desk Rack', 2),
    positive(901, 56, 8, '[SB] Other', '+leather +phone holster', 4),
    positive(902, 57, 9, 'Not SB', 'desk rack', 2),
  ]);
  vi.spyOn(service, 'getAdGroupNegativeKeywords').mockResolvedValue([
    { campaign: { id: 7 }, ad_group: { id: 55 }, ad_group_criterion: { keyword: { text: 'rack', match_type: 4 }, resource_name: 'agc/55~1' } },
    { campaign: { id: 8 }, ad_group: { id: 56 }, ad_group_criterion: { keyword: { text: 'desk rack', match_type: 2 }, resource_name: 'agc/56~2' } },
  ]);
  vi.spyOn(service, 'getCampaignNegativeKeywords').mockResolvedValue([
    { campaign: { id: 7 }, campaign_criterion: { keyword: { text: 'rack desk', match_type: 3 }, resource_name: 'cc/7~3' } },
    { campaign: { id: 8 }, campaign_criterion: { keyword: { text: 'phone holster', match_type: 3 }, resource_name: 'cc/8~4' } },
  ]);
  vi.spyOn(service, 'getNegativeListKeywords').mockResolvedValue([
    { campaignId: 7, listName: '[SB] List', text: 'desk rack', matchType: '2', sharedSetId: 31, resourceName: 'sc/31~5' },
    { campaignId: 9, listName: '[SB] List', text: 'desk rack', matchType: '2', sharedSetId: 31, resourceName: 'sc/31~5' },
  ]);
});

describe('findConflicts', () => {
  it('matches each [SB] positive against the negatives in its own ad group, campaign and attached lists', async () => {
    const { conflicts, positivesConsidered } = await service.findConflicts('1');
    expect(positivesConsidered).toBe(2);
    expect(conflicts.map((c) => [c.blockedKeyword, c.negativeResourceName, c.negativeLevel])).toEqual([
      ['Desk Rack', 'agc/55~1', 'ad_group'], // broad: every word present
      ['Desk Rack', 'sc/31~5', 'shared_set'], // exact: equal after lower-casing
      ['+leather +phone holster', 'cc/8~4', 'campaign'], // phrase: contiguous run, '+' stripped from the positive
    ]);
    expect(conflicts[1]).toMatchObject({
      campaignId: '7', adGroupId: '55', positiveCriterionId: '900',
      positiveResourceName: 'customers/1/adGroupCriteria/55~900', sharedSetId: '31', sharedSetName: '[SB] List',
    });
  });

  it('strips "+" from the negative only when asked (the check), not for the SEM report', async () => {
    vi.spyOn(service, 'getCampaignNegativeKeywords').mockResolvedValue([
      { campaign: { id: 7 }, campaign_criterion: { keyword: { text: '+desk +rack', match_type: 3 }, resource_name: 'cc/7~6' } },
    ]);
    const levels = async (options?: { stripNegativePlus: boolean }) =>
      (await service.findConflicts('1', options)).conflicts.filter((c) => c.negativeLevel === 'campaign').map((c) => c.negativeResourceName);
    expect(await levels()).toEqual([]);
    expect(await levels({ stripNegativePlus: true })).toEqual(['cc/7~6']);
  });

  it('asks the negative queries for enabled criteria only when asked (the check)', async () => {
    await service.findConflicts('1');
    expect(service.getAdGroupNegativeKeywords).toHaveBeenLastCalledWith('1', undefined);
    await service.findConflicts('1', { enabledNegativesOnly: true });
    expect(service.getAdGroupNegativeKeywords).toHaveBeenLastCalledWith('1', true);
    expect(service.getCampaignNegativeKeywords).toHaveBeenLastCalledWith('1', true);
  });

  it('keeps the SEM report rows to their original fields', async () => {
    const result = await service.checkConflictingNegativeKeywords('1');
    expect(result.skipped).toBe(false);
    expect(Object.keys(result.conflicts[0]!).sort()).toEqual(
      ['adGroupName', 'blockedKeyword', 'blockedMatchType', 'campaignName', 'negativeKeyword', 'negativeMatchType', 'negativeSource'],
    );
    expect(result.conflicts[0]?.negativeSource).toBe('Ad Group: AG55');
  });

  it('still reports no [SB] keywords to the SEM report as skipped', async () => {
    vi.spyOn(service, 'getEnabledPositiveKeywords').mockResolvedValue([positive(902, 57, 9, 'Not SB', 'desk rack', 2)]);
    expect(await service.checkConflictingNegativeKeywords('1')).toMatchObject({ skipped: true, conflicts: [] });
  });
});
