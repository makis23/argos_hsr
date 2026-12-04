// apps/server/src/modules/checks/checks/account-health/payment-problem-microsoft/check.test.ts
//
// The spec's flagging table, row by row in its order, plus severity, titles and run recording.
// The live portfolio (2 and 6 Oct 2026) has every account Active and ClearFinancialStatus, so the
// raising branches are proven here only (pre-launch test 2 is a launch gate).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, MicrosoftAccountStatus, MicrosoftAdsAccountTarget, PaymentProblemMicrosoftPayload } from '@argos/types';
import { paymentProblemMicrosoftCheck as check } from './check';

const { getAccountStatus, issueAge } = vi.hoisted(() => ({ getAccountStatus: vi.fn(), issueAge: vi.fn() }));

vi.mock('../../../services/microsoft-ads', () => ({
  microsoftAdsAccessToken: async () => 'tok',
  getAccountStatus: (...args: unknown[]) => getAccountStatus(...args),
}));
vi.mock('../../../services/issue-age', () => ({ issueAge: (...args: unknown[]) => issueAge(...args) }));
vi.mock('../../../services/targets', () => ({ listMicrosoftAdsAccountTargets: async () => [] }));
vi.mock('../../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-06T06:25:00Z') };
const target: MicrosoftAdsAccountTarget = {
  clientId: 1, websiteId: 4505, websiteName: 'MonkeySports.com', clientName: 'MonkeySports', accountRef: '14092', accountId: '14092',
  ended: false, websites: [{ websiteId: 4505, websiteName: 'MonkeySports.com' }],
};
const withStatus = (lifeCycleStatus: string | null, financialStatus: string | null, pauseReason: number | null = null) =>
  getAccountStatus.mockResolvedValue({
    accountId: '14092', lifeCycleStatus, financialStatus, pauseReason, pauseReasonRaw: pauseReason === null ? null : String(pauseReason),
    accountName: 'Acct', parentCustomerId: '9', rawExcerpt: '<GetAccountResponse/>',
  } satisfies MicrosoftAccountStatus);
const findingOf = (result: Awaited<ReturnType<typeof check.evaluate>>) => ('findings' in result ? result.findings[0] : undefined);
const clean = { findings: [], sourceDataAsof: ctx.startedAt };

beforeEach(() => {
  getAccountStatus.mockReset();
  issueAge.mockReset().mockResolvedValue({ days: 1, firstSeenDate: '2026-10-06' });
});

describe('payment_problem_microsoft', () => {
  it('declares the spec definition', () => {
    expect(check.meta.issue).toMatchObject({
      checkKey: 'paid_search.payment_problem_microsoft', module: 'paid_search', area: 'account_health', issueClass: 'anomaly',
      grain: 'account', sourceSystem: 'microsoft_ads', primaryMeasureKey: 'days_with_payment_problem', staleAfterDays: 3, blocksTrust: false,
    });
  });

  it.each(['Hold', 'TaxOnHold'])('raises Active + %s at high, stage hold', async (financial) => {
    withStatus('Active', financial);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = findingOf(result)!;
    expect(finding.entityId).toBe('bing/14092');
    expect(finding.severity).toBe('high');
    expect(finding.title).toBe('MonkeySports.com: Payment problem at Microsoft, hold seen 1 day ago');
    expect(finding.measures).toEqual({ days_with_payment_problem: 1 });
    const payload = finding.payload as PaymentProblemMicrosoftPayload;
    expect(payload).toMatchObject({ stage: 'hold', lifeCycleStatus: 'Active', financialStatus: financial, clientName: 'MonkeySports', firstSeenPaymentProblem: '2026-10-06' });
    expect(payload.accountUrl).toBe('https://ui.ads.microsoft.com/campaign/vnext/overview?aid=14092&cid=9');
  });

  it.each([
    ['PauseReason 2, clear balance', 'ClearFinancialStatus', 2],
    ['PauseReason 4', null, 4],
    ['Hold with PauseReason 1', 'Hold', 1],
    ['Hold with no PauseReason', 'Hold', null],
  ])('raises Pause with %s at critical, stage paused', async (_label, financial, reason) => {
    withStatus('Pause', financial, reason);
    issueAge.mockResolvedValue({ days: 6, firstSeenDate: '2026-10-01' });
    const finding = findingOf(await check.evaluate(target, ctx))!;
    expect(finding.severity).toBe('critical');
    expect(finding.title).toBe('MonkeySports.com: Payment problem at Microsoft, account paused, first seen 6 days ago');
    expect(finding.measures).toEqual({ days_with_payment_problem: 6 });
    expect(finding.rationale).toContain('We first saw the problem on 2026-10-01');
    expect(finding.payload).toMatchObject({ stage: 'paused' });
  });

  it.each([
    ['Active', 'ClearFinancialStatus', null],
    ['Pause', 'ClearFinancialStatus', 1],
    ['Pause', 'ClearFinancialStatus', null],
    ['Active', 'UserHold', null],
    ['Active', 'WriteOff', null],
    ['Active', 'CreditWarning', null],
  ])('records %s + %s as success with no findings (closes)', async (life, financial, reason) => {
    withStatus(life, financial, reason);
    expect(await check.evaluate(target, ctx)).toEqual(clean);
  });

  it.each(['Proposed', 'PendingCreditCheck', 'SoldToOnly', 'SomethingNew', null])('skips Active + %s with the raw value', async (financial) => {
    withStatus('Active', financial);
    const result = await check.evaluate(target, ctx);
    expect('skipped' in result && result.skipped).toContain(`AccountFinancialStatus=${financial ?? 'missing'}`);
  });

  it.each([
    ['Pause', 'TaxOnHold', 1],
    ['Pause', 'UserHold', null],
    ['Suspended', 'Hold', null],
    ['Suspended', 'ClearFinancialStatus', null],
  ])('skips %s + %s, so an open payment issue survives the account being switched off', async (life, financial, reason) => {
    withStatus(life, financial, reason);
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('skipped');
    expect('skipped' in result && result.skipped).toContain(`AccountLifeCycleStatus=${life}`);
  });

  it.each(['Draft', 'Inactive', 'Pending', 'Unheard'])('skips lifecycle %s', async (life) => {
    withStatus(life, 'WriteOff');
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('skips a missing lifecycle status with the raw response (pre-launch test 8)', async () => {
    withStatus(null, 'Hold');
    expect(await check.evaluate(target, ctx)).toEqual({ skipped: 'GetAccount returned no AccountLifeCycleStatus: <GetAccountResponse/>' });
  });

  it('fails on a 1001 fault, never a success (pre-launch test 6)', async () => {
    getAccountStatus.mockRejectedValue(new Error('GetAccount fault: 1001 Invalid client data'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('1001');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual(clean);
    expect(getAccountStatus).not.toHaveBeenCalled();
  });
});
