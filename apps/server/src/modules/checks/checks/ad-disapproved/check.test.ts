// apps/server/src/modules/checks/checks/ad-disapproved/check.test.ts
//
// The spec's flagging table, severity rule, run-recording table and title forms, on synthetic
// surface rows. The live portfolio raises two items, so every branch is proven here.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enums } from 'google-ads-api';
import type { AdDisapprovedItem, AdDisapprovedPayload, CheckRunContext, GoogleAdsAccountTarget, IssueFinding } from '@argos/types';
import { adDisapprovedCheck as check } from './check';
import { metricsWindow } from './detect';

const { managerStatuses, liveAds, liveAssets, itemMetrics, siteLabels, issueAge } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  liveAds: vi.fn(),
  liveAssets: vi.fn(),
  itemMetrics: vi.fn(),
  siteLabels: vi.fn(),
  issueAge: vi.fn(),
}));

vi.mock('../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../services/google-ads')>('../../services/google-ads');
  return { customerStatusName: actual.customerStatusName, managerStatuses: (...a: unknown[]) => managerStatuses(...a) };
});
vi.mock('../../services/issue-age', () => ({ issueAge: (...a: unknown[]) => issueAge(...a) }));
vi.mock('../../services/targets', () => ({ listGoogleAdsAccountTargets: async () => [] }));
vi.mock('./services/google-ads', () => ({
  liveAds: (...a: unknown[]) => liveAds(...a),
  liveAssets: (...a: unknown[]) => liveAssets(...a),
  itemMetrics: (...a: unknown[]) => itemMetrics(...a),
  siteLabels: (...a: unknown[]) => siteLabels(...a),
}));
vi.mock('../../../../config/env', () => ({ default: {} }));

const { DISAPPROVED, APPROVED, APPROVED_LIMITED, AREA_OF_INTEREST_ONLY, UNKNOWN } = enums.PolicyApprovalStatus;
const { REVIEWED, REVIEW_IN_PROGRESS, UNDER_APPEAL } = enums.PolicyReviewStatus;

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-06T12:00:00Z') };
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Client', accountRef: '1234567890', customerId: '1234567890',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Site' }],
};

let seq = 0;
function ad(over: Partial<AdDisapprovedItem> = {}): AdDisapprovedItem {
  const id = String(++seq);
  const groupId = over.groupId ?? 'g1';
  return {
    kind: 'ad', resourceName: `customers/1234567890/adGroupAds/${groupId}~${id}`, itemId: id,
    itemType: 'RESPONSIVE_SEARCH_AD', campaignId: 'c1', campaignName: 'Search', siteLabelWebsiteId: null,
    groupId, groupName: 'Backpacks', approvalStatus: DISAPPROVED, reviewStatus: REVIEWED,
    topics: [{ topic: 'DESTINATION_NOT_WORKING', type: 'PROHIBITED' }], ...over,
  };
}
function asset(over: Partial<AdDisapprovedItem> = {}): AdDisapprovedItem {
  const id = String(++seq);
  return {
    kind: 'asset', resourceName: `customers/1234567890/assetGroupAssets/ag1~${id}~YOUTUBE_VIDEO`, itemId: id,
    itemType: 'YOUTUBE_VIDEO', campaignId: 'c2', campaignName: 'PMax', siteLabelWebsiteId: null,
    groupId: 'ag1', groupName: 'All Products', approvalStatus: DISAPPROVED, reviewStatus: REVIEWED,
    topics: [{ topic: 'MISLEADING_AD_DESIGN', type: 'PROHIBITED' }], ...over,
  };
}
const approvedAd = (groupId = 'g1') => ad({ groupId, approvalStatus: APPROVED, topics: [] });

function enabled() {
  managerStatuses.mockResolvedValue(new Map([['1234567890', { customerId: '1234567890', status: enums.CustomerStatus.ENABLED, descriptiveName: 'A' }]]));
}
/** metrics by resource name; anything not listed has no rows. */
function metricsFor(byName: Record<string, { impressions: number; conversions?: number; conversionValue?: number }>) {
  itemMetrics.mockImplementation(async (_c: string, _k: string, names: string[]) =>
    new Map(names.filter((n) => byName[n]).map((n) => [n, { conversions: 0, conversionValue: 0, ...byName[n]! }])));
}
async function run() {
  const result = await check.evaluate(target, ctx);
  if (!('findings' in result)) throw new Error(`expected findings, got ${JSON.stringify(result)}`);
  return result;
}
const payloadOf = (f: IssueFinding) => f.payload as AdDisapprovedPayload;

beforeEach(() => {
  seq = 0;
  for (const m of [managerStatuses, liveAds, liveAssets, itemMetrics, siteLabels, issueAge]) m.mockReset();
  enabled();
  liveAds.mockResolvedValue([]);
  liveAssets.mockResolvedValue([]);
  itemMetrics.mockResolvedValue(new Map());
  issueAge.mockResolvedValue({ days: 1, firstSeenDate: '2026-10-06' });
});

