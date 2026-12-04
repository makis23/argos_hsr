// apps/server/src/modules/checks/checks/duplicate-reporting-label-microsoft/services/campaign-labels.test.ts
//
// The entity-first read: every campaign type, associations in batches of 100, names decoded,
// and one faulted batch fails the account (spec, Run Recording: "A failed batch must fail the
// account").

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readAccountLabels } from './campaign-labels';

const { soap } = vi.hoisted(() => ({ soap: vi.fn() }));
vi.mock('../../../services/microsoft-ads', async () => {
  const actual = await vi.importActual<typeof import('../../../services/microsoft-ads')>('../../../services/microsoft-ads');
  return { ...actual, microsoftAdsSoap: (...args: unknown[]) => soap(...args) };
});
vi.mock('../../../../../config/env', () => ({ default: {} }));
vi.mock('../../../../dev-tools/bing-ads-api/service', () => ({ BingAdsApiService: class {} }));

interface Fake {
  campaigns: { id: string; name: string; status: string }[];
  /** campaign id → label ids */
  labels: Record<string, string[]>;
  names: Record<string, string>;
  failAssociationBatch?: number;
}

function serve(fake: Fake) {
  let associationBatch = 0;
  soap.mockImplementation(async ({ action, body }: { action: string; body: string }) => {
    const ids = [...body.matchAll(/<a:long>(\d+)<\/a:long>/g)].map((m) => m[1]!);
    if (action === 'GetCampaignsByAccountId') {
      // Real responses carry nested elements before and after the campaign's own fields.
      return `<GetCampaignsByAccountIdResponse><Campaigns>${fake.campaigns
        .map((c) => `<Campaign><BiddingScheme i:type="EnhancedCpcBiddingScheme"><Type>EnhancedCpc</Type></BiddingScheme><BudgetId i:nil="true"/><Id>${c.id}</Id><Name>${c.name}</Name><Status>${c.status}</Status><CampaignType>Search</CampaignType></Campaign>`)
        .join('')}</Campaigns></GetCampaignsByAccountIdResponse>`;
    }
    if (action === 'GetLabelAssociationsByEntityIds') {
      associationBatch++;
      if (associationBatch === fake.failAssociationBatch) throw new Error('GetLabelAssociationsByEntityIds fault: 117 CallRateExceeded');
      const assoc = ids.flatMap((id) => (fake.labels[id] ?? []).map((l) => `<LabelAssociation><EntityId>${id}</EntityId><LabelId>${l}</LabelId></LabelAssociation>`));
      return `<GetLabelAssociationsByEntityIdsResponse><LabelAssociations>${assoc.join('')}</LabelAssociations><PartialErrors i:nil="true"/></GetLabelAssociationsByEntityIdsResponse>`;
    }
    if (action === 'GetLabelsByIds') {
      const labels = ids.filter((id) => fake.names[id] !== undefined).map((id) => `<Label><ColorCode>#000</ColorCode><Description i:nil="true"/><Id>${id}</Id><Name>${fake.names[id]}</Name></Label>`);
      return `<GetLabelsByIdsResponse><Labels>${labels.join('')}</Labels><PartialErrors i:nil="true"/></GetLabelsByIdsResponse>`;
    }
    throw new Error(`unexpected ${action}`);
  });
}

const callsTo = (action: string) => soap.mock.calls.filter(([r]) => r.action === action);

beforeEach(() => {
  soap.mockReset();
});

describe('readAccountLabels', () => {
  it('requests every campaign type, batches associations at 100 and finds duplicates', async () => {
    const campaigns = Array.from({ length: 250 }, (_, i) => ({ id: String(1000 + i), name: `C${i}`, status: i === 0 ? 'Paused' : 'Active' }));
    serve({
      campaigns,
      labels: { '1000': ['1', '2'], '1249': ['1', '2', '3'], '1100': ['1', '9'], '1101': ['1'] },
      names: { '1': 'reporting_Comp I&amp;T (A)', '2': 'reporting_All Compatible (B)', '3': 'reporting_Ink', '9': 'brand' },
    });
    const result = await readAccountLabels('42', 'tok');

    expect(callsTo('GetCampaignsByAccountId')[0]![0].body).toContain(
      '<CampaignType>Search Shopping DynamicSearchAds Audience Hotel PerformanceMax App</CampaignType>',
    );
    expect(callsTo('GetLabelAssociationsByEntityIds')).toHaveLength(3);
    expect(callsTo('GetLabelAssociationsByEntityIds')[0]![0].body).toContain('<EntityType>Campaign</EntityType>');
    expect(callsTo('GetLabelsByIds')).toHaveLength(1);
    expect(result.campaignsChecked).toBe(250);
    expect(result.duplicates).toEqual([
      { campaignId: '1000', campaignName: 'C0', status: 'Paused', reportingLabels: ['reporting_All Compatible (B)', 'reporting_Comp I&T (A)'] },
      { campaignId: '1249', campaignName: 'C249', status: 'Active', reportingLabels: ['reporting_All Compatible (B)', 'reporting_Comp I&T (A)', 'reporting_Ink'] },
    ]);
  });

  it('batches label names at 100', async () => {
    const labels = Array.from({ length: 150 }, (_, i) => String(i + 1));
    serve({
      campaigns: [{ id: '5', name: 'C', status: 'Active' }],
      labels: { '5': labels },
      names: Object.fromEntries(labels.map((id) => [id, `x_${id}`])),
    });
    const result = await readAccountLabels('42', 'tok');
    expect(callsTo('GetLabelsByIds')).toHaveLength(2);
    expect(result.duplicates).toEqual([]);
  });

  it('fails the account when one association batch faults, instead of under-counting', async () => {
    const campaigns = Array.from({ length: 250 }, (_, i) => ({ id: String(1000 + i), name: `C${i}`, status: 'Active' }));
    serve({ campaigns, labels: { '1249': ['1', '2'] }, names: { '1': 'reporting_a', '2': 'reporting_b' }, failAssociationBatch: 2 });
    await expect(readAccountLabels('42', 'tok')).rejects.toThrow('CallRateExceeded');
  });

  it('fails when a label id comes back without a name', async () => {
    serve({ campaigns: [{ id: '5', name: 'C', status: 'Active' }], labels: { '5': ['1', '2'] }, names: { '1': 'reporting_a' } });
    await expect(readAccountLabels('42', 'tok')).rejects.toThrow('GetLabelsByIds did not return 1 label');
  });

  it('fails when a campaign has no Id or Status', async () => {
    soap.mockResolvedValueOnce('<GetCampaignsByAccountIdResponse><Campaigns><Campaign><Name>x</Name></Campaign></Campaigns></GetCampaignsByAccountIdResponse>');
    await expect(readAccountLabels('42', 'tok')).rejects.toThrow('without Id or Status');
  });

  it('returns nothing for an account with no campaigns, without further calls', async () => {
    serve({ campaigns: [], labels: {}, names: {} });
    expect(await readAccountLabels('42', 'tok')).toEqual({ campaignsChecked: 0, duplicates: [] });
    expect(soap).toHaveBeenCalledTimes(1);
  });

  it('skips the label call when no campaign has a label', async () => {
    serve({ campaigns: [{ id: '5', name: 'C', status: 'Active' }], labels: {}, names: {} });
    expect(await readAccountLabels('42', 'tok')).toEqual({ campaignsChecked: 1, duplicates: [] });
    expect(callsTo('GetLabelsByIds')).toHaveLength(0);
  });
});
