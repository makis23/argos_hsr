// apps/server/src/modules/checks/checks/cpc-spike/check.test.ts
//
// The spec's gates, severity matrix and run-outcome table. The live portfolio raises one or two
// campaigns at most, so every branch is proven here on synthetic daily rows.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enums } from 'google-ads-api';
import type { CheckRunContext, CpcSpikeCampaign, CpcSpikeDay, GoogleAdsAccountTarget } from '@argos/types';
import { cpcSpikeCheck as check } from './check';
import { applyLag, detectCpcSpike, parseTarget } from './services/detect';

const { managerStatuses, accountLabels, campaignDays, tierTargets, lagFactors } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  accountLabels: vi.fn(),
  campaignDays: vi.fn(),
  tierTargets: vi.fn(),
  lagFactors: vi.fn(),
}));

vi.mock('../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../services/google-ads')>('../../services/google-ads');
  return { customerStatusName: actual.customerStatusName, managerStatuses: (...a: unknown[]) => managerStatuses(...a) };
});
vi.mock('../../services/targets', () => ({ listGoogleAdsAccountTargets: async () => [] }));
vi.mock('./services/google-ads', () => ({
  accountLabels: (...a: unknown[]) => accountLabels(...a),
  campaignDays: (...a: unknown[]) => campaignDays(...a),
}));
vi.mock('./services/argos', () => ({
  tierTargets: (...a: unknown[]) => tierTargets(...a),
  lagFactors: (...a: unknown[]) => lagFactors(...a),
}));
vi.mock('../../../../config/env', () => ({ default: {} }));

// Run on 4 Oct: window 27 Sep – 3 Oct, baseline 28 Aug – 26 Sep.
const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-04T12:00:00Z') };
const WINDOW_START = '2026-09-27';
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Client', accountRef: '123', customerId: '123',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Site' }, { websiteId: 11, websiteName: 'Other' }],
};
const TIERS = [{ websiteId: 10, tierName: 'Brand', target: 0.05 }, { websiteId: 10, tierName: 'NonBrand', target: 0.15 }];

const day = (offset: number) => new Date(Date.UTC(2026, 9, 4) - offset * 86_400_000).toISOString().slice(0, 10);

interface Spec {
  /** Daily CPCs of the baseline, cycled; mean 1.00 and population sd 0.10 by default. */
  baselineCpcs?: number[];
  baselineDays?: number;
  baselineRevenuePerDay?: number;
  windowCpc?: number;
  windowClicksPerDay?: number;
  /** Detection-window cost of sale (fraction); null = no revenue. */
  cos?: number | null;
  tiers?: string[];
  name?: string;
  channelType?: number;
}

/** 10 clicks a baseline day and 20 a window day, so CPCs are exact. */
function campaign(spec: Spec = {}): CpcSpikeCampaign {
  const { baselineCpcs = [0.9, 1.1], baselineDays = 30, windowCpc = 1.6, windowClicksPerDay = 20, cos = 0.1 } = spec;
  const days: CpcSpikeDay[] = [];
  for (let i = 0; i < baselineDays; i++) {
    days.push({ date: day(37 - i), cost: 10 * baselineCpcs[i % baselineCpcs.length]!, clicks: 10, revenue: spec.baselineRevenuePerDay ?? 100 });
  }
  for (let i = 7; i >= 1; i--) {
    const cost = windowClicksPerDay * windowCpc;
    days.push({ date: day(i), cost, clicks: windowClicksPerDay, revenue: cos === null ? 0 : cost / cos });
  }
  return {
    campaignId: '555',
    name: spec.name ?? '[SB] Brand Search',
    channelType: spec.channelType ?? enums.AdvertisingChannelType.SEARCH,
    tiers: spec.tiers ?? ['Brand'],
    days,
  };
}

const detectCtx = (overrides = {}) => ({
  customerId: '123', windowStart: WINDOW_START, windowEnd: '2026-10-03', baselineStart: '2026-08-28',
  tiers: TIERS, websiteId: 10, lagAdjusted: false, cosUnavailableReason: null, ...overrides,
});

beforeEach(() => {
  for (const fn of [managerStatuses, accountLabels, campaignDays, tierTargets, lagFactors]) fn.mockReset();
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status: enums.CustomerStatus.ENABLED, descriptiveName: 'Acct' }]]));
  accountLabels.mockResolvedValue(new Map());
  tierTargets.mockResolvedValue(TIERS);
  lagFactors.mockResolvedValue(new Map());
});

