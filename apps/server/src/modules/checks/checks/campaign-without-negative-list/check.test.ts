// apps/server/src/modules/checks/checks/campaign-without-negative-list/check.test.ts
//
// The spec's flagging, severity and run-outcome tables.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enums } from 'google-ads-api';
import type { CheckRunContext, GoogleAdsAccountTarget } from '@argos/types';
import { campaignWithoutNegativeListGoogleCheck as check } from './check';

const { managerStatuses, enabledCampaigns, campaignsWithNegativeList, negativeListNames, cost30d } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  enabledCampaigns: vi.fn(),
  campaignsWithNegativeList: vi.fn(),
  negativeListNames: vi.fn(),
  cost30d: vi.fn(),
}));

vi.mock('../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../services/google-ads')>('../../services/google-ads');
  return {
    customerStatusName: actual.customerStatusName,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
  };
});
vi.mock('./services/google-ads', () => ({
  enabledCampaigns: (...args: unknown[]) => enabledCampaigns(...args),
  campaignsWithNegativeList: (...args: unknown[]) => campaignsWithNegativeList(...args),
  negativeListNames: (...args: unknown[]) => negativeListNames(...args),
  cost30d: (...args: unknown[]) => cost30d(...args),
}));
vi.mock('../../services/targets', () => ({ listGoogleAdsAccountTargets: async () => [] }));
vi.mock('../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-05T05:10:00Z') };
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'My Binding', clientName: 'MyBinding', accountRef: '123', customerId: '123',
  ended: false, websites: [{ websiteId: 10, websiteName: 'My Binding' }],
};
const SEARCH = enums.AdvertisingChannelType.SEARCH;
const withStatus = (status: number) =>
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status, descriptiveName: 'Acct' }]]));
const campaign = (campaignId: string, name: string, channelType = SEARCH) => ({ campaignId, name, channelType });

beforeEach(() => {
  for (const fn of [managerStatuses, enabledCampaigns, campaignsWithNegativeList, negativeListNames, cost30d]) fn.mockReset();
  withStatus(enums.CustomerStatus.ENABLED);
  negativeListNames.mockResolvedValue(['[SB] Brand Negatives', '[SB] Standard']);
});

describe('campaign_without_negative_list_google', () => {
  it('raises one issue per uncovered campaign, with severity on the $1,000 band', async () => {
    enabledCampaigns.mockResolvedValue([
      campaign('1', '[SB] Tier B: Search - NonBrand- General Terms'),
      campaign('2', '[SB] Tier B: Dinolite - US'),
      campaign('3', '[SB] Tier A: Covered'),
      campaign('4', '[SB] Tier C: Exactly 1000'),
    ]);
    campaignsWithNegativeList.mockResolvedValue(new Set(['3']));
    cost30d.mockResolvedValue(new Map([['1', 3785.123], ['2', 80.4], ['4', 1000]]));
    const result = await check.evaluate(target, ctx);
    const findings = 'findings' in result ? result.findings : [];
    expect(findings.map((f) => [f.entityId, f.severity])).toEqual([['1', 'high'], ['2', 'medium'], ['4', 'high']]);
    expect(cost30d).toHaveBeenCalledWith('123', ['1', '2', '4']);
    const first = findings[0]!;
    expect(first.title).toBe(
      'My Binding: campaign “[SB] Tier B: Search - NonBrand- General Terms” has no negative keyword list attached, and spent $3,785 over the last 30 days',
    );
    expect(first.measures).toEqual({ cost_30d: 3785.12, negative_lists_available: 2 });
    expect(first.payload).toMatchObject({ campaignId: '1', channelType: 'SEARCH', customerId: '123', negativeListsAvailable: ['[SB] Brand Negatives', '[SB] Standard'] });
    expect(first).not.toHaveProperty('discriminator');
  });

  it('treats a campaign with no cost rows as $0, medium', async () => {
    enabledCampaigns.mockResolvedValue([campaign('1', '[SB] Tier B: Idle')]);
    campaignsWithNegativeList.mockResolvedValue(new Set());
    cost30d.mockResolvedValue(new Map());
    negativeListNames.mockResolvedValue([]);
    const result = await check.evaluate(target, ctx);
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.severity).toBe('medium');
    expect(finding?.measures).toEqual({ cost_30d: 0, negative_lists_available: 0 });
    expect(finding?.rationale).toContain('owns no enabled negative keyword list');
  });

  it('considers only [SB], non-Demand Gen, non-COS campaigns', async () => {
    enabledCampaigns.mockResolvedValue([
      campaign('1', 'Brand - US'),
      campaign('2', '[SB] Tier ExCOS: Tactical PMax (Non-Brand) (AC) - US'),
      campaign('3', '[SB] Tier B: Demand Gen', enums.AdvertisingChannelType.DEMAND_GEN),
      campaign('4', '[SB] Tier Brand: High COS Terms - US/CA'),
    ]);
    campaignsWithNegativeList.mockResolvedValue(new Set());
    cost30d.mockResolvedValue(new Map([['2', 12]]));
    const result = await check.evaluate(target, ctx);
    expect('findings' in result && result.findings.map((f) => f.entityId)).toEqual(['2']);
  });

  it('succeeds with no findings when every considered campaign is covered, without reading cost', async () => {
    enabledCampaigns.mockResolvedValue([campaign('1', '[SB] Tier A: X')]);
    campaignsWithNegativeList.mockResolvedValue(new Set(['1']));
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(cost30d).not.toHaveBeenCalled();
  });

  it('succeeds with no findings when no [SB] campaign survives the filters (closes)', async () => {
    enabledCampaigns.mockResolvedValue([campaign('1', 'Not ours'), campaign('2', '[SB] Tier Brand: High COS Terms')]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(campaignsWithNegativeList).not.toHaveBeenCalled();
  });

  it.each([enums.CustomerStatus.CANCELED, enums.CustomerStatus.SUSPENDED, enums.CustomerStatus.CLOSED])(
    'skips an account with status %i without querying it',
    async (status) => {
      withStatus(status);
      expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
      expect(enabledCampaigns).not.toHaveBeenCalled();
    },
  );

  it('skips an account missing from the manager', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('fails when the manager query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it.each(['enabledCampaigns', 'campaignsWithNegativeList', 'negativeListNames', 'cost30d'] as const)(
    'fails when %s fails',
    async (which) => {
      enabledCampaigns.mockResolvedValue([campaign('1', '[SB] Tier B: X')]);
      campaignsWithNegativeList.mockResolvedValue(new Set());
      cost30d.mockResolvedValue(new Map());
      ({ enabledCampaigns, campaignsWithNegativeList, negativeListNames, cost30d })[which].mockRejectedValue(new Error('PERMISSION_DENIED'));
      await expect(check.evaluate(target, ctx)).rejects.toThrow('PERMISSION_DENIED');
    },
  );

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });
});