describe('ad_disapproved: flagging', () => {
  it('raises a disapproved ad with 100+ impressions while its ad group still has an approved ad, medium without conversion value', async () => {
    const bad = ad({ campaignName: '[SB] Search' });
    liveAds.mockResolvedValue([bad, approvedAd()]);
    metricsFor({ [bad.resourceName]: { impressions: 1016 } });
    const { findings, partial } = await run();
    expect(partial).toBeUndefined();
    expect(findings).toHaveLength(1);
    const f = findings[0]!;
    expect(f.entityId).toBe(bad.resourceName);
    expect(f.severity).toBe('medium');
    expect(f.title).toBe('Site: Responsive search ad in "[SB] Search" disapproved for Destination Not Working, was serving 1,016 impressions a month');
    expect(f.measures).toEqual({ impressions_30d_before: 1016, conversions_30d_before: 0, conversion_value_30d_before: 0 });
    expect(payloadOf(f).raisedBy).toEqual(['impressions']);
    expect(payloadOf(f).accountId).toBe('123-456-7890');
    expect(payloadOf(f)).toMatchObject({ adGroupEnabledAds: 2, adGroupApprovedAds: 1 });
  });

  it('raises high when the item produced conversion value in the window', async () => {
    const bad = ad();
    liveAds.mockResolvedValue([bad, approvedAd()]);
    metricsFor({ [bad.resourceName]: { impressions: 150, conversions: 2, conversionValue: 80.456 } });
    const { findings } = await run();
    expect(findings[0]!.severity).toBe('high');
    expect(findings[0]!.measures.conversion_value_30d_before).toBe(80.46);
  });

  it('does not raise below 100 impressions when an approved ad is left (APPROVED, APPROVED_LIMITED or AREA_OF_INTEREST_ONLY)', async () => {
    for (const status of [APPROVED, APPROVED_LIMITED, AREA_OF_INTEREST_ONLY]) {
      const bad = ad();
      liveAds.mockResolvedValue([bad, ad({ approvalStatus: status, topics: [] })]);
      metricsFor({ [bad.resourceName]: { impressions: 99 } });
      expect((await run()).findings).toHaveLength(0);
    }
  });

  it('raises the only ad in its ad group at high with 0 impressions, in the ad group title form', async () => {
    const only = ad({ groupName: 'exact+broad - Easton Walk Off Nx Backpack' });
    liveAds.mockResolvedValue([only, approvedAd('other-group')]);
    const { findings } = await run();
    expect(findings).toHaveLength(1);
    const f = findings[0]!;
    expect(f.severity).toBe('high');
    expect(f.title).toBe('Site: the only ad in "exact+broad - Easton Walk Off Nx Backpack" is disapproved for Destination Not Working, so the ad group cannot serve');
    expect(f.measures.impressions_30d_before).toBe(0);
    expect(payloadOf(f).raisedBy).toEqual(['no_approved_ad']);
    expect(f.rationale).toMatch(/^This ad was the only one in its ad group\./);
  });

  it('raises every ad of an ad group where none is approved, with the "every ad" title', async () => {
    const a = ad();
    const b = ad({ reviewStatus: UNDER_APPEAL }); // excluded itself, but not approved either
    liveAds.mockResolvedValue([a, b]);
    const { findings } = await run();
    expect(findings).toHaveLength(1);
    expect(findings[0]!.title).toBe('Site: every ad in "Backpacks" is disapproved, this one for Destination Not Working, so the ad group cannot serve');
    expect(payloadOf(findings[0]!)).toMatchObject({ adGroupEnabledAds: 2, adGroupApprovedAds: 0 });
  });

  it('uses the ad group form when both rules hold', async () => {
    const only = ad();
    liveAds.mockResolvedValue([only]);
    metricsFor({ [only.resourceName]: { impressions: 5000 } });
    const { findings } = await run();
    expect(findings[0]!.title).toContain('the only ad in "Backpacks"');
    expect(payloadOf(findings[0]!).raisedBy).toEqual(['impressions', 'no_approved_ad']);
    expect(findings[0]!.severity).toBe('high');
  });

  it('excludes items in review or under appeal, approved-limited, and not-yet-reviewed items', async () => {
    liveAds.mockResolvedValue([
      ad({ reviewStatus: REVIEW_IN_PROGRESS }),
      ad({ groupId: 'g2', reviewStatus: UNDER_APPEAL }),
      ad({ groupId: 'g3', approvalStatus: APPROVED_LIMITED }),
      ad({ groupId: 'g4', approvalStatus: UNKNOWN }),
    ]);
    liveAssets.mockResolvedValue([asset({ approvalStatus: APPROVED_LIMITED }), asset({ reviewStatus: UNDER_APPEAL })]);
    metricsFor({});
    itemMetrics.mockResolvedValue(new Map());
    const { findings } = await run();
    expect(findings).toHaveLength(0);
    expect(itemMetrics).not.toHaveBeenCalled();
  });

  it('raises a Performance Max asset on volume only: the ad group rule never applies to assets', async () => {
    const video = asset();
    const quiet = asset({ itemType: 'HEADLINE' });
    liveAssets.mockResolvedValue([video, quiet]);
    metricsFor({ [video.resourceName]: { impressions: 349 }, [quiet.resourceName]: { impressions: 0 } });
    const { findings } = await run();
    expect(findings).toHaveLength(1);
    expect(findings[0]!.title).toBe('Site: Performance Max video in "All Products" disapproved for Misleading Ad Design, was serving 349 impressions a month');
    expect(findings[0]!.severity).toBe('medium');
    expect(payloadOf(findings[0]!)).toMatchObject({ surface: 'asset_group_asset', assetGroupName: 'All Products', adGroupEnabledAds: null });
  });

  it('names several topics in the title', async () => {
    const bad = ad({ topics: [{ topic: 'TRADEMARK', type: 'LIMITED' }, { topic: 'MISREPRESENTATION', type: 'PROHIBITED' }] });
    liveAds.mockResolvedValue([bad, approvedAd()]);
    metricsFor({ [bad.resourceName]: { impressions: 100 } });
    expect((await run()).findings[0]!.title).toContain('disapproved for Trademark and Misrepresentation,');
  });

  it('titles a shared-account item with its site_ label website', async () => {
    const shared = { ...target, websites: [{ websiteId: 10, websiteName: 'Site' }, { websiteId: 11, websiteName: 'Other' }] };
    siteLabels.mockResolvedValue(new Map());
    const bad = ad({ siteLabelWebsiteId: 11 });
    liveAds.mockResolvedValue([bad]);
    const result = await check.evaluate(shared, ctx);
    expect('findings' in result && result.findings[0]!.title.startsWith('Other: ')).toBe(true);
    expect(siteLabels).toHaveBeenCalledOnce();
  });
});

