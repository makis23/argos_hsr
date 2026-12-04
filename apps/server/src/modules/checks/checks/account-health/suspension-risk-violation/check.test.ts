// apps/server/src/modules/checks/checks/account-health/suspension-risk-violation/check.test.ts
//
// The spec's flagging, severity, run-recording and title rules, against mocked GAQL surfaces.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, IssueFinding, IssueRunResult, SuspensionRiskPayload, SuspensionRiskTarget } from '@argos/types';
import { suspensionRiskViolationCheck as check } from './check';

const { managerStatuses, surfaces, labels } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  /** FROM resource → rows, or an error to throw (after yielding the rows, if both). */
  surfaces: { current: {} as Record<string, { rows?: unknown[]; error?: unknown }> },
  labels: vi.fn(),
}));

vi.mock('../../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../../services/google-ads')>('../../../services/google-ads');
  return {
    describeGoogleAdsError: actual.describeGoogleAdsError,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
    googleAdsCustomer: () => ({
      query: (...args: unknown[]) => labels(...args),
      async *queryStream(gaql: string) {
        const from = /FROM\s+(\w+)/.exec(gaql)![1]!;
        const surface = surfaces.current[from] ?? {};
        for (const row of surface.rows ?? []) yield row;
        if (surface.error) throw surface.error;
      },
    }),
  };
});
vi.mock('../../../services/targets', () => ({ accountEntityId: (id: string) => `customers/${id}` }));
vi.mock('../../../../../config/database', () => ({ argosPool: {} }));
vi.mock('../../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-06T05:05:00Z') };
const target: SuspensionRiskTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Client', accountRef: '1234567890',
  customerId: '1234567890', ended: false, sharedAccount: false,
};

const ENABLED = 2;
const DISAPPROVED = 2;
const APPROVED_LIMITED = 3;
const PROHIBITED = 2;
const policy = (topics: string[], approval = DISAPPROVED) => ({
  approval_status: approval,
  policy_topic_entries: topics.map((topic) => ({ topic, type: PROHIBITED })),
});
const pmaxAsset = (id: string, topics: string[], approval = DISAPPROVED, campaignId = '1') => ({
  campaign: { id: campaignId, name: 'PMax' },
  asset_group: { id: '9', name: 'Group' },
  asset_group_asset: { resource_name: `customers/1234567890/assetGroupAssets/9~${id}~YOUTUBE_VIDEO`, policy_summary: policy(topics, approval) },
});
const ad = (id: string, topics: string[], campaignId = '1') => ({
  campaign: { id: campaignId, name: 'Search' },
  ad_group: { id: '5', name: 'AdGroup' },
  ad_group_ad: { ad: { id }, policy_summary: policy(topics) },
});
const accountAsset = (id: string, topics: string[]) => ({
  customer_asset: { resource_name: `customers/1234567890/customerAssets/${id}~SITELINK` },
  asset: { policy_summary: policy(topics) },
});
const apiError = (message: string) => ({ errors: [{ error_code: { authorization_error: 2 }, message }] });

const findings = (result: IssueRunResult): IssueFinding[] => ('findings' in result ? result.findings : []);

beforeEach(() => {
  managerStatuses.mockReset();
  managerStatuses.mockResolvedValue(new Map([['1234567890', { customerId: '1234567890', status: ENABLED, descriptiveName: 'Acct' }]]));
  labels.mockReset();
  labels.mockResolvedValue([]);
  surfaces.current = {};
});

