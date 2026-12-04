// apps/server/src/modules/checks/checks/duplicate-reporting-label/check.test.ts
//
// The spec's flagging and run-outcome tables. The detection path has never fired live on Google
// (0 of 12,010 campaigns, 3 Oct 2026), so every branch is proven here.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, DuplicateReportingLabelPayload, GoogleAdsAccountTarget } from '@argos/types';
import { duplicateReportingLabelCheck as check } from './check';

const { managerStatuses, query } = vi.hoisted(() => ({ managerStatuses: vi.fn(), query: vi.fn() }));

vi.mock('../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../services/google-ads')>('../../services/google-ads');
  return {
    asError: actual.asError,
    customerStatusName: actual.customerStatusName,
    describeGoogleAdsError: actual.describeGoogleAdsError,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
    googleAdsCustomer: () => ({ query: (gaql: string) => query(gaql) }),
  };
});
vi.mock('../../services/targets', () => ({
  accountEntityId: (id: string) => `customers/${id}`,
  listGoogleAdsAccountTargets: async () => [],
}));
vi.mock('../../../../config/env', () => ({ default: {} }));

const ENABLED = 2;
const PAUSED = 3;
const REMOVED = 4;

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-05T07:00:00Z') };
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Client', accountRef: '123', customerId: '123',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Site' }],
};
const withStatus = (status: number) =>
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status, descriptiveName: 'Acct' }]]));

const LABELS = [
  ['customers/123/labels/1', 'reporting_Comp I&T (A)'],
  ['customers/123/labels/2', 'reporting_All Compatible (B)'],
  ['customers/123/labels/3', 'reporting_Brand'],
  ['customers/123/labels/4', 'StatBid'],
  ['customers/123/labels/5', 'Reporting_Upper'], // case-sensitive: not a reporting label
];
const camp = (id: number, status: number, labelIds: number[]) => ({
  campaign: { id, name: `Campaign ${id}`, status, labels: labelIds.map((l) => `customers/123/labels/${l}`) },
});

/** Answers each GAQL query by its FROM clause; cost may be a map or an error. */
function account(campaigns: ReturnType<typeof camp>[], cost: Record<number, number> | Error = {}) {
  query.mockImplementation(async (gaql: string) => {
    if (gaql.includes('FROM label')) return LABELS.map(([resource_name, name]) => ({ label: { resource_name, name } }));
    if (gaql.includes('metrics.cost_micros')) {
      if (cost instanceof Error) throw cost;
      return Object.entries(cost).map(([id, micros]) => ({ campaign: { id: Number(id) }, metrics: { cost_micros: micros } }));
    }
    return campaigns;
  });
}
const findingOf = (result: Awaited<ReturnType<typeof check.evaluate>>) => ('findings' in result ? result.findings[0] : undefined);

beforeEach(() => {
  managerStatuses.mockReset();
  query.mockReset();
  withStatus(ENABLED);
});

describe('duplicate_reporting_label', () => {
  it('raises medium on ENABLED duplicates with spend, listing paused ones separately', async () => {
    account(
      [camp(1, ENABLED, [1, 2, 4]), camp(2, ENABLED, [1, 2]), camp(3, PAUSED, [1, 2]), camp(4, ENABLED, [3]), camp(5, ENABLED, [3, 5])],
      { 1: 4_000_000_000, 2: 180_400_000, 3: 5_000_000 },
    );
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = findingOf(result)!;
    expect(finding.severity).toBe('medium');
    expect(finding.entityId).toBe('customers/123');
    expect(finding.discriminator).toBeUndefined();
    expect(finding.title).toBe('Site: 2 campaigns carry two reporting_ labels each, so $4,180 of 30-day spend is counted under two tiers');
    expect(finding.measures).toEqual({ duplicate_campaign_count: 2, affected_spend_30d: 4180.4 });
    expect(finding.rationale).toContain('2 enabled campaigns in this account each carry reporting_Comp I&T (A) and reporting_All Compatible (B).');
    expect(finding.rationale).toContain('1 paused or removed campaign also carries duplicates');
    const payload = finding.payload as DuplicateReportingLabelPayload;
    expect(payload.campaigns.map((c) => [c.campaignId, c.status, c.spend30d])).toEqual([['1', 'ENABLED', 4000], ['2', 'ENABLED', 180.4]]);
    expect(payload.campaigns[0]!.reportingLabels).toEqual(['reporting_Comp I&T (A)', 'reporting_All Compatible (B)']);
    expect(payload.inactiveCampaigns).toEqual([
      { campaignId: '3', campaignName: 'Campaign 3', status: 'PAUSED', reportingLabels: ['reporting_Comp I&T (A)', 'reporting_All Compatible (B)'], spend30d: 5 },
    ]);
    expect(payload.spendUnavailableReason).toBeNull();
  });

  it('uses the singular, counts an unspent campaign as $0, and says "more than one" for three labels', async () => {
    account([camp(1, ENABLED, [1, 2, 3])]);
    const finding = findingOf(await check.evaluate(target, ctx))!;
    expect(finding.title).toBe('Site: 1 campaign carries more than one reporting_ label, so $0 of 30-day spend is counted under more than one tier');
    expect(finding.measures).toEqual({ duplicate_campaign_count: 1, affected_spend_30d: 0 });
  });

  it('opens as partial without affected_spend_30d when the cost query fails', async () => {
    account([camp(1, ENABLED, [1, 2])], new Error('cost down'));
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial', '30-day cost unavailable: cost down');
    const finding = findingOf(result)!;
    expect(finding.title).toBe('Site: 1 campaign carries two reporting_ labels');
    expect(finding.measures).toEqual({ duplicate_campaign_count: 1 });
    const payload = finding.payload as DuplicateReportingLabelPayload;
    expect(payload.campaigns[0]!.spend30d).toBeNull();
    expect(payload.spendUnavailableReason).toBe('cost down');
  });

  it('raises nothing when duplicates are only on paused or removed campaigns (success)', async () => {
    account([camp(1, PAUSED, [1, 2]), camp(2, REMOVED, [1, 3]), camp(3, ENABLED, [1])]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('is clean when every campaign has at most one reporting_ label, without reading cost', async () => {
    account([camp(1, ENABLED, [1, 4]), camp(2, ENABLED, [2, 5]), camp(3, ENABLED, [])]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(query.mock.calls.some(([gaql]) => String(gaql).includes('metrics.cost_micros'))).toBe(false);
  });

  it('fails when the label query fails (never an empty map)', async () => {
    query.mockImplementation(async (gaql: string) => {
      if (gaql.includes('FROM label')) throw { errors: [{ error_code: { authorization_error: 2 }, message: 'denied' }] };
      return [camp(1, ENABLED, [1, 2])];
    });
    await expect(check.evaluate(target, ctx)).rejects.toThrow('Label or campaign query failed: authorization_error=2: denied');
  });

  it('fails when the campaign query fails', async () => {
    query.mockImplementation(async (gaql: string) => {
      if (gaql.includes('FROM label')) return [];
      throw new Error('campaigns down');
    });
    await expect(check.evaluate(target, ctx)).rejects.toThrow('campaigns down');
  });

  it('fails when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it.each([0, 1, 3, 4, 5])('skips account status %i without querying it', async (status) => {
    withStatus(status);
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
    expect(query).not.toHaveBeenCalled();
  });

  it('skips an account missing from the manager', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});