describe('ad_disapproved: frozen window', () => {
  it('reads the 30 days before today when no issue is open', async () => {
    const bad = ad();
    liveAds.mockResolvedValue([bad, approvedAd()]);
    await run();
    expect(itemMetrics).toHaveBeenCalledWith('1234567890', 'ad', [bad.resourceName], '2026-09-06', '2026-10-05');
  });

  it('reads the 30 days before the open issue’s first-seen date', async () => {
    issueAge.mockResolvedValue({ days: 40, firstSeenDate: '2026-08-28' });
    const bad = ad();
    liveAds.mockResolvedValue([bad, approvedAd()]);
    await run();
    expect(itemMetrics).toHaveBeenCalledWith('1234567890', 'ad', [bad.resourceName], '2026-07-29', '2026-08-27');
    expect(metricsWindow('2026-03-01')).toEqual({ start: '2026-01-30', end: '2026-02-28' });
  });
});

describe('ad_disapproved: run recording', () => {
  it('records success with no findings when the account is not ENABLED, without querying it', async () => {
    managerStatuses.mockResolvedValue(new Map([['1234567890', { customerId: '1234567890', status: enums.CustomerStatus.CANCELED, descriptiveName: 'A' }]]));
    const result = await run();
    expect(result).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(liveAds).not.toHaveBeenCalled();
  });

  it('records success with no findings when the account has ended', async () => {
    const result = await check.evaluate({ ...target, ended: true }, ctx);
    expect(result).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });

  it('skips an account the manager does not list', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('fails (throws) when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it('fails (throws) when every surface query fails', async () => {
    liveAds.mockRejectedValue(new Error('Ad surface query failed: auth'));
    liveAssets.mockRejectedValue(new Error('Asset surface query failed: auth'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('Both surfaces failed');
  });

  it('is partial when one surface fails, keeping the other surface’s findings', async () => {
    liveAds.mockRejectedValue(new Error('Ad surface query failed'));
    const video = asset();
    liveAssets.mockResolvedValue([video]);
    metricsFor({ [video.resourceName]: { impressions: 500 } });
    const result = await run();
    expect(result.partial).toContain('Ad surface query failed');
    expect(result.findings).toHaveLength(1);
  });

  it('is partial when the metrics query fails: only the ad group rule raises, with no measures or numbers in the title', async () => {
    const only = ad({ groupId: 'lonely' });
    const volume = ad();
    liveAds.mockResolvedValue([only, volume, approvedAd()]);
    liveAssets.mockResolvedValue([asset()]);
    itemMetrics.mockRejectedValue(new Error('Ad metrics query failed'));
    const result = await run();
    expect(result.partial).toContain('Ad metrics query failed');
    expect(result.findings).toHaveLength(1);
    const f = result.findings[0]!;
    expect(f.entityId).toBe(only.resourceName);
    expect(f.severity).toBe('high');
    expect(f.measures).toEqual({});
    expect(f.title).not.toMatch(/\d/);
    expect(payloadOf(f).metrics).toBeNull();
  });

  it('records success with no findings when both surfaces are empty (NO_DATA_TO_DISPLAY)', async () => {
    expect(await run()).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });
});
