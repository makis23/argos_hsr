// apps/server/src/modules/jobs/alerts/missing-negative-lists-google/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

export interface AccountStatusResult {
  status: number | string | null | undefined;
}
export interface SharedNegativeList {
  name: string;
}

class GoogleAdsNegativeListService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id: CONFIG.googleAds.client_id!,
      client_secret: CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id: customerId,
      login_customer_id: CONFIG.googleAds.login_customer_id!,
      refresh_token: CONFIG.googleAds.refresh_token!,
    });
  }

  async getAccountStatus(customerId: string): Promise<AccountStatusResult> {
    const customer = this.getCustomer(customerId);

    const [accountRow] = await customer.query(`
      SELECT customer.status FROM customer
    `);

    return {
      status: accountRow?.customer?.status,
    };
  }

  async getEnabledNegativeKeywordLists(customerId: string): Promise<string[]> {
    const customer = this.getCustomer(customerId);

    try {
      const sharedSetRows = await customer.query(`
        SELECT
          shared_set.id,
          shared_set.name,
          shared_set.type,
          shared_set.status
        FROM shared_set
        WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
          AND shared_set.status = 'ENABLED'
      `);

      return sharedSetRows.map((row: any) => String(row.shared_set?.name ?? ''));
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return [];
      }
      throw queryError;
    }
  }
}

export const googleAdsNegativeListService = new GoogleAdsNegativeListService();