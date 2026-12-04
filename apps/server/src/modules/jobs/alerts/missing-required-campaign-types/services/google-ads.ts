// apps/server/src/modules/jobs/alerts/missing-required-campaign-types/services/google-ads.ts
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
  isEnabled: boolean;
}

export interface LabelMap {
  labelId: string;
  labelName: string;
}

export interface CampaignRow {
  id: string;
  name: string;
  advertisingChannelType: string;
  labelResources: string[];
}

export interface CampaignTypeCheckResult {
  hasBrandSearch: boolean;
  hasNonBrandPMax: boolean;
  totalCampaigns: number;
  filteredCampaigns: number;
}

class GoogleAdsCampaignTypeService {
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

    const [accountResult] = await customer.query(`SELECT customer.status FROM customer`);
    const rawStatus = String(accountResult?.customer?.status ?? '');
    const isEnabled = rawStatus === 'ENABLED' || rawStatus === '2';

    return {
      status: accountResult?.customer?.status,
      isEnabled,
    };
  }

  async getLabels(customerId: string): Promise<Map<string, string>> {
    const customer = this.getCustomer(customerId);

    const labelRows = await customer.query(`SELECT label.id, label.name FROM label`);
    const labelMap = new Map<string, string>();

    for (const row of labelRows as any[]) {
      if (row.label?.id != null) {
        labelMap.set(String(row.label.id), String(row.label.name ?? ''));
      }
    }

    return labelMap;
  }

  async getCampaigns(customerId: string): Promise<any[]> {
    const customer = this.getCustomer(customerId);

    try {
      return await customer.query(`
        SELECT
          campaign.id,
          campaign.name,
          campaign.advertising_channel_type,
          campaign.labels
        FROM campaign
        WHERE campaign.status != 'REMOVED'
      `);
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? String(queryError);
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return [];
      }
      throw queryError;
    }
  }

  filterExcludedCampaigns(campaignRows: any[], labelMap: Map<string, string>): any[] {
    return campaignRows.filter((row: any) => {
      const labelResources: string[] = row.campaign?.labels ?? [];
      const resolvedNames = labelResources.map((resource: string) => {
        const labelId = resource.split('/').pop()!;
        return labelMap.get(labelId) ?? '';
      });
      return !resolvedNames.some((name: string) => name.toLowerCase().startsWith('exclude'));
    });
  }

  checkRequiredCampaignTypes(activeCampaigns: any[]): CampaignTypeCheckResult {
    const hasBrandSearch = activeCampaigns.some((row: any) => {
      const name: string = row.campaign?.name ?? '';
      const channelType = String(row.campaign?.advertising_channel_type ?? '');
      const isSearch = channelType === 'SEARCH' || channelType === '2';
      const isBrand = /brand:/i.test(name) || /tier\s+brand:/i.test(name);
      return isSearch && isBrand;
    });

    const hasNonBrandPMax = activeCampaigns.some((row: any) => {
      const channelType = String(row.campaign?.advertising_channel_type ?? '');
      return channelType === 'PERFORMANCE_MAX' || channelType === '10';
    });

    return {
      hasBrandSearch,
      hasNonBrandPMax,
      totalCampaigns: activeCampaigns.length,
      filteredCampaigns: activeCampaigns.length,
    };
  }
}

export const googleAdsCampaignTypeService = new GoogleAdsCampaignTypeService();