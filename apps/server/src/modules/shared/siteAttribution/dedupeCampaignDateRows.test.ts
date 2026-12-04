// apps/server/src/modules/sem/sem-budgets/services/dedupeCampaignDateRows.test.ts
import { describe, it, expect } from 'vitest';
import { dedupeCampaignDateRows } from './dedupeCampaignDateRows';

const row = (over: Record<string, unknown> = {}) => ({
  accountId: '111',
  campaignId: 'c1',
  date: '2026-03-01',
  cost: 10,
  ...over
});

describe('dedupeCampaignDateRows', () => {
  it('keeps one row per account/campaign/date when a campaign carries several reporting labels', () => {
    const rows = [
      row({ processedLabel: 'brand' }),
      row({ processedLabel: 'nonbrand' })
    ];

    const result = dedupeCampaignDateRows(rows);

    expect(result).toHaveLength(1);
    expect(result[0]!.processedLabel).toBe('brand');
  });

  it('keeps rows for the same campaign on different dates', () => {
    const rows = [row(), row({ date: '2026-03-02' })];

    expect(dedupeCampaignDateRows(rows)).toHaveLength(2);
  });

  it('keeps rows for different campaigns on the same date', () => {
    const rows = [row(), row({ campaignId: 'c2' })];

    expect(dedupeCampaignDateRows(rows)).toHaveLength(2);
  });

  it('keeps identical campaign ids that belong to different accounts', () => {
    const rows = [row(), row({ accountId: '222' })];

    expect(dedupeCampaignDateRows(rows)).toHaveLength(2);
  });

  it('passes through rows that lack a campaign id or a date rather than collapsing them', () => {
    const rows = [
      row({ campaignId: undefined }),
      row({ campaignId: undefined, cost: 25 }),
      row({ date: undefined }),
      row({ date: undefined, cost: 30 })
    ];

    expect(dedupeCampaignDateRows(rows)).toHaveLength(4);
  });

  it('returns an empty array for no rows', () => {
    expect(dedupeCampaignDateRows([])).toEqual([]);
  });
});
