// apps/server/src/modules/jobs/alerts/brand-search-underperforming/services/google-ads.ts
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

export interface CampaignDailyRow {
  date: string;
  cost: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
}

export interface CampaignSearchData {
  campaignId: string;
  campaignName: string;
  labels: string[]; // tier names with reporting_ prefix stripped
  dailyRows: CampaignDailyRow[];
  impressionShare: number | null; // 30-day aggregate search IS (0–1), null if unavailable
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
  row: CampaignDailyRow,
  lagMap: Map<number, { search: number; shopping: number }>,
  today: Date,
): void {
  if (row.conversionValue === 0) return;
  const rowDate = new Date(row.date);
  const daysDiff = Math.max(
    0,
    Math.floor((today.getTime() - rowDate.getTime()) / (1000 * 60 * 60 * 24)),
  );
  const entry = lagMap.get(daysDiff);
  if (!entry) return;
  const lagValue = entry.search; // brand Search campaigns always use search lag
  if (lagValue > 0) row.conversionValue = row.conversionValue * lagValue;
}

export interface SearchCampaignResult {
  campaigns: Map<string, CampaignSearchData>;
  totalAccountSpend: number; // all campaign types — used as denominator for 5% spend threshold (Q8)
}

class BrandSearchGoogleAdsService {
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

  async getSearchCampaignData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<SearchCampaignResult> {
    const customer = this.getCustomer(customerId);

    const labelRows = await customer.query(`SELECT label.id, label.name FROM label`).catch(() => []);
    const labelMap = new Map<string, string>();
    for (const row of labelRows) {
      if (row.label?.id != null) {
        labelMap.set(String(row.label.id), String(row.label.name || ''));
      }
    }

    const rows = await customer.query(`
      SELECT
        campaign.id,
        campaign.name,
        campaign.labels,
        segments.date,
        metrics.cost_micros,
        metrics.clicks,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type = 'SEARCH'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
      ORDER BY campaign.id, segments.date
    `).catch((e: unknown) => {
      console.error(
        `[BrandSearch] Query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    // Fetch total account spend across ALL campaign types for the 5% threshold denominator.
    // Use customer-level daily rows (30 rows) instead of campaign-per-day (potentially thousands).
    const accountSpendRows = await customer.query(`
      SELECT metrics.cost_micros
      FROM customer
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `).catch(() => []);
    const totalAccountSpend = accountSpendRows.reduce(
      (s: number, r: any) => s + Number(r.metrics?.cost_micros || 0) / 1e6,
      0,
    );

    if (rows.length === 0) return { campaigns: new Map(), totalAccountSpend };

    const campaigns = new Map<string, CampaignSearchData>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const date = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      const cost = Number(row.metrics?.cost_micros || 0) / 1e6;

      if (!campaigns.has(campaignId)) {
        const labelResources: string[] = Array.isArray(row.campaign?.labels) ? row.campaign.labels : [];
        const tierNames = labelResources
          .map((resource: string) => {
            const labelId = resource.split('/').pop() ?? '';
            return labelMap.get(labelId) ?? '';
          })
          .filter((name: string) => name.startsWith('reporting_'))
          .map((name: string) => name.replace('reporting_', ''));

        campaigns.set(campaignId, {
          campaignId,
          campaignName: String(row.campaign?.name || ''),
          labels: tierNames,
          dailyRows: [],
          impressionShare: null,
        });
      }

      campaigns.get(campaignId)!.dailyRows.push({
        date,
        cost,
        clicks: Number(row.metrics?.clicks || 0),
        conversions: Number(row.metrics?.conversions || 0),
        conversionValue: Number(row.metrics?.conversions_value || 0),
      });
    }

    for (const data of campaigns.values()) {
      data.dailyRows.sort((a, b) => a.date.localeCompare(b.date));
    }

    // Fetch 30-day aggregate search impression share per campaign.
    // segments.date in WHERE causes per-day rows, so we accumulate and average across the period.
    const isRows = await customer.query(`
      SELECT campaign.id, metrics.search_impression_share, segments.date
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type = 'SEARCH'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
    `).catch(() => []);
    const isAccumulator = new Map<string, { total: number; count: number }>();
    for (const row of isRows) {
      const cid = String(row.campaign?.id || '');
      const is = row.metrics?.search_impression_share;
      if (!cid || is == null) continue;
      const acc = isAccumulator.get(cid) ?? { total: 0, count: 0 };
      acc.total += Number(is);
      acc.count += 1;
      isAccumulator.set(cid, acc);
    }
    for (const [cid, acc] of isAccumulator.entries()) {
      const data = campaigns.get(cid);
      if (!data) continue;
      data.impressionShare = acc.count > 0 ? acc.total / acc.count : null;
    }

    // Apply conversion lag adjustment to correct for under-reported recent revenue
    const lagMap = await fetchLagMap(customerId);
    if (lagMap.size > 0) {
      const today = new Date();
      for (const data of campaigns.values()) {
        for (const row of data.dailyRows) {
          applyLagToRow(row, lagMap, today);
        }
      }
    }

    return { campaigns, totalAccountSpend };
  }
}

export const brandSearchGoogleAdsService = new BrandSearchGoogleAdsService();