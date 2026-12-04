// apps/server/src/modules/checks/checks/account-health/account-not-enabled-microsoft/check.test.ts
//
// The spec's flagging and run-outcome tables. The live portfolio (6 Oct 2026) has every account
// Active, so the stopped branches are proven here only (pre-launch test 2 is a launch gate).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountNotEnabledMicrosoftPayload, CheckRunContext, MicrosoftAccountStatus, MicrosoftAdsAccountTarget } from '@argos/types';
import { accountNotEnabledMicrosoftCheck as check } from './check';

const { getAccountStatus, countActiveCampaigns } = vi.hoisted(() => ({
  getAccountStatus: vi.fn(),
  countActiveCampaigns: vi.fn(),
}));

vi.mock('../../../services/microsoft-ads', () => ({
  microsoftAdsAccessToken: async () => 'tok',
  getAccountStatus: (...args: unknown[]) => getAccountStatus(...args),
}));
vi.mock('./services/campaigns', () => ({ countActiveCampaigns: (...args: unknown[]) => countActiveCampaigns(...args) }));
vi.mock('../../../services/issue-age', () => ({ issueAge: async () => ({ days: 1, firstSeenDate: '2026-10-06' }) }));
vi.mock('../../../services/targets', () => ({ listMicrosoftAdsAccountTargets: async () => [] }));
vi.mock('../../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-06T06:25:00Z') };
const target: MicrosoftAdsAccountTarget = {
  clientId: 1, websiteId: 4505, websiteName: 'MonkeySports.com', clientName: 'MonkeySports', accountRef: '14092', accountId: '14092',
  ended: false, websites: [{ websiteId: 4505, websiteName: 'MonkeySports.com' }, { websiteId: 4506, websiteName: 'Other' }],
};
const withStatus = (lifeCycleStatus: string | null, extra: Partial<MicrosoftAccountStatus> = {}) =>
  getAccountStatus.mockResolvedValue({
    accountId: '14092', lifeCycleStatus, financialStatus: 'ClearFinancialStatus', pauseReason: null, pauseReasonRaw: null,
    accountName: 'Acct', parentCustomerId: '9', rawExcerpt: '<GetAccountResponse/>', ...extra,
  });
const findingOf = (result: Awaited<ReturnType<typeof check.evaluate>>) => ('findings' in result ? result.findings[0] : undefined);

beforeEach(() => {
  getAccountStatus.mockReset();
  countActiveCampaigns.mockReset();
});

describe('account_not_enabled_microsoft', () => {
  it('declares the spec definition: anomaly, account grain, days_not_enabled', () => {
    expect(check.meta.issue).toMatchObject({
      checkKey: 'paid_search.account_not_enabled_microsoft', issueClass: 'anomaly', grain: 'account', sourceSystem: 'microsoft_ads',
      primaryMeasureKey: 'days_not_enabled', staleAfterDays: 3, blocksTrust: false,
    });
  });

  it('raises a critical issue on Suspended with the campaign count', async () => {
    withStatus('Suspended');
    countActiveCampaigns.mockResolvedValue(6);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = findingOf(result)!;
    expect(finding.entityId).toBe('bing/14092');
    expect(finding.severity).toBe('critical');
    expect(finding.title).toBe('MonkeySports.com: Microsoft Ads account suspended, 6 campaigns stopped');
    expect(finding.measures).toEqual({ days_not_enabled: 1, campaigns_stopped: 6 });
    const payload = finding.payload as AccountNotEnabledMicrosoftPayload;
    expect(payload).toMatchObject({ status: 'suspended', lifeCycleStatus: 'Suspended', campaignsStopped: 6, firstSeenNotEnabled: '2026-10-06' });
    expect(payload.websites).toHaveLength(2);
  });

  it('uses the singular for one campaign', async () => {
    withStatus('Inactive');
    countActiveCampaigns.mockResolvedValue(1);
    expect(findingOf(await check.evaluate(target, ctx))?.title).toBe('MonkeySports.com: Microsoft Ads account inactive, 1 campaign stopped');
  });

  it.each<[string, { pauseReason?: number; pauseReasonRaw?: string }]>([
    ['PauseReason 1', { pauseReason: 1, pauseReasonRaw: '1' }],
    ['no PauseReason', {}],
    ['an unparseable PauseReason', { pauseReasonRaw: 'x' }],
  ])('raises a user pause with %s at critical, as a partial run when the count is refused', async (_label, extra) => {
    withStatus('Pause', extra);
    countActiveCampaigns.mockRejectedValue(new Error('GetCampaignsByAccountId fault'));
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial', 'Campaign count unavailable: GetCampaignsByAccountId fault');
    const finding = findingOf(result)!;
    expect(finding.severity).toBe('critical');
    expect(finding.title).toBe('MonkeySports.com: Microsoft Ads account paused by user and not serving');
    expect(finding.measures).toEqual({ days_not_enabled: 1 });
    expect(finding.rationale).toBe(
      'Microsoft shows this account as paused by the user. Its campaign count could not be read. Nothing on it is serving until it is unpaused.',
    );
    expect((finding.payload as AccountNotEnabledMicrosoftPayload).pauseReason).toBe(extra.pauseReasonRaw ?? null);
  });

  it('still raises critical with 0 active campaigns, without campaigns_stopped, as a success run', async () => {
    withStatus('Suspended');
    countActiveCampaigns.mockResolvedValue(0);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = findingOf(result)!;
    expect(finding.severity).toBe('critical');
    expect(finding.title).toBe('MonkeySports.com: Microsoft Ads account suspended and not serving');
    expect(finding.measures).toEqual({ days_not_enabled: 1 });
    expect(finding.payload).toMatchObject({ campaignsStopped: 0 });
  });

  it('is clean on Active without counting campaigns', async () => {
    withStatus('Active', { financialStatus: 'Hold' });
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(countActiveCampaigns).not.toHaveBeenCalled();
  });

  it.each([
    ['PauseReason 2', { pauseReason: 2, pauseReasonRaw: '2' }],
    ['PauseReason 4', { pauseReason: 4, pauseReasonRaw: '4' }],
    ['Hold with PauseReason 1', { pauseReason: 1, pauseReasonRaw: '1', financialStatus: 'Hold' }],
  ])('leaves a billing pause (%s) to the payment check: success, no findings', async (_label, extra) => {
    withStatus('Pause', extra);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it.each(['Draft', 'Pending', 'Closed'])('skips %s with the raw value', async (status) => {
    withStatus(status);
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('skipped');
    expect('skipped' in result && result.skipped).toContain(`AccountLifeCycleStatus=${status}`);
  });

  it('skips a missing lifecycle status with the raw response', async () => {
    withStatus(null);
    expect(await check.evaluate(target, ctx)).toEqual({ skipped: 'GetAccount returned no AccountLifeCycleStatus: <GetAccountResponse/>' });
  });

  it('fails on a GetAccount fault such as 1001', async () => {
    getAccountStatus.mockRejectedValue(new Error('GetAccount fault: 1001 Invalid client data'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('1001');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(getAccountStatus).not.toHaveBeenCalled();
  });
});
