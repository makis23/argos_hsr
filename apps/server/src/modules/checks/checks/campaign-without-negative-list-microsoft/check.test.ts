// apps/server/src/modules/checks/checks/campaign-without-negative-list-microsoft/check.test.ts
//
// The spec's filters, severity band, run-outcome table and title form.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, MicrosoftAdsAccountTarget } from '@argos/types';
import { campaignWithoutNegativeListMicrosoftCheck as check } from './check';

const { listCampaigns, campaignsWithNegativeList, negativeListNames, campaignSpend30d } = vi.hoisted(() => ({
  listCampaigns: vi.fn(),
  campaignsWithNegativeList: vi.fn(),
  negativeListNames: vi.fn(),
  campaignSpend30d: vi.fn(),
}));

vi.mock('../../services/microsoft-ads', () => ({ microsoftAdsAccessToken: async () => 'tok' }));
vi.mock('./services/campaign-management', () => ({
  listCampaigns: (...args: unknown[]) => listCampaigns(...args),
  campaignsWithNegativeList: (...args: unknown[]) => campaignsWithNegativeList(...args),
  negativeListNames: (...args: unknown[]) => negativeListNames(...args),
}));
vi.mock('./services/spend', () => ({ campaignSpend30d: (...args: unknown[]) => campaignSpend30d(...args) }));
vi.mock('../../services/targets', () => ({ listMicrosoftAdsAccountTargets: async () => [] }));
vi.mock('../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-05T05:20:00Z') };
const target: MicrosoftAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Royal Swimming Pools', clientName: 'Royal', accountRef: '555', accountId: '555',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Royal Swimming Pools' }],
};
const campaign = (campaignId: string, name: string, campaignType = 'Search', status = 'Active') => ({ campaignId, name, status, campaignType });
const findingsOf = (result: Awaited<ReturnType<typeof check.evaluate>>) => ('findings' in result ? result.findings : []);

beforeEach(() => {
  for (const fn of [listCampaigns, campaignsWithNegativeList, negativeListNames, campaignSpend30d]) fn.mockReset();
  negativeListNames.mockResolvedValue(['[SB] Brand Negatives', '[SB] Standard']);
  campaignSpend30d.mockResolvedValue(new Map());
});

