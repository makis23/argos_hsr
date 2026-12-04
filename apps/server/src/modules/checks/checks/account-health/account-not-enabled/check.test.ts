// apps/server/src/modules/checks/checks/account-health/account-not-enabled/check.test.ts
//
// The spec's flagging and run-outcome tables. The live portfolio only has CANCELED accounts
// that refuse the campaign count; the other branches are proven here.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, GoogleAdsAccountTarget } from '@argos/types';
import { accountNotEnabledCheck as check } from './check';

const { managerStatuses, countEnabledCampaigns } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  countEnabledCampaigns: vi.fn(),
}));

vi.mock('../../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../../services/google-ads')>('../../../services/google-ads');
  return {
    customerStatusName: actual.customerStatusName,
    describeGoogleAdsError: actual.describeGoogleAdsError,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
    countEnabledCampaigns: (...args: unknown[]) => countEnabledCampaigns(...args),
  };
});
vi.mock('../../../services/issue-age', () => ({ issueAge: async () => ({ days: 1, firstSeenDate: '2026-10-02' }) }));
vi.mock('../../../services/targets', () => ({
  accountEntityId: (id: string) => `customers/${id}`,
  listGoogleAdsAccountTargets: async () => [],
}));
vi.mock('../../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-02T12:00:00Z') };
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Client', accountRef: '123', customerId: '123',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Site' }],
};
const withStatus = (status: number) =>
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status, descriptiveName: 'Acct' }]]));

beforeEach(() => {
  managerStatuses.mockReset();
  countEnabledCampaigns.mockReset();
});

describe('account_not_enabled', () => {
  it('raises a critical issue with the campaign count when it can be read', async () => {
    withStatus(4); // SUSPENDED
    countEnabledCampaigns.mockResolvedValue(18);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.severity).toBe('critical');
    expect(finding?.entityId).toBe('customers/123');
    expect(finding?.title).toBe('Site: Google Ads account suspended, 18 campaigns stopped');
    expect(finding?.measures).toEqual({ days_not_enabled: 1, campaigns_stopped: 18 });
  });

  it('uses the singular for one campaign', async () => {
    withStatus(5); // CLOSED
    countEnabledCampaigns.mockResolvedValue(1);
    const result = await check.evaluate(target, ctx);
    expect('findings' in result && result.findings[0]?.title).toBe('Site: Google Ads account closed, 1 campaign stopped');
  });

  it('opens on the status alone as a partial run when the count is refused', async () => {
    withStatus(3); // CANCELED
    countEnabledCampaigns.mockRejectedValue({ errors: [{ error_code: { authorization_error: 24 }, message: 'not enabled' }] });
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('Site: Google Ads account cancelled and not serving');
    expect(finding?.severity).toBe('critical');
    expect(finding?.measures).toEqual({ days_not_enabled: 1 });
  });

  it('still raises critical when the account has no enabled campaigns, without a count', async () => {
    withStatus(4);
    countEnabledCampaigns.mockResolvedValue(0);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.severity).toBe('critical');
    expect(finding?.title).toBe('Site: Google Ads account suspended and not serving');
    expect(finding?.measures).toEqual({ days_not_enabled: 1 });
    expect(finding?.payload).toMatchObject({ campaignsStopped: 0 });
  });

  it('declares issue class anomaly', () => {
    expect(check.meta.issue.issueClass).toBe('anomaly');
  });

  it('is clean on ENABLED without querying the account', async () => {
    withStatus(2);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(countEnabledCampaigns).not.toHaveBeenCalled();
  });

  it.each([0, 1])('skips status %i', async (status) => {
    withStatus(status);
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('skips an account missing from the manager', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('fails when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });
});
