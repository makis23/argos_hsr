// apps/server/src/modules/jobs/alerts/high-budget-ratio/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';

const CHANNEL_TYPE_MAP: Record<string, string> = {
  '2': 'SEARCH',
  '3': 'DISPLAY',
  '4': 'SHOPPING',
  '6': 'VIDEO',
  '8': 'SMART',
  '9': 'DISCOVERY',
  '10': 'PERFORMANCE_MAX',
  '13': 'DEMAND_GEN',
};

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

export interface CampaignBudgetRow {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  dailyBudget: number;  // current daily budget in $
  isShared: boolean;
  labels: string[];     // reporting_ tier names with prefix stripped
  days: { date: string; cost: number }[];  // only days with cost > 0
}

class GoogleAdsService {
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

  async getCampaignBudgetData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Map<string, CampaignBudgetRow>> {
    const customer = this.getCustomer(customerId);

    const labelRows = await customer.query(`SELECT label.id, label.name FROM label`).catch(() => []);
    const labelMap = new Map<string, string>();
    for (const row of labelRows) {
      if (row.label?.id != null) {
        labelMap.set(String(row.label.id), String(row.label.name || ''));
      }
    }

    // PERFORMANCE_MAX excluded — separate alert handles PMax efficiency (Q2 pending)
    const rows = await customer.query(`
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        campaign.labels,
        campaign_budget.amount_micros,
        campaign_budget.explicitly_shared,
        segments.date,
        metrics.cost_micros
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY campaign.id, segments.date
    `).catch((e: unknown) => {
      console.error(
        `⚠️ High Budget Ratio query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    if (rows.length === 0) return new Map();

    const campaignMap = new Map<string, CampaignBudgetRow>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const date = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      if (!campaignMap.has(campaignId)) {
        const labelResources: string[] = Array.isArray(row.campaign?.labels) ? row.campaign.labels : [];
        const tierNames = labelResources
          .map((resource: string) => {
            const labelId = resource.split('/').pop() ?? '';
            return labelMap.get(labelId) ?? '';
          })
          .filter((name: string) => name.startsWith('reporting_'))
          .map((name: string) => name.replace('reporting_', ''));

        campaignMap.set(campaignId, {
          campaignId,
          campaignName: String(row.campaign?.name || ''),
          campaignType: (() => { const raw = String(row.campaign?.advertising_channel_type || ''); return CHANNEL_TYPE_MAP[raw] ?? raw; })(),
          dailyBudget: Number(row.campaign_budget?.amount_micros || 0) / 1e6,
          isShared: Boolean(row.campaign_budget?.explicitly_shared),
          labels: tierNames,
          days: [],
        });
      } else {
        // Budget is a live snapshot — keep the latest value from each row
        const entry = campaignMap.get(campaignId)!;
        entry.dailyBudget = Number(row.campaign_budget?.amount_micros || 0) / 1e6;
        entry.isShared = Boolean(row.campaign_budget?.explicitly_shared);
      }

      campaignMap.get(campaignId)!.days.push({
        date,
        cost: Number(row.metrics?.cost_micros || 0) / 1e6,
      });
    }

    for (const data of campaignMap.values()) {
      data.days.sort((a, b) => a.date.localeCompare(b.date));
    }

    return campaignMap;
  }
}

export const googleAdsService = new GoogleAdsService();