describe('campaign_without_negative_list_microsoft', () => {
  it('raises one issue per uncovered campaign, with severity on the $1,000 band', async () => {
    listCampaigns.mockResolvedValue([
      campaign('1', '[SB] Tier B: Shopping - US', 'Shopping'),
      campaign('2', '[SB] Tier B: Non-Brand Search (Winter Covers) - US'),
      campaign('3', '[SB] Tier A: Covered'),
      campaign('4', '[SB] Tier A: Performance Max (Brand Adjacent) (AC) - US', 'PerformanceMax'),
      campaign('5', '[SB] Tier C: Exactly 1000'),
    ]);
    campaignsWithNegativeList.mockResolvedValue(new Set(['3']));
    campaignSpend30d.mockResolvedValue(new Map([['1', 1845.456], ['2', 110], ['4', 210], ['5', 1000], ['99', 5000]]));
    const findings = findingsOf(await check.evaluate(target, ctx));
    expect(findings.map((f) => [f.entityId, f.severity])).toEqual([['1', 'high'], ['2', 'medium'], ['4', 'medium'], ['5', 'high']]);
    expect(campaignsWithNegativeList).toHaveBeenCalledWith('555', 'tok', ['1', '2', '3', '4', '5']);
    const first = findings[0]!;
    expect(first.title).toBe(
      'Royal Swimming Pools: campaign “[SB] Tier B: Shopping - US” has no negative keyword list associated, and spent $1,845 over the last 30 days',
    );
    expect(first.measures).toEqual({ cost_30d: 1845.46, negative_lists_available: 2 });
    expect(first.payload).toEqual({
      campaignId: '1', campaignName: '[SB] Tier B: Shopping - US', campaignType: 'Shopping', accountId: '555',
      clientName: 'Royal', websiteName: 'Royal Swimming Pools', cost30d: 1845.46,
      negativeListsAvailable: ['[SB] Brand Negatives', '[SB] Standard'],
    });
    expect(first.rationale).toMatch(/^This campaign spent \$1,845 over the last 30 days with no negative keyword list associated/);
    expect(first).not.toHaveProperty('discriminator');
    expect((findings[2]!.payload as { campaignType: string }).campaignType).toBe('Performance Max');
  });

  it('treats a campaign with no spend row as $0, medium', async () => {
    listCampaigns.mockResolvedValue([campaign('1', '[SB] Tier B: Idle')]);
    campaignsWithNegativeList.mockResolvedValue(new Set());
    negativeListNames.mockResolvedValue([]);
    const finding = findingsOf(await check.evaluate(target, ctx))[0];
    expect(finding?.severity).toBe('medium');
    expect(finding?.measures).toEqual({ cost_30d: 0, negative_lists_available: 0 });
    expect(finding?.title).toContain('spent $0 over the last 30 days');
    expect(finding?.rationale).toContain('owns no negative keyword list');
  });

  it('considers only Active campaigns named [SB]… without the word cos (case-insensitive), whatever the type', async () => {
    listCampaigns.mockResolvedValue([
      campaign('1', 'Brand - US'),
      campaign('2', '[SB] Tier B: Paused', 'Search', 'Paused'),
      campaign('3', '[SB] Tier B: Budget paused', 'Search', 'BudgetPaused'),
      campaign('4', '[SB] Tier Brand: High COS Terms - US/CA'),
      campaign('5', '[sb] lower-case prefix', 'Shopping'),
      campaign('6', 'Tier B: [SB] not a prefix'),
      campaign('7', '[SB] Tier B: Odd type', 'Audience'),
      campaign('8', '[SB] Tier ExCOS: Tactical PMax'),
    ]);
    campaignsWithNegativeList.mockResolvedValue(new Set());
    expect(findingsOf(await check.evaluate(target, ctx)).map((f) => f.entityId)).toEqual(['5', '7', '8']);
    expect(campaignsWithNegativeList).toHaveBeenCalledWith('555', 'tok', ['5', '7', '8']);
  });

  it('succeeds with no findings when every considered campaign is covered, without reading spend or lists', async () => {
    listCampaigns.mockResolvedValue([campaign('1', '[SB] Tier A: X')]);
    campaignsWithNegativeList.mockResolvedValue(new Set(['1']));
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(campaignSpend30d).not.toHaveBeenCalled();
    expect(negativeListNames).not.toHaveBeenCalled();
  });

  it('succeeds with no findings (closes) when no Active [SB] campaign survives the filters', async () => {
    listCampaigns.mockResolvedValue([campaign('1', 'Not ours'), campaign('2', '[SB] Tier B: X', 'Search', 'Paused'), campaign('3', '[SB] COS')]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(campaignsWithNegativeList).not.toHaveBeenCalled();
  });

  it('succeeds with no findings when the account returns no campaigns at all', async () => {
    listCampaigns.mockResolvedValue([]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it.each(['listCampaigns', 'campaignsWithNegativeList', 'negativeListNames', 'campaignSpend30d'] as const)(
    'fails (throws, never an all-clear) when %s fails',
    async (which) => {
      listCampaigns.mockResolvedValue([campaign('1', '[SB] Tier B: X')]);
      campaignsWithNegativeList.mockResolvedValue(new Set());
      ({ listCampaigns, campaignsWithNegativeList, negativeListNames, campaignSpend30d })[which].mockRejectedValue(
        new Error('GetSharedEntityAssociationsByEntityIds fault: ContractFilter mismatch'),
      );
      await expect(check.evaluate(target, ctx)).rejects.toThrow('ContractFilter');
    },
  );

  it('closes on an account ended in Client Management within the grace window, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(listCampaigns).not.toHaveBeenCalled();
  });

  it('matches the spec definition', () => {
    expect(check.meta.issue).toMatchObject({
      checkKey: 'paid_search.campaign_without_negative_list_microsoft',
      module: 'paid_search', area: 'structure_hygiene', issueClass: 'absence', grain: 'campaign',
      sourceSystem: 'microsoft_ads', primaryMeasureKey: 'cost_30d', staleAfterDays: 10,
    });
    expect(check.meta.defaultSchedule.frequency).toBe('weekly');
  });
});
