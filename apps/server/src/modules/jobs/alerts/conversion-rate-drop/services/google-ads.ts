// apps/server/src/modules/jobs/alerts/conversion-rate-drop/services/google-ads.ts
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

export interface CvrDailyRow {
  campaignId: string;
  campaignName: string;
  campaignType: string; // SEARCH | SHOPPING | DISPLAY | etc.
  date: string;         // YYYY-MM-DD
  cost: number;
  clicks: number;
  conversions: number;        // lag-adjusted
  conversionValue: number;    // lag-adjusted
  labels: string[];           // tier names with reporting_ prefix stripped
}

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

function applyLagToRow(
  row: CvrDailyRow,
  lagMap: Map<number, { search: number; shopping: number }>,
  today: Date,
): void {
  const daysDiff = Math.max(
    0,
    Math.floor((today.getTime() - new Date(row.date).getTime()) / (1000 * 60 * 60 * 24)),
  );
  const entry = lagMap.get(daysDiff);
  if (!entry) return;
  const lagValue = row.campaignType === 'SHOPPING' ? entry.shopping : entry.search;
  if (lagValue <= 0) return;
  // Apply lag to both conversions and conversion value for accurate CVR calculation
  if (row.conversions > 0) row.conversions = row.conversions * lagValue;
  if (row.conversionValue > 0) row.conversionValue = row.conversionValue * lagValue;
}

class CvrGoogleAdsService {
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
   * Fetches 37 days of daily campaign data (all types except PMax) for an account.
   * Applies lag correction to both conversions and conversionValue.
   * Returns campaign map and whether lag data was available for this account.
   */
  async getCvrDailyData(
    customerId: string,
    startDate: string, // 37 days ago (YYYY-MM-DD)
    endDate: string,   // yesterday (YYYY-MM-DD)
  ): Promise<{ campaignMap: Map<string, CvrDailyRow[]>; hasLagData: boolean }> {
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
        campaign.advertising_channel_type,
        campaign.labels,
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
        `[CvrDrop] Google Ads query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    if (rows.length === 0) return { campaignMap: new Map(), hasLagData: false };

    const campaignLabels = new Map<string, string[]>();
    const campaignMap = new Map<string, CvrDailyRow[]>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const date = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      if (!campaignLabels.has(campaignId)) {
        const labelResources: string[] = Array.isArray(row.campaign?.labels) ? row.campaign.labels : [];
        const tierNames = labelResources
          .map((resource: string) => {
            const labelId = resource.split('/').pop() ?? '';
            return labelMap.get(labelId) ?? '';
          })
          .filter((name: string) => name.startsWith('reporting_'))
          .map((name: string) => name.replace('reporting_', ''));
        campaignLabels.set(campaignId, tierNames);
      }

      const labels = campaignLabels.get(campaignId)!;

      const dailyRow: CvrDailyRow = {
        campaignId,
        campaignName: String(row.campaign?.name || ''),
        campaignType: String(row.campaign?.advertising_channel_type || ''),
        date,
        cost: Number(row.metrics?.cost_micros || 0) / 1e6,
        clicks: Number(row.metrics?.clicks || 0),
        conversions: Number(row.metrics?.conversions || 0),
        conversionValue: Number(row.metrics?.conversions_value || 0),
        labels,
      };

      if (!campaignMap.has(campaignId)) campaignMap.set(campaignId, []);
      campaignMap.get(campaignId)!.push(dailyRow);
    }

    for (const days of campaignMap.values()) {
      days.sort((a, b) => a.date.localeCompare(b.date));
    }

    const lagMap = await fetchLagMap(customerId).catch(() => new Map<number, { search: number; shopping: number }>());
    const hasLagData = lagMap.size > 0;

    if (hasLagData) {
      const today = new Date();
      for (const days of campaignMap.values()) {
        for (const day of days) {
          applyLagToRow(day, lagMap, today);
        }
      }
    }

    return { campaignMap, hasLagData };
  }
}

export const cvrGoogleAdsService = new CvrGoogleAdsService();
