// apps/server/src/modules/jobs/alerts/billing-payment-microsoft/services/bing-ads.ts
import { BingAdsApiService } from '../../../../dev-tools/bing-ads-api/service';
import env from '../../../../../config/env';

const CUSTOMER_MANAGEMENT_URL =
  'https://clientcenter.api.bingads.microsoft.com/Api/CustomerManagement/v13/CustomerManagementService.svc';

export interface BingAccountStatusResult {
  lifeCycleStatus: string | null;
  financialStatus: string | null;
  pauseReason: number | null;
}

class BingAdsBillingService {
  private bingService: BingAdsApiService;

  constructor() {
    this.bingService = new BingAdsApiService();
  }

  async getAccountStatus(accountId: string): Promise<BingAccountStatusResult> {
    const accessToken = await this.bingService.refreshAccessToken();

    const soapRequest = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Header>
    <h:AuthenticationToken xmlns:h="https://bingads.microsoft.com/Customer/v13">${accessToken}</h:AuthenticationToken>
    <h:DeveloperToken xmlns:h="https://bingads.microsoft.com/Customer/v13">${env.BING_ADS_DEVELOPER_TOKEN}</h:DeveloperToken>
  </s:Header>
  <s:Body>
    <GetAccountRequest xmlns="https://bingads.microsoft.com/Customer/v13">
      <AccountId>${accountId}</AccountId>
    </GetAccountRequest>
  </s:Body>
</s:Envelope>`;

    const response = await fetch(CUSTOMER_MANAGEMENT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: 'GetAccount',
      },
      body: soapRequest,
    });

    const responseText = await response.text();

    if (responseText.includes('s:Fault')) {
      const codeMatch = responseText.match(/<(?:[a-z]:)?Code[^>]*>(\d+)<\/(?:[a-z]:)?Code>/);
      const errorCode = codeMatch?.[1];

      if (errorCode === '1001') {
        throw new Error('Unauthorized (code 1001)');
      }

      const faultMatch = responseText.match(/<faultstring[^>]*>(.*?)<\/faultstring>/);
      const faultMsg = faultMatch?.[1] ?? 'Unknown SOAP fault';
      throw new Error(faultMsg);
    }

    const lifeCycleMatch = responseText.match(
      /<(?:[a-z]:)?AccountLifeCycleStatus[^>]*>(.*?)<\/(?:[a-z]:)?AccountLifeCycleStatus>/,
    );
    const financialMatch = responseText.match(
      /<(?:[a-z]:)?AccountFinancialStatus[^>]*>(.*?)<\/(?:[a-z]:)?AccountFinancialStatus>/,
    );
    const pauseReasonMatch = responseText.match(
      /<(?:[a-z]:)?PauseReason[^>]*>(\d+)<\/(?:[a-z]:)?PauseReason>/,
    );

    return {
      lifeCycleStatus: lifeCycleMatch?.[1] ?? null,
      financialStatus: financialMatch?.[1] ?? null,
      pauseReason: pauseReasonMatch?.[1] != null ? parseInt(pauseReasonMatch[1], 10) : null,
    };
  }
}

export const bingAdsBillingService = new BingAdsBillingService();