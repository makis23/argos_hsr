// apps/server/src/modules/checks/checks/high-spend-risk-nonbrand/check.test.ts
//
// The rule, and the two things the 9 October 2026 dry run turned on: the account average must be
// taken over the non-brand set, and a cost-of-sale target of 1 is the ExCOS marker.

import { describe as group, expect, it } from 'vitest';
import type { HighSpendRiskCampaign, HighSpendRiskTierTarget } from '@argos/types';
import {
  accountAverageDailySpend,
  ACCOUNT_SHARE_FLOOR,
  detect,
  isBrandCampaign,
  laggedRevenue,
  parseTarget,
  PEAK_FLOOR,
} from './detect';

const END = '2026-10-08';

const days = (costs: number[], revenue = 0) =>
  costs.map((cost, i) => ({
    date: `2026-09-${String(11 + i).padStart(2, '0')}`,
    cost,
    conversionValue: revenue,
  }));

const campaign = (over: Partial<HighSpendRiskCampaign> = {}): HighSpendRiskCampaign => ({
  campaignId: '1',
  resourceName: 'customers/999/campaigns/1',
  name: '[SB] Tier B: (LS) Non-Brand AIMax High Value',
  channelType: 'SEARCH',
  dailyBudget: 700,
  tierLabels: ['Non Brand (B)'],
  days: days([60, 91.08, 55, 50], 100),
  ...over,
});

const TARGETS: HighSpendRiskTierTarget[] = [
  { websiteId: 1, tierName: 'Non Brand (B)', target: 0.3 },
];
const RAW = new Map<string, number>([['Non Brand (B)', 0.3]]);
const NO_LAG = new Map<number, number>();

group('isBrandCampaign', () => {
  it('reads non-brand before brand', () => {
    expect(isBrandCampaign('[SB] Tier B: (LS) Non-Brand AIMax High Value')).toBe(false);
    expect(isBrandCampaign('[SB] Tier Brand: HockeyMonkey Brand - US')).toBe(true);
    expect(isBrandCampaign('[SB] Tier B: Shopping - US')).toBe(false);
  });
});

group('parseTarget', () => {
  it('rejects a target of 1 or more, which is the ExCOS marker', () => {
    expect(parseTarget('0.3')).toBe(0.3);
    expect(parseTarget('1')).toBeNull();
    expect(parseTarget('0')).toBeNull();
    expect(parseTarget(null)).toBeNull();
  });
});

group('accountAverageDailySpend', () => {
  it('ignores brand campaigns, which is what keeps the 10% floor usable', () => {
    // Measured on Weaver 4247630085: $854.59 over the non-brand set, $2,997.28 including brand.
    // The floor moves from $85.46 to $299.73 and the one real finding disappears.
    const nonBrand = campaign({ days: days([100, 100]) });
    const brand = campaign({
      campaignId: '2',
      name: '[SB] Tier Brand: Search',
      days: days([900, 900]),
    });
    expect(accountAverageDailySpend([nonBrand, brand])).toBe(100);
    expect(accountAverageDailySpend([nonBrand])).toBe(100);
  });

  it('divides by distinct spending dates, not by campaigns', () => {
    const a = campaign({ days: days([50, 50]) });
    const b = campaign({ campaignId: '2', days: days([30, 30]) });
    expect(accountAverageDailySpend([a, b])).toBe(80);
  });
});

group('laggedRevenue', () => {
  it('grosses each day up by its own days-ago factor', () => {
    const c = campaign({ days: [{ date: '2026-10-08', cost: 10, conversionValue: 100 }] });
    expect(laggedRevenue(c, new Map([[1, 1.5]]), END)).toBe(150);
  });

  it('leaves a day alone when the account has no factor for it', () => {
    const c = campaign({ days: [{ date: '2026-10-08', cost: 10, conversionValue: 100 }] });
    expect(laggedRevenue(c, NO_LAG, END)).toBe(100);
  });
});

