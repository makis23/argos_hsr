// apps/server/src/modules/checks/checks/campaign-without-negative-list-microsoft/services/campaign-management.test.ts
//
// The contract-correct requests (the legacy operation name never existed), batching at 100, and a
// faulted batch failing the account.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { campaignsWithNegativeList, listCampaigns, negativeListNames } from './campaign-management';

const { soap } = vi.hoisted(() => ({ soap: vi.fn() }));
vi.mock('../../../services/microsoft-ads', async () => {
  const actual = await vi.importActual<typeof import('../../../services/microsoft-ads')>('../../../services/microsoft-ads');
  return { ...actual, microsoftAdsSoap: (...args: unknown[]) => soap(...args) };
});
vi.mock('../../../../../config/env', () => ({ default: { BING_ADS_CUSTOMER_ID: '777' } }));
vi.mock('../../../../dev-tools/bing-ads-api/service', () => ({ BingAdsApiService: class {} }));

const idsIn = (body: string) => [...body.matchAll(/<a:long>(\d+)<\/a:long>/g)].map((m) => m[1]!);

beforeEach(() => {
  soap.mockReset();
});

describe('listCampaigns', () => {
  it('requests Search, Shopping and PerformanceMax and parses tags with attributes or prefixes', async () => {
    soap.mockResolvedValue(
      '<GetCampaignsByAccountIdResponse><Campaigns>' +
        '<Campaign><BiddingScheme i:type="EnhancedCpcBiddingScheme"><Type>EnhancedCpc</Type></BiddingScheme><Id>11</Id><Name>[SB] A &amp; B</Name><Status>Active</Status><CampaignType>Shopping</CampaignType></Campaign>' +
        '<a:Campaign x="1"><a:Id>12</a:Id><a:Name>[SB] C</a:Name><a:Status>Paused</a:Status><a:CampaignType>PerformanceMax</a:CampaignType></a:Campaign>' +
        '</Campaigns></GetCampaignsByAccountIdResponse>',
    );
    expect(await listCampaigns('555', 'tok')).toEqual([
      { campaignId: '11', name: '[SB] A & B', status: 'Active', campaignType: 'Shopping' },
      { campaignId: '12', name: '[SB] C', status: 'Paused', campaignType: 'PerformanceMax' },
    ]);
    const [request] = soap.mock.calls[0]!;
    expect(request).toMatchObject({ service: 'campaign_management', action: 'GetCampaignsByAccountId', accountId: '555' });
    expect(request.body).toContain('<CampaignType>Search Shopping PerformanceMax</CampaignType>');
  });

  it('throws on a campaign without an Id', async () => {
    soap.mockResolvedValue('<GetCampaignsByAccountIdResponse><Campaigns><Campaign><Name>x</Name><Status>Active</Status></Campaign></Campaigns></GetCampaignsByAccountIdResponse>');
    await expect(listCampaigns('555', 'tok')).rejects.toThrow('without Id or Status');
  });
});

describe('campaignsWithNegativeList', () => {
  it('calls GetSharedEntityAssociationsByEntityIds with EntityIds as ArrayOflong, in batches of 100', async () => {
    soap.mockImplementation(async ({ body }: { body: string }) => {
      const ids = idsIn(body).filter((id) => Number(id) % 2 === 0);
      return (
        '<GetSharedEntityAssociationsByEntityIdsResponse><Associations>' +
        ids.map((id) => `<SharedEntityAssociation><EntityId>${id}</EntityId><EntityType>Campaign</EntityType><SharedEntityId>9</SharedEntityId><SharedEntityType>NegativeKeywordList</SharedEntityType></SharedEntityAssociation>`).join('') +
        '</Associations><PartialErrors i:nil="true"/></GetSharedEntityAssociationsByEntityIdsResponse>'
      );
    });
    const ids = Array.from({ length: 250 }, (_, i) => String(1000 + i));
    const covered = await campaignsWithNegativeList('555', 'tok', ids);
    expect(covered.size).toBe(125);
    expect(covered.has('1000') && !covered.has('1001')).toBe(true);
    expect(soap.mock.calls.map(([r]) => idsIn(r.body).length)).toEqual([100, 100, 50]);
    const [request] = soap.mock.calls[0]!;
    expect(request.action).toBe('GetSharedEntityAssociationsByEntityIds');
    expect(request.body).toMatch(/^<EntityIds><a:long>1000<\/a:long>/);
    expect(request.body).toContain('<EntityType>Campaign</EntityType><SharedEntityType>NegativeKeywordList</SharedEntityType>');
    expect(request.body).not.toContain('CampaignIds');
    // 1029 CampaignServiceCustomerIdHasToBeSpecified without it.
    expect(request.customerId).toBe('777');
  });

  it('fails the account when one batch faults', async () => {
    soap
      .mockResolvedValueOnce('<GetSharedEntityAssociationsByEntityIdsResponse><Associations/></GetSharedEntityAssociationsByEntityIdsResponse>')
      .mockRejectedValueOnce(new Error('GetSharedEntityAssociationsByEntityIds fault: 117 CallRateExceeded'));
    const ids = Array.from({ length: 150 }, (_, i) => String(i + 1));
    await expect(campaignsWithNegativeList('555', 'tok', ids)).rejects.toThrow('CallRateExceeded');
  });
});

describe('negativeListNames', () => {
  it('reads NegativeKeywordList shared entities, sorted and decoded', async () => {
    soap.mockResolvedValue(
      '<GetSharedEntitiesResponse><SharedEntities>' +
        '<SharedEntity i:type="NegativeKeywordList"><AssociationCount>3</AssociationCount><Id>2</Id><Name>[SB] Standard</Name><Type>NegativeKeywordList</Type><ItemCount>10</ItemCount></SharedEntity>' +
        '<SharedEntity i:type="NegativeKeywordList"><AssociationCount>1</AssociationCount><Id>1</Id><Name>[SB] Brand &amp; Co</Name><Type>NegativeKeywordList</Type></SharedEntity>' +
        '</SharedEntities></GetSharedEntitiesResponse>',
    );
    expect(await negativeListNames('555', 'tok')).toEqual(['[SB] Brand & Co', '[SB] Standard']);
    const [request] = soap.mock.calls[0]!;
    expect(request).toMatchObject({ action: 'GetSharedEntities', customerId: '777', body: '<SharedEntityType>NegativeKeywordList</SharedEntityType>' });
  });
});
