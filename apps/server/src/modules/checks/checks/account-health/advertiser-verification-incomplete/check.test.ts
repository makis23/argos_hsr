// apps/server/src/modules/checks/checks/account-health/advertiser-verification-incomplete/check.test.ts
//
// The spec's flagging and run-outcome tables. No account in the portfolio is in a flagged
// state today, so these branches can't be proven on live data yet (spec, pre-launch test 2).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdvertiserVerificationPayload, CheckRunContext, GoogleAdsAccountTarget } from '@argos/types';
import { advertiserVerificationIncompleteCheck as check } from './check';

const { getIdentityVerification, managerStatuses } = vi.hoisted(() => ({
  getIdentityVerification: vi.fn(),
  managerStatuses: vi.fn(),
}));

vi.mock('../../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../../services/google-ads')>('../../../services/google-ads');
  return {
    googleAdsErrorNames: actual.googleAdsErrorNames,
    customerStatusName: actual.customerStatusName,
    asError: actual.asError,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
    googleAdsCustomer: () => ({ identityVerifications: { getIdentityVerification } }),
  };
});
vi.mock('../../../services/issue-age', () => ({ issueAge: async () => ({ days: 2, firstSeenDate: '2026-10-01' }) }));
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

function verification(status: string, deadline = '', actionUrl = '') {
  return {
    identity_verification: [{
      verification_program: 'ADVERTISER_IDENTITY_VERIFICATION',
      identity_verification_requirement: { verification_completion_deadline_time: deadline },
      verification_progress: { program_status: status, action_url: actionUrl },
    }],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  getIdentityVerification.mockReset();
  managerStatuses.mockReset();
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status: 2, descriptiveName: 'Acct' }]]));
});

async function run() {
  const promise = check.evaluate(target, ctx);
  promise.catch(() => {}); // rejections are asserted by the caller; avoid an unhandled one while timers run
  await vi.runAllTimersAsync();
  return promise;
}

describe('advertiser_verification_incomplete', () => {
  it('raises a high issue with the days to a future deadline', async () => {
    getIdentityVerification.mockResolvedValue(verification('PENDING_USER_ACTION', '2026-10-11 23:59:59', 'https://ads.google.com/verify'));
    const result = await run();
    expect('findings' in result && result.findings).toHaveLength(1);
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.severity).toBe('high');
    expect(finding?.entityId).toBe('customers/123');
    expect(finding?.title).toBe('Site: Advertiser verification not started, 9 days to the deadline');
    expect(finding?.measures).toEqual({ days_open: 2, days_until_deadline: 9 });
    expect((finding?.payload as AdvertiserVerificationPayload).actionUrl).toBe('https://ads.google.com/verify');
  });

  it('is medium while the deadline is more than 14 days away, high from 14 days', async () => {
    getIdentityVerification.mockResolvedValue(verification('PENDING_USER_ACTION', '2026-10-17 12:00:00'));
    let result = await run();
    expect('findings' in result && result.findings[0]?.severity).toBe('medium');
    expect('findings' in result && result.findings[0]?.measures.days_until_deadline).toBe(15);
    getIdentityVerification.mockResolvedValue(verification('PENDING_USER_ACTION', '2026-10-16 12:00:00'));
    result = await run();
    expect('findings' in result && result.findings[0]?.severity).toBe('high');
  });

  it('is high when Google rejected it, whatever the deadline', async () => {
    getIdentityVerification.mockResolvedValue(verification('FAILURE', ''));
    const result = await run();
    expect('findings' in result && result.findings[0]?.severity).toBe('high');
  });

  it('says the deadline has passed instead of printing a negative', async () => {
    getIdentityVerification.mockResolvedValue(verification('FAILURE', '2026-09-28 10:00:00'));
    const result = await run();
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('Site: Advertiser verification rejected by Google, deadline passed 4 days ago');
    expect(finding?.measures.days_until_deadline).toBe(-4);
  });

  it('leaves days_until_deadline out when Google set no deadline (empty string)', async () => {
    getIdentityVerification.mockResolvedValue(verification('PENDING_USER_ACTION', ''));
    const result = await run();
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('Site: Advertiser verification not started, no deadline set');
    expect(finding?.severity).toBe('medium');
    expect(finding?.measures).toEqual({ days_open: 2 });
    expect((finding?.payload as AdvertiserVerificationPayload).deadline).toBeNull();
  });

  it.each(['SUCCESS', 'PENDING_REVIEW'])('treats %s as a clean success', async (status) => {
    getIdentityVerification.mockResolvedValue(verification(status));
    expect(await run()).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('treats no advertiser programme as a clean success', async () => {
    getIdentityVerification.mockResolvedValue({ identity_verification: [] });
    expect(await run()).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it.each(['UNSPECIFIED', 'UNKNOWN'])('skips %s', async (status) => {
    getIdentityVerification.mockResolvedValue(verification(status));
    expect(await run()).toHaveProperty('skipped');
  });

  it('accepts numeric enum values too', async () => {
    getIdentityVerification.mockResolvedValue({
      identity_verification: [{ verification_program: 2, verification_progress: { program_status: 2 } }],
    });
    const result = await run();
    expect('findings' in result && result.findings[0]?.title).toBe('Site: Advertiser verification not started, no deadline set');
  });

  it('skips accounts refused for card billing, whether the code is a name or a number', async () => {
    getIdentityVerification.mockRejectedValueOnce({ errors: [{ error_code: { identity_verification_error: 'BILLING_NOT_ON_MONTHLY_INVOICING' } }] });
    expect(await run()).toEqual({ skipped: 'GetIdentityVerification refused: BILLING_NOT_ON_MONTHLY_INVOICING' });
    getIdentityVerification.mockRejectedValueOnce({ errors: [{ error_code: { identity_verification_error: 2 } }] });
    expect(await run()).toEqual({ skipped: 'GetIdentityVerification refused: NO_EFFECTIVE_BILLING' });
  });

  it('throws (failed run) on any other verification error', async () => {
    getIdentityVerification.mockRejectedValue({ errors: [{ error_code: { authorization_error: 2 }, message: 'denied' }] });
    await expect(run()).rejects.toThrow(/GetIdentityVerification failed: authorization_error=2: denied/);
  });

  it('skips accounts that are not enabled, without calling the API', async () => {
    managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status: 3, descriptiveName: null }]]));
    expect(await run()).toEqual({ skipped: 'Account is not enabled (customer_client.status=3 CANCELED)' });
    expect(getIdentityVerification).not.toHaveBeenCalled();
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    const result = await check.evaluate({ ...target, ended: true }, ctx);
    expect(result).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });

  it('fails when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(run()).rejects.toThrow('manager down');
  });
});