describe('suspension_risk_violation — flagging and severity', () => {
  it('raises medium on one live item with a three-strikes topic (Outdoor Research)', async () => {
    surfaces.current = { asset_group_asset: { rows: [pmaxAsset('1', ['MISLEADING_AD_DESIGN'])] } };
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const [finding] = findings(result);
    expect(finding?.severity).toBe('medium');
    expect(finding?.entityId).toBe('customers/1234567890');
    expect(finding?.title).toBe('Site: 1 live Performance Max asset breaks the Misleading Ad Design policy');
    expect(finding?.rationale).toBe(
      'One Performance Max asset is live and carries Misleading Ad Design. Google issues strikes for this policy, and three strikes suspend the account.',
    );
    expect(finding?.measures).toEqual({ live_items_affected: 1, strike_eligible_topics_affected: 1 });
    expect((finding?.payload as SuspensionRiskPayload).customerId).toBe('123-456-7890');
  });

  it('raises high on two live items, counting APPROVED_LIMITED (Royal Swimming Pools)', async () => {
    surfaces.current = {
      asset_group_asset: {
        rows: [pmaxAsset('1', ['MISLEADING_AD_DESIGN']), pmaxAsset('2', ['MISLEADING_AD_DESIGN'], APPROVED_LIMITED)],
      },
    };
    const [finding] = findings(await check.evaluate(target, ctx));
    expect(finding?.severity).toBe('high');
    expect(finding?.title).toBe('Site: 2 live Performance Max assets break the Misleading Ad Design policy');
    expect(finding?.measures).toEqual({ live_items_affected: 2, strike_eligible_topics_affected: 1 });
    const payload = finding?.payload as SuspensionRiskPayload;
    expect(payload.topics).toEqual([
      { topic: 'MISLEADING_AD_DESIGN', tier: 'three_strikes', publishedPolicy: 'Misleading ad design', liveItems: 2 },
    ]);
    expect(payload.samples.map((s) => s.approvalStatus)).toEqual(['DISAPPROVED', 'APPROVED_LIMITED']);
  });

  it('raises high on a single item with an egregious topic', async () => {
    surfaces.current = { ad_group_ad: { rows: [ad('7', ['COMPROMISED_SITE'])] } };
    const [finding] = findings(await check.evaluate(target, ctx));
    expect(finding?.severity).toBe('high');
    expect(finding?.title).toBe('Site: 1 live ad breaks the Compromised Site policy');
    expect(finding?.rationale).toContain('without prior warning');
  });

  it('counts items across surfaces, and topics once each', async () => {
    surfaces.current = {
      ad_group_ad: { rows: [ad('7', ['GUNS', 'DESTINATION_NOT_WORKING'])] },
      customer_asset: { rows: [accountAsset('3', ['CLICKBAIT', 'GUNS'])] },
    };
    const [finding] = findings(await check.evaluate(target, ctx));
    expect(finding?.title).toBe('Site: 2 live items break 2 suspension-risk policies');
    expect(finding?.measures).toEqual({ live_items_affected: 2, strike_eligible_topics_affected: 2 });
    expect((finding?.payload as SuspensionRiskPayload).unlistedTopics).toEqual(['DESTINATION_NOT_WORKING']);
  });

  it('records but does not flag topics off the list, whatever the entry type', async () => {
    surfaces.current = { asset_group_asset: { rows: [pmaxAsset('1', ['RECREATIONAL_DRUGS', 'DESTINATION_NOT_WORKING'])] } };
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('caps the payload at 20 sample rows', async () => {
    surfaces.current = { ad_group_ad: { rows: Array.from({ length: 23 }, (_, i) => ad(String(i), ['CLICKBAIT'])) } };
    const payload = findings(await check.evaluate(target, ctx))[0]?.payload as SuspensionRiskPayload;
    expect(payload.samples).toHaveLength(20);
    expect(payload.rowsBeyondSample).toBe(3);
  });
});

describe('suspension_risk_violation — shared accounts', () => {
  const shared = { ...target, sharedAccount: true };

  it('counts campaign-bound items only under this website’s site_ label, account assets on every website', async () => {
    labels.mockResolvedValue([
      { campaign: { id: '1' }, label: { name: 'site_10' } },
      { campaign: { id: '2' }, label: { name: 'site_11' } },
    ]);
    surfaces.current = {
      ad_group_ad: { rows: [ad('a', ['GUNS'], '1'), ad('b', ['GUNS'], '2'), ad('c', ['GUNS'], '3')] },
      customer_asset: { rows: [accountAsset('x', ['GUNS'])] },
    };
    const [finding] = findings(await check.evaluate(shared, ctx));
    expect(finding?.measures.live_items_affected).toBe(2); // ad a + the account asset
  });

  it('reads only account-linked assets, as partial, when the labels cannot be read', async () => {
    labels.mockRejectedValue(apiError('labels down'));
    surfaces.current = {
      ad_group_ad: { rows: [ad('a', ['GUNS'], '1')] },
      customer_asset: { rows: [accountAsset('x', ['GUNS'])] },
    };
    const result = await check.evaluate(shared, ctx);
    expect(result).toHaveProperty('partial');
    expect(findings(result)[0]?.measures.live_items_affected).toBe(1);
  });
});

describe('suspension_risk_violation — run recording', () => {
  it('is a clean success when every surface returns nothing (closes)', async () => {
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('treats NO_DATA_TO_DISPLAY as zero rows', async () => {
    surfaces.current = { ad_group_ad: { error: { errors: [{ error_code: { query_error: 'NO_DATA_TO_DISPLAY' }, message: 'NO_DATA_TO_DISPLAY' }] } } };
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('is partial when one surface fails and another returns, and can still open', async () => {
    surfaces.current = {
      ad_group_ad: { error: apiError('ads down') },
      asset_group_asset: { rows: [pmaxAsset('1', ['MISLEADING_AD_DESIGN'])] },
    };
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    const [finding] = findings(result);
    expect(finding?.rationale).toContain('this count is a floor');
    expect((finding?.payload as SuspensionRiskPayload).failedSurfaces).toEqual(['ad']);
  });

  it('is partial with no findings when a surface fails and nothing qualifies (closes nothing)', async () => {
    surfaces.current = { ad_group_ad: { error: apiError('ads down') } };
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    expect(findings(result)).toEqual([]);
  });

  it('is partial, keeping the rows, when pages returned before an error', async () => {
    surfaces.current = { ad_group_ad: { rows: [ad('1', ['CLICKBAIT'])], error: apiError('stream broke') } };
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    expect(findings(result)[0]?.measures.live_items_affected).toBe(1);
  });

  it('fails when every surface query fails', async () => {
    surfaces.current = Object.fromEntries(
      ['ad_group_ad', 'asset_group_asset', 'customer_asset', 'campaign_asset', 'ad_group_asset'].map((from) => [from, { error: apiError('no access') }]),
    );
    await expect(check.evaluate(target, ctx)).rejects.toThrow('Every surface query failed');
  });

  it.each([3, 4, 5])('records success with no findings on customer status %i, without querying the account', async (status) => {
    managerStatuses.mockResolvedValue(new Map([['1234567890', { customerId: '1234567890', status, descriptiveName: 'Acct' }]]));
    surfaces.current = { ad_group_ad: { rows: [ad('1', ['GUNS'])] } };
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it('fails when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it('skips an account missing from the manager', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });
});