describe('cpc_spike detection: severity matrix', () => {
  it('high: CPC up ≥50% and cost of sale ≥1.5× target', () => {
    const d = detectCpcSpike(campaign({ windowCpc: 1.6, cos: 0.1 }), detectCtx()); // +60%, ratio 2
    expect(d?.severity).toBe('high');
    expect(d?.payload.cosRatio).toBeCloseTo(2);
    expect(d?.payload.targetSource).toBe('label');
    expect(d?.payload.tierName).toBe('Brand');
  });

  it('medium: CPC up ≥50% but ratio under 1.5, still above target', () => {
    expect(detectCpcSpike(campaign({ windowCpc: 1.6, cos: 0.06 }), detectCtx())?.severity).toBe('medium');
  });

  it('medium: CPC up 30–50% with cost of sale far above target', () => {
    expect(detectCpcSpike(campaign({ windowCpc: 1.4, cos: 0.2 }), detectCtx())?.severity).toBe('medium');
  });

  it('low: cost of sale between 0.8× and 1× target', () => {
    expect(detectCpcSpike(campaign({ cos: 0.045 }), detectCtx())?.severity).toBe('low');
  });

  it('low: no revenue in the window (no cost of sale)', () => {
    const d = detectCpcSpike(campaign({ cos: null }), detectCtx());
    expect(d?.severity).toBe('low');
    expect(d?.payload.cos).toBeNull();
    expect(d?.payload.vpcChangePct).toBeNull();
  });

  it('low: no target on the account', () => {
    const d = detectCpcSpike(campaign(), detectCtx({ tiers: [] }));
    expect(d?.severity).toBe('low');
    expect(d?.payload.targetSource).toBeNull();
  });

  it('no issue: cost of sale under 0.8× target', () => {
    expect(detectCpcSpike(campaign({ cos: 0.035 }), detectCtx())).toBeNull();
  });

  it('falls back to the blended average when no label matches a tier', () => {
    const d = detectCpcSpike(campaign({ tiers: ['Unknown'], cos: 0.11 }), detectCtx()); // avg target 0.10
    expect(d?.payload.targetSource).toBe('blended');
    expect(d?.payload.tierName).toBeNull();
    expect(d?.payload.targetCos).toBeCloseTo(0.1);
    expect(d?.severity).toBe('medium');
  });

  it('averages only the pinned website’s tiers for the blended fallback on a shared account', () => {
    const tiers = [...TIERS, { websiteId: 20, tierName: 'Other', target: 0.5 }];
    const d = detectCpcSpike(campaign({ tiers: ['Unknown'], cos: 0.11 }), detectCtx({ tiers }));
    expect(d?.payload.targetCos).toBeCloseTo(0.1);
  });

  it('matches the first label that is a tier', () => {
    expect(detectCpcSpike(campaign({ tiers: ['Unknown', 'NonBrand', 'Brand'], cos: 0.2 }), detectCtx())?.payload.tierName).toBe('NonBrand');
  });
});

describe('cpc_spike detection: gates', () => {
  it('needs 100 clicks in the window', () => {
    expect(detectCpcSpike(campaign({ windowClicksPerDay: 14 }), detectCtx())).toBeNull(); // 98 clicks
    expect(detectCpcSpike(campaign({ windowClicksPerDay: 15 }), detectCtx())).not.toBeNull(); // 105
  });

  it('needs a 30% CPC rise', () => {
    expect(detectCpcSpike(campaign({ windowCpc: 1.29 }), detectCtx())).toBeNull();
    expect(detectCpcSpike(campaign({ windowCpc: 1.31 }), detectCtx())).not.toBeNull();
  });

  it('suppresses a rise within the campaign’s own volatility (z < 1.645)', () => {
    // Baseline mean 1.00, sd 0.50: +40% is z = 0.8.
    expect(detectCpcSpike(campaign({ baselineCpcs: [0.5, 1.5], windowCpc: 1.4 }), detectCtx())).toBeNull();
  });

  it('raises at z just above 1.645 and records it', () => {
    // sd 0.20: +34% is z = 1.7.
    const d = detectCpcSpike(campaign({ baselineCpcs: [0.8, 1.2], windowCpc: 1.34 }), detectCtx());
    expect(d?.payload.zScore).toBeCloseTo(1.7);
  });

  it('skips the z gate with fewer than 7 baseline days with clicks', () => {
    const d = detectCpcSpike(campaign({ baselineCpcs: [0.5, 1.5], baselineDays: 6, windowCpc: 1.4 }), detectCtx());
    expect(d).not.toBeNull();
    expect(d?.payload.zScore).toBeNull();
    expect(d?.payload.baselineDaysWithClicks).toBe(6);
  });

  it('scores a flat baseline as 999 rather than dividing by zero', () => {
    expect(detectCpcSpike(campaign({ baselineCpcs: [1] }), detectCtx())?.payload.zScore).toBe(999);
  });

  it('needs a baseline at all', () => {
    expect(detectCpcSpike(campaign({ baselineDays: 0 }), detectCtx())).toBeNull();
  });

  it('computes extra spend, trend and consecutive days', () => {
    const d = detectCpcSpike(campaign(), detectCtx())!;
    expect(d.payload.clicks7d).toBe(140);
    expect(d.payload.extraSpend7d).toBeCloseTo(140 * 0.6);
    expect(d.payload.trend).toBe('stable');
    expect(d.payload.consecutiveDaysElevated).toBe(7);
    expect(d.payload.isBrandCampaign).toBe(true);
  });
});

