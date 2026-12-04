// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-microsoft/services/bing-ads.ts
import { BingAdsApiService } from '../../../../dev-tools/bing-ads-api/service';
import env from '../../../../../config/env';

const CAMPAIGN_MANAGEMENT_ENDPOINT =
  'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc';
const CAMPAIGN_MANAGEMENT_NAMESPACE =
  'https://bingads.microsoft.com/CampaignManagement/v13';

export interface RawCampaign {
  id: string;
  name: string;
  type: string;
}

class BingAdsCampaignNegativeListService {
  private bingService: BingAdsApiService;

  constructor() {
    this.bingService = new BingAdsApiService();
  }

  /**
   * Fetches all active [SB] campaigns (excluding "cos" in name) for the given account.
   * Campaign types requested: Search, Shopping, PerformanceMax.
   */
  async getActiveSbCampaigns(accountId: string): Promise<RawCampaign[]> {
    const accessToken = await this.bingService.refreshAccessToken();

    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${env.BING_ADS_DEVELOPER_TOKEN}</h:DeveloperToken>
    <h:CustomerId xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${env.BING_ADS_CUSTOMER_ID}</h:CustomerId>
    <h:CustomerAccountId xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <GetCampaignsByAccountIdRequest xmlns="${CAMPAIGN_MANAGEMENT_NAMESPACE}">
      <AccountId>${accountId}</AccountId>
      <CampaignType>Search Shopping PerformanceMax</CampaignType>
    </GetCampaignsByAccountIdRequest>
  </s:Body>
</s:Envelope>`;

    const response = await fetch(CAMPAIGN_MANAGEMENT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: 'GetCampaignsByAccountId',
      },
      body: soapRequest,
    });

    const responseText = await response.text();

    if (responseText.includes('s:Fault')) {
      const isAuthError = responseText.includes('UserIsNotAuthorized');
      const faultMatch = responseText.match(/<faultstring[^>]*>(.*?)<\/faultstring>/);
      const faultMsg = faultMatch?.[1] ?? 'Unknown SOAP fault';
      throw new Error(
        isAuthError
          ? `${faultMsg} — account may be under a different manager account`
          : faultMsg,
      );
    }

    const decodeName = (name: string) =>
      name
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");

    const campaigns: RawCampaign[] = [];
    const campaignBlockRegex = /<Campaign>([\s\S]*?)<\/Campaign>/g;
    let match: RegExpExecArray | null;

    while ((match = campaignBlockRegex.exec(responseText)) !== null) {
      const block = match[1]!;
      const idMatch = block.match(/<Id>(\d+)<\/Id>/);
      const nameMatch = block.match(/<Name>([^<]+)<\/Name>/);
      const statusMatch = block.match(/<Status>([^<]+)<\/Status>/);
      const typeMatch = block.match(/<CampaignType>([^<]+)<\/CampaignType>/);

      if (!idMatch || !nameMatch || !statusMatch) continue;
      if (statusMatch[1] !== 'Active') continue;

      const name = decodeName(nameMatch[1]!);
      const nameLower = name.toLowerCase();
      if (!nameLower.startsWith('[sb]')) continue;
      if (nameLower.includes('cos')) continue;

      campaigns.push({
        id: idMatch[1]!,
        name,
        type: typeMatch?.[1] ?? 'Unknown',
      });
    }

    return campaigns;
  }

  /**
   * Given a list of campaign IDs, returns the set of campaign IDs that have
   * at least one negative keyword list attached.
   */
  async getCampaignIdsWithNegativeLists(
    accountId: string,
    campaignIds: string[],
  ): Promise<Set<string>> {
    const accessToken = await this.bingService.refreshAccessToken();

    const campaignIdsXml = campaignIds.map(id => `<long>${id}</long>`).join('\n        ');

    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${env.BING_ADS_DEVELOPER_TOKEN}</h:DeveloperToken>
    <h:CustomerId xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${env.BING_ADS_CUSTOMER_ID}</h:CustomerId>
    <h:CustomerAccountId xmlns:h="${CAMPAIGN_MANAGEMENT_NAMESPACE}">${accountId}</h:CustomerAccountId>
  </s:Header>
  <s:Body>
    <GetSharedEntityAssociationsByCampaignIdsRequest xmlns="${CAMPAIGN_MANAGEMENT_NAMESPACE}">
      <CampaignIds>
        ${campaignIdsXml}
      </CampaignIds>
      <EntityType>Campaign</EntityType>
      <SharedEntityType>NegativeKeywordList</SharedEntityType>
    </GetSharedEntityAssociationsByCampaignIdsRequest>
  </s:Body>
</s:Envelope>`;

    const response = await fetch(CAMPAIGN_MANAGEMENT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: 'GetSharedEntityAssociationsByCampaignIds',
      },
      body: soapRequest,
    });

    const responseText = await response.text();

    if (responseText.includes('s:Fault')) {
      const faultMatch = responseText.match(/<faultstring[^>]*>(.*?)<\/faultstring>/);
      const faultMsg = faultMatch?.[1] ?? 'Unknown SOAP fault';
      throw new Error(faultMsg);
    }

    const withLists = new Set<string>();
    const entityIdRegex = /<EntityId>(\d+)<\/EntityId>/g;
    let entityMatch: RegExpExecArray | null;
    while ((entityMatch = entityIdRegex.exec(responseText)) !== null) {
      withLists.add(entityMatch[1]!);
    }

    return withLists;
  }
}

export const bingAdsCampaignNegativeListService = new BingAdsCampaignNegativeListService();