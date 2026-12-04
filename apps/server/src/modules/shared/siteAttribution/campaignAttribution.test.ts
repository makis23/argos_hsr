// apps/server/src/modules/sem/sem-budgets/services/campaignAttribution.test.ts
import { describe, it, expect } from 'vitest';
import { dropExcludedCampaigns, rowsForSite, unattributedRows } from './campaignAttribution';

const row = (over: Record<string, unknown> = {}) => ({
  accountId: '4247630085',
  campaignId: 'c1',
  date: '2026-03-01',
  cost: 10,
  siteLabel: null as unknown,
  labels: [] as unknown[],
  ...over
});

describe('dropExcludedCampaigns', () => {
  it('drops campaigns carrying an exclude label', () => {
    const rows = [row({ labels: ['exclude'] }), row({ labels: ['reporting_brand'] })];

    expect(dropExcludedCampaigns(rows)).toHaveLength(1);
  });

  it('matches any label starting with exclude, as the shared service does', () => {
    const rows = [row({ labels: ['excluded_test'] }), row({ labels: ['exclude_pmax'] })];

    expect(dropExcludedCampaigns(rows)).toEqual([]);
  });

  it('keeps a campaign whose label merely contains the word', () => {
    const rows = [row({ labels: ['do_not_exclude'] })];

    expect(dropExcludedCampaigns(rows)).toHaveLength(1);
  });

  it('keeps campaigns with no labels at all', () => {
    expect(dropExcludedCampaigns([row({ labels: undefined })])).toHaveLength(1);
  });
});

describe('rowsForSite', () => {
  it('claims a campaign carrying the site label', () => {
    const rows = [row({ siteLabel: '10003' }), row({ siteLabel: '4553' })];

    expect(rowsForSite(rows, '10003', new Set())).toHaveLength(1);
  });

  it('claims every campaign in an owned account regardless of its label', () => {
    const rows = [
      row({ accountId: '7826915815', siteLabel: null }),
      row({ accountId: '7826915815', siteLabel: '4553' })
    ];

    expect(rowsForSite(rows, '10003', new Set(['7826915815']))).toHaveLength(2);
  });

  it('claims a labelled campaign living in another account', () => {
    const rows = [row({ accountId: '4247630085', siteLabel: '10003' })];

    expect(rowsForSite(rows, '10003', new Set(['7826915815']))).toHaveLength(1);
  });

  it('does not claim unlabelled campaigns from a shared account', () => {
    const rows = [row({ accountId: '4247630085', siteLabel: null })];

    expect(rowsForSite(rows, '4553', new Set())).toEqual([]);
  });
});

describe('unattributedRows', () => {
  it('returns unlabelled campaigns from shared accounts', () => {
    const rows = [row({ siteLabel: null }), row({ siteLabel: '4553' })];

    expect(unattributedRows(rows, new Set())).toHaveLength(1);
  });

  it('leaves out unlabelled campaigns in an owned account, which their site already claims', () => {
    const rows = [row({ accountId: '7826915815', siteLabel: null })];

    expect(unattributedRows(rows, new Set(['7826915815']))).toEqual([]);
  });

  it('treats an empty string label as no label', () => {
    expect(unattributedRows([row({ siteLabel: '' })], new Set())).toHaveLength(1);
  });

  it('treats an undefined label as no label', () => {
    expect(unattributedRows([row({ siteLabel: undefined })], new Set())).toHaveLength(1);
  });
});
