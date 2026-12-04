// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-google/services/google-ads.ts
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

const CAMPAIGN_TYPE_NAMES: Record<number, string> = {
  2: 'Search',
  3: 'Display',
  4: 'Shopping',
  6: 'Video',
  9: 'Smart',
  10: 'Performance Max',
  12: 'Local',
  14: 'Demand Gen',
};

export interface FlaggedCampaign {
  name: string;
  type: string;
}

export interface NegativeListCheckResult {
  flaggedCampaigns: FlaggedCampaign[];
  skipped: boolean;
  skipReason?: string;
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

  async getAccountStatus(customerId: string): Promise<number | undefined> {
    const customer = this.getCustomer(customerId);
    const [accountRow] = await customer.query(`
      SELECT customer.status FROM customer
    `);
    return accountRow?.customer?.status as number | undefined;
  }

  async getEnabledCampaigns(customerId: string): Promise<any[]> {
    const customer = this.getCustomer(customerId);
    try {
      return await customer.query(`
        SELECT
          campaign.id,
          campaign.name,
          campaign.status,
          campaign.advertising_channel_type
        FROM campaign
        WHERE campaign.status = 'ENABLED'
      `);
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return [];
      }
      throw queryError;
    }
  }

  async getCampaignSharedNegativeLists(customerId: string): Promise<Set<number>> {
    const customer = this.getCustomer(customerId);
    try {
      const associations = await customer.query(`
        SELECT
          campaign.id,
          shared_set.id,
          shared_set.name
        FROM campaign_shared_set
        WHERE campaign.status = 'ENABLED'
          AND shared_set.type = 'NEGATIVE_KEYWORDS'
          AND shared_set.status = 'ENABLED'
      `);
      return new Set(associations.map((row: any) => row.campaign.id));
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return new Set();
      }
      throw queryError;
    }
  }

  async checkCampaignsWithoutNegativeLists(customerId: string): Promise<NegativeListCheckResult> {
    // Step 1: Account status pre-check
    const accountStatus = await this.getAccountStatus(customerId);
    if (accountStatus !== 2 && String(accountStatus) !== 'ENABLED') {
      return { flaggedCampaigns: [], skipped: true, skipReason: `account status: ${accountStatus} (not ENABLED)` };
    }

    // Step 2: Get all enabled campaigns
    const campaigns = await this.getEnabledCampaigns(customerId);

    // Step 3: Filter [SB] campaigns (exclude COS and Demand Gen)
    const sbCampaigns = campaigns.filter((c: any) => {
      const name = String(c.campaign?.name ?? '').toLowerCase();
      const channelType = Number(c.campaign?.advertising_channel_type);
      return name.startsWith('[sb]') && !name.includes('cos') && channelType !== 14;
    });

    // Step 4: Skip if no [SB] campaigns
    if (sbCampaigns.length === 0) {
      return { flaggedCampaigns: [], skipped: true, skipReason: 'no [SB] campaigns found' };
    }

    // Step 5: Get campaign/shared-set associations
    const campaignsWithLists = await this.getCampaignSharedNegativeLists(customerId);

    // Step 6: Diff — [SB] campaigns not in campaignsWithLists
    const flagged = sbCampaigns.filter(
      (c: any) => !campaignsWithLists.has(c.campaign.id)
    );

    const flaggedCampaigns: FlaggedCampaign[] = flagged.map((c: any) => ({
      name: String(c.campaign?.name ?? ''),
      type: CAMPAIGN_TYPE_NAMES[Number(c.campaign?.advertising_channel_type)] ?? 'Unknown',
    }));

    return { flaggedCampaigns, skipped: false };
  }
}

export const googleAdsNegativeListService = new GoogleAdsNegativeListService();