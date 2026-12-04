// apps/server/src/modules/jobs/alerts/shopping-campaign-without-feed/services/google-ads.ts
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

export interface ShoppingCampaignRow {
  campaignId: string;
  campaignName: string;
  advertisingChannelType: string;
  merchantId: number | null;
  feedLabel: string | null;
}

export interface AccountStatusResult {
  status: number | string | null | undefined;
}

class GoogleAdsShoppingService {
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
      SELECT customer.status FROM customer LIMIT 1
    `);

    return {
      status: accountRow?.customer?.status,
    };
  }

  async getShoppingAndPMaxCampaigns(customerId: string): Promise<ShoppingCampaignRow[]> {
    const customer = this.getCustomer(customerId);

    let rows: any[];
    try {
      rows = await customer.query(`
        SELECT
          campaign.id,
          campaign.name,
          campaign.advertising_channel_type,
          campaign.shopping_setting.merchant_id,
          campaign.shopping_setting.feed_label
        FROM campaign
        WHERE campaign.advertising_channel_type IN ('SHOPPING')
          AND campaign.status = 'ENABLED'
      `);
    } catch (queryErr: any) {
      const msg: string = queryErr?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return [];
      }
      throw queryErr;
    }

    if (!rows || rows.length === 0) {
      return [];
    }

    return rows.map(row => ({
      campaignId: String(row.campaign?.id ?? ''),
      campaignName: row.campaign?.name ?? 'Unknown Campaign',
      advertisingChannelType: row.campaign?.advertising_channel_type ?? '',
      merchantId: row.campaign?.shopping_setting?.merchant_id
        ? Number(row.campaign.shopping_setting.merchant_id)
        : null,
      feedLabel: row.campaign?.shopping_setting?.feed_label ?? null,
    }));
  }
}

export const googleAdsShoppingService = new GoogleAdsShoppingService();