describe('cpc_spike helpers', () => {
  it.each([[null, null], ['', null], ['0', null], ['abc', null], [' 0.05 ', 0.05], ['1', 1]])('parseTarget(%j) = %j', (raw, want) => {
    expect(parseTarget(raw)).toBe(want);
  });

  it('applies the Shopping factor to Shopping campaigns and the Search factor otherwise, by days ago', () => {
    const lag = new Map([[1, { search: 2, shopping: 3 }]]);
    const shopping = { ...campaign(), channelType: enums.AdvertisingChannelType.SHOPPING, days: [{ date: '2026-10-03', cost: 1, clicks: 1, revenue: 10 }, { date: '2026-10-02', cost: 1, clicks: 1, revenue: 10 }] };
    const search = { ...campaign(), days: [{ date: '2026-10-03', cost: 1, clicks: 1, revenue: 10 }] };
    applyLag([shopping, search], lag, '2026-10-04');
    expect(shopping.days.map((d) => d.revenue)).toEqual([30, 10]); // 2 days ago has no row
    expect(search.days[0]!.revenue).toBe(20);
  });

  it('does not count non-brand as brand', () => {
    expect(detectCpcSpike(campaign({ name: '[SB] Non-Brand Shopping' }), detectCtx())?.payload.isBrandCampaign).toBe(false);
  });
});

describe('cpc_spike run outcomes', () => {
  it('success with a finding: entity id, title, measures', async () => {
    campaignDays.mockResolvedValue([campaign()]);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.entityId).toBe('customers/123/campaigns/555');
    expect(finding?.discriminator).toBeUndefined();
    expect(finding?.severity).toBe('high');
    expect(finding?.title).toBe('Site: [SB] Brand Search CPC rose 60% to $1.60, costing an extra $84 over 7 days');
    expect(finding?.measures).toEqual({ extra_spend_7d: 84, cpc_change_pct: 60, cos_ratio: 2, vpc_change_pct: 60 });
    expect(campaignDays).toHaveBeenCalledWith('123', '2026-08-28', '2026-10-03', expect.any(Map));
    expect(tierTargets).toHaveBeenCalledWith([10, 11]);
  });

  it('omits vpc_change_pct when the baseline earned nothing, and cos_ratio when there is no target', async () => {
    campaignDays.mockResolvedValue([campaign({ baselineRevenuePerDay: 0 })]);
    tierTargets.mockResolvedValue([]);
    const result = await check.evaluate(target, ctx);
    expect('findings' in result && result.findings[0]?.measures).toEqual({ extra_spend_7d: 84, cpc_change_pct: 60 });
  });

  it('success with no findings closes', async () => {
    campaignDays.mockResolvedValue([campaign({ windowCpc: 1.1 })]);
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: new Date('2026-10-04T00:00:00Z') });
  });

  it('partial when reporting_targets cannot be read: low, no cos_ratio', async () => {
    campaignDays.mockResolvedValue([campaign()]);
    tierTargets.mockRejectedValue(new Error('db down'));
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.severity).toBe('low');
    expect(finding?.measures).not.toHaveProperty('cos_ratio');
    expect((finding?.payload as { cosUnavailableReason: string }).cosUnavailableReason).toContain('reporting_targets');
  });

  it('partial when the lag table cannot be read', async () => {
    campaignDays.mockResolvedValue([campaign()]);
    lagFactors.mockRejectedValue(new Error('db down'));
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial');
    expect('findings' in result && result.findings[0]?.severity).toBe('low');
  });

  it('a partial with no findings is still partial (never closes)', async () => {
    campaignDays.mockResolvedValue([]);
    lagFactors.mockRejectedValue(new Error('db down'));
    expect(await check.evaluate(target, ctx)).toHaveProperty('partial');
  });

  it('fails when the daily query fails', async () => {
    campaignDays.mockRejectedValue(new Error('Campaign daily query failed for 123: boom'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('boom');
  });

  it('fails when the label read fails', async () => {
    accountLabels.mockRejectedValue(new Error('Label query failed'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('Label');
    expect(campaignDays).not.toHaveBeenCalled();
  });

  it('skips an account that is not ENABLED', async () => {
    managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status: enums.CustomerStatus.CANCELED, descriptiveName: null }]]));
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
    expect(accountLabels).not.toHaveBeenCalled();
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
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: new Date('2026-10-04T00:00:00Z') });
    expect(managerStatuses).not.toHaveBeenCalled();
  });
});
