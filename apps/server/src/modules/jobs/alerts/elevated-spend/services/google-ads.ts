// apps/server/src/modules/jobs/alerts/elevated-spend/services/google-ads.ts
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

export interface LabelMetrics {
  spend: number;
  revenue: number; // lag-adjusted conversion value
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

class ElevatedSpendGoogleAdsService {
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
   * Fetches MTD campaign spend and revenue grouped by reporting label.
   * Uses label resource-name resolution (not campaign name matching) per
   * the documented edge case in the Elevated Spend Confluence page.
   *
   * Returns Map<tierName, { spend, revenue }>.
   * Campaigns with no reporting_ label are excluded.
   */
  async getMtdSpendByLabel(
    customerId: string,
    startDate: string, // first day of current month YYYY-MM-DD
    endDate: string,   // yesterday YYYY-MM-DD
  ): Promise<Map<string, LabelMetrics>> {
    const customer = this.getCustomer(customerId);

    // Resolve label resource names → human-readable names for this account.
    const labelRows = await customer.query(
      `SELECT label.id, label.name FROM label`,
    ).catch(() => []);

    const labelMap = new Map<string, string>(); // resource name → label name
    for (const row of labelRows) {
      if (row.label?.id != null) {
        labelMap.set(
          `customers/${customerId}/labels/${row.label.id}`,
          String(row.label.name || ''),
        );
      }
    }

    // Fetch daily spend/revenue per campaign with date segments so lag adjustment can be applied.
    const rows = await customer.query(`
      SELECT
        campaign.labels,
        campaign.advertising_channel_type,
        segments.date,
        metrics.cost_micros,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
    `).catch((e: unknown) => {
      console.error(
        `[ElevatedSpend] Google Ads query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    const lagMap = await fetchLagMap(customerId).catch(() => new Map<number, { search: number; shopping: number }>());
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const labelMetrics = new Map<string, LabelMetrics>();

    for (const row of rows) {
      const labelResources: string[] = Array.isArray(row.campaign?.labels)
        ? row.campaign.labels
        : [];

      const tierNames = labelResources
        .map(r => labelMap.get(r) ?? '')
        .filter(n => n.startsWith('reporting_'))
        .map(n => n.replace('reporting_', ''));

      if (tierNames.length === 0) continue;

      const cost = Number(row.metrics?.cost_micros || 0) / 1e6;
      let revenue = Number(row.metrics?.conversions_value || 0);

      // Apply conversion lag adjustment: recent days understate revenue until all
      // conversions are attributed. Multipliers from conversion_lag_automation.
      if (revenue > 0 && lagMap.size > 0) {
        const rowDate = new Date(String(row.segments?.date || ''));
        rowDate.setHours(0, 0, 0, 0);
        const daysDiff = Math.round((today.getTime() - rowDate.getTime()) / (1000 * 60 * 60 * 24));
        const lagEntry = lagMap.get(daysDiff);
        if (lagEntry) {
          const campaignType = String(row.campaign?.advertising_channel_type || '');
          const lagValue = campaignType === 'SHOPPING' ? lagEntry.shopping : lagEntry.search;
          if (lagValue > 0) revenue = revenue * lagValue;
        }
      }

      for (const tierName of tierNames) {
        const existing = labelMetrics.get(tierName) ?? { spend: 0, revenue: 0 };
        existing.spend += cost;
        existing.revenue += revenue;
        labelMetrics.set(tierName, existing);
      }
    }

    return labelMetrics;
  }
}

export const googleAdsService = new ElevatedSpendGoogleAdsService();
