// apps/server/src/modules/jobs/alerts/missing-negative-lists-microsoft/services/bing-ads.ts
import { BingAdsApiService } from '../../../../dev-tools/bing-ads-api/service';
import env from '../../../../../config/env';

const CAMPAIGN_MANAGEMENT_ENDPOINT =
  'https://campaign.api.bingads.microsoft.com/Api/Advertiser/CampaignManagement/v13/CampaignManagementService.svc';
const CAMPAIGN_MANAGEMENT_NAMESPACE =
  'https://bingads.microsoft.com/CampaignManagement/v13';

class BingAdsNegativeListService {
  private bingService: BingAdsApiService;

  constructor() {
    this.bingService = new BingAdsApiService();
  }

  /**
   * Fetches all negative keyword list names for a given Bing Ads account
   * via the GetSharedEntities SOAP call.
   */
  async getNegativeKeywordListNames(accountId: string): Promise<string[]> {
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
    <GetSharedEntitiesRequest xmlns="${CAMPAIGN_MANAGEMENT_NAMESPACE}">
      <SharedEntityType>NegativeKeywordList</SharedEntityType>
    </GetSharedEntitiesRequest>
  </s:Body>
</s:Envelope>`;

    const response = await fetch(CAMPAIGN_MANAGEMENT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: 'GetSharedEntities',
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

    const listNames: string[] = [];
    const nameRegex = /<Name>([^<]+)<\/Name>/g;
    let match: RegExpExecArray | null;
    while ((match = nameRegex.exec(responseText)) !== null) {
      listNames.push(match[1]!);
    }

    return listNames;
  }
}

export const bingAdsNegativeListService = new BingAdsNegativeListService();