// apps/server/src/modules/jobs/alerts/active-ads-policy-disapprovals/services/google-ads.ts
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
  status: number | undefined;
}

export interface DisapprovedAdRow {
  adId: string;
  adType: number;
  campaignId: string;
  campaignName: string;
  adGroupName: string;
  policyEntries: any[];
  reviewStatus: number | undefined;
}

export interface AdMetrics {
  impressions: number;
  conversions: number;
  conversionValue: number;
}

export interface CampaignMetrics {
  impressions: number;
  clicks: number;
  conversionsValue: number;
}

class GoogleAdsDisapprovalService {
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

    const customerResponse = await customer.query(`
      SELECT customer.status
      FROM customer
      WHERE customer.id = '${customerId}'
      LIMIT 1
    `);

    const rawStatus = customerResponse?.[0]?.customer?.status;

    return {
     
      status: rawStatus === null ? undefined : (rawStatus as unknown as number),
    };
  }

  async getDisapprovedAds(customerId: string): Promise<DisapprovedAdRow[]> {
    const customer = this.getCustomer(customerId);

    let disapprovedRows: any[] = [];
    try {
      disapprovedRows = await customer.query(`
        SELECT
          ad_group_ad.ad.id,
          ad_group_ad.ad.type,
          ad_group_ad.policy_summary.approval_status,
          ad_group_ad.policy_summary.review_status,
          ad_group_ad.policy_summary.policy_topic_entries,
          ad_group.id,
          ad_group.name,
          campaign.id,
          campaign.name
        FROM ad_group_ad
        WHERE ad_group_ad.policy_summary.approval_status = 'DISAPPROVED'
          AND campaign.status = 'ENABLED'
          AND ad_group.status = 'ENABLED'
          AND ad_group_ad.status = 'ENABLED'
      `);
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return [];
      }
      throw queryError;
    }

    if (!disapprovedRows || disapprovedRows.length === 0) {
      return [];
    }

    return disapprovedRows.map((row: any) => ({
      adId: String(row.ad_group_ad?.ad?.id ?? ''),
      adType: row.ad_group_ad?.ad?.type ?? 0,
      campaignId: String(row.campaign?.id ?? ''),
      campaignName: row.campaign?.name ?? 'Unknown campaign',
      adGroupName: row.ad_group?.name ?? 'Unknown ad group',
      policyEntries: row.ad_group_ad?.policy_summary?.policy_topic_entries ?? [],
      reviewStatus: row.ad_group_ad?.policy_summary?.review_status,
    }));
  }

  async getAdMetrics(customerId: string, adIds: string[]): Promise<Map<string, AdMetrics>> {
    const customer = this.getCustomer(customerId);
    const metricsMap = new Map<string, AdMetrics>();

    if (adIds.length === 0) return metricsMap;

    try {
      const metricsRows = await customer.query(`
        SELECT
          ad_group_ad.ad.id,
          metrics.impressions,
          metrics.conversions,
          metrics.conversions_value
        FROM ad_group_ad
        WHERE ad_group_ad.ad.id IN (${adIds.join(',')})
          AND segments.date DURING LAST_30_DAYS
      `);

      for (const row of metricsRows) {
        const adId = String(row.ad_group_ad?.ad?.id ?? '');
        if (!adId) continue;
        const existing = metricsMap.get(adId) ?? { impressions: 0, conversions: 0, conversionValue: 0 };
        metricsMap.set(adId, {
          impressions: existing.impressions + Number(row.metrics?.impressions ?? 0),
          conversions: existing.conversions + Number(row.metrics?.conversions ?? 0),
          conversionValue: existing.conversionValue + Number(row.metrics?.conversions_value ?? 0),
        });
      }
    } catch (metricsError: any) {
      const msg: string = metricsError?.message ?? '';
      if (!msg.includes('NO_DATA_TO_DISPLAY')) {
        throw metricsError;
      }
    }

    return metricsMap;
  }

  async getCampaignMetrics(customerId: string, campaignIds: string[]): Promise<Map<string, CampaignMetrics>> {
    const customer = this.getCustomer(customerId);
    const campaignMetrics = new Map<string, CampaignMetrics>();

    if (campaignIds.length === 0) return campaignMetrics;

    try {
      const campaignMetricsRows = await customer.query(`
        SELECT
          campaign.id,
          campaign.name,
          metrics.impressions,
          metrics.clicks,
          metrics.conversions_value
        FROM campaign
        WHERE segments.date DURING LAST_30_DAYS
          AND campaign.id IN (${campaignIds.join(',')})
      `);

      for (const row of campaignMetricsRows) {
        const campaignName = String(row.campaign?.name ?? '');
        if (!campaignName) continue;
        const existing = campaignMetrics.get(campaignName);
        if (existing) {
          existing.impressions += Number(row.metrics?.impressions || 0);
          existing.clicks += Number(row.metrics?.clicks || 0);
          existing.conversionsValue += Number(row.metrics?.conversions_value || 0);
        } else {
          campaignMetrics.set(campaignName, {
            impressions: Number(row.metrics?.impressions || 0),
            clicks: Number(row.metrics?.clicks || 0),
            conversionsValue: Number(row.metrics?.conversions_value || 0),
          });
        }
      }
    } catch (campaignMetricsError: any) {
      const msg: string = campaignMetricsError?.message ?? '';
      if (!msg.includes('NO_DATA_TO_DISPLAY')) {
        throw campaignMetricsError;
      }
    }

    return campaignMetrics;
  }
}

export const googleAdsDisapprovalService = new GoogleAdsDisapprovalService();