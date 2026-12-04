// apps/server/src/modules/jobs/alerts/high-spend-risk-nonbrand/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../../config/database';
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

interface LagRow extends RowDataPacket {
  lag_days: number;
  search_lag: number;
  shopping_lag: number;
}

async function fetchLagMap(
  accountId: string,
): Promise<Map<number, { search: number; shopping: number }>> {
  const cleanId = accountId.replace(/-/g, '');
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<LagRow[]>(
      `SELECT lag_days, search_lag, shopping_lag FROM conversion_lag_automation WHERE account_id = ?`,
      [cleanId],
    );
    const map = new Map<number, { search: number; shopping: number }>();
    for (const row of rows) {
      map.set(Number(row.lag_days), {
        search: Number(row.search_lag),
        shopping: Number(row.shopping_lag),
      });
    }
    return map;
  } finally {
    connection.release();
  }
}

export interface CampaignSpendData {
  campaignId: string;
  campaignName: string;
  dailyBudget: number; // in dollars (current budget)
  dailyRows: { date: string; cost: number; conversionValue: number }[]; // sorted oldest → newest
  labels: string[]; // reporting_ tier names with prefix stripped (match against reporting_targets.tier_name)
}

function isBrandCampaign(campaignName: string): boolean {
  if (/non.?brand/i.test(campaignName)) return false;
  return /brand/i.test(campaignName);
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

  /**
   * Fetches 28 days of daily spend data for enabled non-brand, non-PMax campaigns.
   * Returns a Map of campaignId → CampaignSpendData.
   */
  async getNonBrandCampaignSpend(
    customerId: string,
    startDate: string, // YYYY-MM-DD (28 days ago)
    endDate: string,   // YYYY-MM-DD (yesterday)
  ): Promise<Map<string, CampaignSpendData>> {
    const customer = this.getCustomer(customerId);

    // Build labelId → labelName map for this account
    const labelRows = await customer.query(`SELECT label.id, label.name FROM label`).catch(() => []);
    const labelMap = new Map<string, string>();
    for (const row of labelRows) {
      if (row.label?.id != null) {
        labelMap.set(String(row.label.id), String(row.label.name || ''));
      }
    }

    const query = `
      SELECT
        campaign.id,
        campaign.name,
        campaign.labels,
        campaign.advertising_channel_type,
        campaign_budget.amount_micros,
        segments.date,
        metrics.cost_micros,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY campaign.id, segments.date
    `;

    const rows = await customer.query(query).catch((e: unknown) => {
      console.error(
        `⚠️ High Spend Risk query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    if (rows.length === 0) return new Map();

    const lagMap = await fetchLagMap(customerId).catch(() => new Map<number, { search: number; shopping: number }>());
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const campaignMap = new Map<string, CampaignSpendData>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const campaignName = String(row.campaign?.name || '');
      const date = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      if (isBrandCampaign(campaignName)) continue;

      const dailyBudget = Number(row.campaign_budget?.amount_micros || 0) / 1e6;
      const cost = Number(row.metrics?.cost_micros || 0) / 1e6;
      let conversionValue = Number(row.metrics?.conversions_value || 0);

      // Apply conversion lag adjustment: recent days underreport revenue until
      // all conversions are attributed. Multipliers from conversion_lag_automation.
      if (conversionValue > 0 && lagMap.size > 0) {
        const rowDate = new Date(date);
        rowDate.setHours(0, 0, 0, 0);
        const daysDiff = Math.round((today.getTime() - rowDate.getTime()) / (1000 * 60 * 60 * 24));
        const lagEntry = lagMap.get(daysDiff);
        if (lagEntry) {
          const campaignType = String(row.campaign?.advertising_channel_type || '');
          const lagValue = campaignType === 'SHOPPING' ? lagEntry.shopping : lagEntry.search;
          if (lagValue > 0) conversionValue = conversionValue * lagValue;
        }
      }

      if (!campaignMap.has(campaignId)) {
        // Resolve reporting_ labels on first encounter for this campaign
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
          campaignName,
          dailyBudget,
          dailyRows: [],
          labels: tierNames,
        });
      }

      campaignMap.get(campaignId)!.dailyRows.push({ date, cost, conversionValue });
    }

    for (const data of campaignMap.values()) {
      data.dailyRows.sort((a, b) => a.date.localeCompare(b.date));
    }

    return campaignMap;
  }
}

export const googleAdsService = new GoogleAdsService();
