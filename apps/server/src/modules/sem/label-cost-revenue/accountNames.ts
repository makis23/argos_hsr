// apps/server/src/modules/sem/label-cost-revenue/accountNames.ts
import type { LabelCostRevenuePlatform } from '@argos/types';
import env from '../../../config/env';
import { GoogleAdsAuth } from '../../../config/googleAdsAuth';
import { BingAdsApiService } from '../../dev-tools/bing-ads-api/service';
import { log } from '../../../utils/log';

const MODULE = 'label-cost-revenue';
const CUSTOMER_MANAGEMENT_URL =
  'https://clientcenter.api.bingads.microsoft.com/Api/CustomerManagement/v13/CustomerManagementService.svc';

export const accountKey = (platform: LabelCostRevenuePlatform, accountId: string) => `${platform}:${accountId}`;

const decodeXml = (value: string) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

async function getGoogleName(accountId: string): Promise<string | undefined> {
  const auth = GoogleAdsAuth.getInstance();
  await auth.refreshClient();
  const customer = auth.getClient().Customer({
    customer_id: accountId,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });
  const [row] = await customer.query('SELECT customer.descriptive_name FROM customer LIMIT 1');
  return row?.customer?.descriptive_name ?? undefined;
}

async function getMicrosoftName(accountId: string, accessToken: string): Promise<string | undefined> {
  const response = await fetch(CUSTOMER_MANAGEMENT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: 'GetAccount' },
    body: `<?xml version="1.0" encoding="UTF-8"?>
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
</s:Envelope>`,
  });
  const text = await response.text();
  if (text.includes('s:Fault')) throw new Error(text.match(/<faultstring[^>]*>(.*?)<\/faultstring>/)?.[1] ?? 'SOAP fault');
  const name = text.match(/<(?:\w+:)?Name>(.*?)<\/(?:\w+:)?Name>/)?.[1];
  return name ? decodeXml(name) : undefined;
}

/**
 * Names of the given ad accounts from Google/Microsoft Ads, keyed by accountKey. Accounts whose name
 * can't be fetched are left out (callers show the account ID instead).
 */
export async function getAccountNames(
  accounts: { platform: LabelCostRevenuePlatform; accountId: string }[]
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Map(accounts.map((a) => [accountKey(a.platform, a.accountId), a])).values()];
  // One Microsoft token for the whole run; refreshAccessToken doesn't cache.
  const microsoftToken = unique.some((a) => a.platform === 'microsoft')
    ? await new BingAdsApiService().refreshAccessToken().catch((error) => {
        log.warn(MODULE, 'Microsoft token refresh failed; showing account IDs', undefined, error);
        return null;
      })
    : null;

  await Promise.all(
    unique.map(async ({ platform, accountId }) => {
      try {
        const name =
          platform === 'google'
            ? await getGoogleName(accountId)
            : microsoftToken
              ? await getMicrosoftName(accountId, microsoftToken)
              : undefined;
        if (name) names.set(accountKey(platform, accountId), name);
      } catch (error) {
        log.warn(MODULE, `Could not fetch the name of ${platform} account ${accountId}`, undefined, error);
      }
    })
  );
  return names;
}