group('detect', () => {
  it('raises the portfolio case: 7.7x peak and over target', () => {
    const { findings } = detect([campaign()], TARGETS, RAW, NO_LAG, END);
    expect(findings).toHaveLength(1);
    const found = findings[0]!;
    expect(found.peakDailySpend).toBeCloseTo(91.08, 2);
    expect(found.peakDate).toBe('2026-09-12');
    expect(found.budgetToPeakRatio).toBeCloseTo(7.69, 2);
    expect(found.budgetHeadroom).toBeCloseTo(700 - 3 * 91.08, 6);
  });

  it('ignores brand campaigns entirely', () => {
    expect(
      detect([campaign({ name: '[SB] Tier Brand: Search' })], TARGETS, RAW, NO_LAG, END).findings,
    ).toHaveLength(0);
  });

  it('drops a peak under the $50 floor', () => {
    expect(PEAK_FLOOR).toBe(50);
    const { findings } = detect(
      [campaign({ days: days([40, 49], 100) })],
      TARGETS,
      RAW,
      NO_LAG,
      END,
    );
    expect(findings).toHaveLength(0);
  });

  it('drops a campaign that is a rounding error on its own account', () => {
    expect(ACCOUNT_SHARE_FLOOR).toBe(0.1);
    const small = campaign({ days: days([60, 60], 100) });
    const big = campaign({
      campaignId: '2',
      resourceName: 'customers/999/campaigns/2',
      days: days([5000, 5000], 100),
    });
    // Account average is ~5060, so the floor is ~506 and the $60 peak is below it.
    const { findings } = detect([small, big], TARGETS, RAW, NO_LAG, END);
    expect(findings.map((f) => f.campaign.campaignId)).not.toContain('1');
  });

  it('drops a budget at or under three times the peak', () => {
    const { findings } = detect([campaign({ dailyBudget: 273 })], TARGETS, RAW, NO_LAG, END);
    expect(findings).toHaveLength(0);
  });

  it('records a campaign whose tier is the ExCOS marker rather than dropping it silently', () => {
    const { findings, skipped } = detect(
      [campaign({ tierLabels: ['exCOS'] })],
      [],
      new Map([['exCOS', 1]]),
      NO_LAG,
      END,
    );
    expect(findings).toHaveLength(0);
    expect(skipped[0]).toEqual({
      campaignName: campaign().name,
      reason: 'excluded_tier_marker',
      tierName: 'exCOS',
    });
  });

  it('records a campaign with no target at all', () => {
    const { skipped } = detect([campaign({ tierLabels: ['Unknown'] })], [], new Map(), NO_LAG, END);
    expect(skipped[0]!.reason).toBe('no_target');
  });

  it('records a campaign with no revenue instead of raising it', () => {
    const { findings, skipped } = detect(
      [campaign({ days: days([60, 91.08, 55, 50], 0) })],
      TARGETS,
      RAW,
      NO_LAG,
      END,
    );
    expect(findings).toHaveLength(0);
    expect(skipped[0]!.reason).toBe('no_revenue');
  });

  it('records a campaign inside its target', () => {
    // Cost 256.08 against revenue 4000 is a 6.4% cost of sale, inside the 30% target.
    const { findings, skipped } = detect(
      [campaign({ days: days([60, 91.08, 55, 50], 1000) })],
      TARGETS,
      RAW,
      NO_LAG,
      END,
    );
    expect(findings).toHaveLength(0);
    expect(skipped[0]!.reason).toBe('at_target');
  });

  it('sorts by headroom, which is the primary measure', () => {
    const big = campaign({
      campaignId: '2',
      resourceName: 'customers/999/campaigns/2',
      dailyBudget: 2000,
    });
    const { findings } = detect([campaign(), big], TARGETS, RAW, NO_LAG, END);
    expect(findings[0]!.campaign.campaignId).toBe('2');
  });
});
