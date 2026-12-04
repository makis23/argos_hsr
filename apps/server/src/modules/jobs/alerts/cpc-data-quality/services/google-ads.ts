// apps/server/src/modules/jobs/alerts/cpc-data-quality/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id:       env.GOOGLE_ADS_CLIENT_ID,
    client_secret:   env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token:   env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

export interface CampaignDailyRow {
  campaignId: string;
  campaignName: string;
  date: string;
  cost: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
}

class GoogleAdsDataQualityService {
  private client: GoogleAdsApi;

  constructor() {
    this.client = new GoogleAdsApi({
      client_id:       CONFIG.googleAds.client_id!,
      client_secret:   CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });
  }

  private getCustomer(customerId: string): Customer {
    return this.client.Customer({
      customer_id:       customerId,
      login_customer_id: CONFIG.googleAds.login_customer_id!,
      refresh_token:     CONFIG.googleAds.refresh_token!,
    });
  }

  async getCampaignDailyData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Map<string, CampaignDailyRow[]>> {
    const customer = this.getCustomer(customerId);

    const query = `
      SELECT
        campaign.id,
        campaign.name,
        segments.date,
        metrics.cost_micros,
        metrics.clicks,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.advertising_channel_type != 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY campaign.id, segments.date
    `;

    const rows = await customer.query(query).catch((e: unknown) => {
      console.error(
        `[CpcDataQuality] Query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    const campaignMap = new Map<string, CampaignDailyRow[]>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const date       = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      const dailyRow: CampaignDailyRow = {
        campaignId,
        campaignName:    String(row.campaign?.name || ''),
        date,
        cost:            Number(row.metrics?.cost_micros || 0) / 1e6,
        clicks:          Number(row.metrics?.clicks || 0),
        conversions:     Number(row.metrics?.conversions || 0),
        conversionValue: Number(row.metrics?.conversions_value || 0),
      };

      if (!campaignMap.has(campaignId)) campaignMap.set(campaignId, []);
      campaignMap.get(campaignId)!.push(dailyRow);
    }

    for (const days of campaignMap.values()) {
      days.sort((a, b) => a.date.localeCompare(b.date));
    }

    return campaignMap;
  }
}

export const googleAdsDataQualityService = new GoogleAdsDataQualityService();
