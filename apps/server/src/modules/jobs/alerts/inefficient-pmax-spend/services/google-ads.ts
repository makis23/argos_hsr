// apps/server/src/modules/jobs/alerts/inefficient-pmax-spend/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../../config/database';
import env from '../../../../../config/env';

interface LagRow extends RowDataPacket {
  lag_days: number;
  search_lag: number;
}

async function fetchLagMap(
  accountId: string,
): Promise<Map<number, number>> {
  const cleanId = accountId.replace(/-/g, '');
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<LagRow[]>(
      `SELECT lag_days, search_lag FROM conversion_lag_automation WHERE account_id = ?`,
      [cleanId],
    );
    const map = new Map<number, number>();
    for (const row of rows) {
      map.set(Number(row.lag_days), Number(row.search_lag));
    }
    return map;
  } finally {
    connection.release();
  }
}

const CONFIG = {
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''),
  },
};

export interface PmaxDailyRow {
  date: string;
  cost: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
}

export interface PmaxNetworkRow {
  date: string;
  networkType: string; // SEARCH, SEARCH_PARTNERS, CONTENT, YOUTUBE, GMAIL, DISCOVER, MAPS
  cost: number;
}

export interface PmaxCampaignData {
  campaignId: string;
  campaignName: string;
  labels: string[];
  days: PmaxDailyRow[];          // aggregated per day across all networks
  networkRows: PmaxNetworkRow[]; // per-day per-network spend for Reach Expansion detection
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

  async getPmaxCampaignData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Map<string, PmaxCampaignData>> {
    const customer = this.getCustomer(customerId);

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
        segments.date,
        segments.ad_network_type,
        metrics.cost_micros,
        metrics.clicks,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
      ORDER BY campaign.id, segments.date
    `;

    const rows = await customer.query(query).catch((e: unknown) => {
      console.error(
        `⚠️ Inefficient PMax query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

    if (rows.length === 0) return new Map();

    const lagMap = await fetchLagMap(customerId).catch(() => new Map<number, number>());
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const campaignMeta = new Map<string, { name: string; labels: string[] }>();
    const dailyAccum = new Map<string, Map<string, PmaxDailyRow>>();
    const networkAccum = new Map<string, PmaxNetworkRow[]>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const campaignName = String(row.campaign?.name || '');
      const date = String(row.segments?.date || '');
      const networkType = String(row.segments?.ad_network_type || 'UNKNOWN');
      if (!campaignId || !date) continue;

      const cost = Number(row.metrics?.cost_micros || 0) / 1e6;
      const clicks = Number(row.metrics?.clicks || 0);
      const conversions = Number(row.metrics?.conversions || 0);
      let conversionValue = Number(row.metrics?.conversions_value || 0);

      if (conversionValue > 0 && lagMap.size > 0) {
        const rowDate = new Date(date);
        rowDate.setHours(0, 0, 0, 0);
        const daysDiff = Math.round((today.getTime() - rowDate.getTime()) / (1000 * 60 * 60 * 24));
        const lagValue = lagMap.get(daysDiff);
        if (lagValue && lagValue > 0) conversionValue = conversionValue * lagValue;
      }

      if (!campaignMeta.has(campaignId)) {
        const labelResources: string[] = Array.isArray(row.campaign?.labels) ? row.campaign.labels : [];
        const tierNames = labelResources
          .map((resource: string) => {
            const labelId = resource.split('/').pop() ?? '';
            return labelMap.get(labelId) ?? '';
          })
          .filter((name: string) => name.startsWith('reporting_'))
          .map((name: string) => name.replace('reporting_', ''));

        campaignMeta.set(campaignId, { name: campaignName, labels: tierNames });
        dailyAccum.set(campaignId, new Map());
        networkAccum.set(campaignId, []);
      }

      // Aggregate per (campaign, date) — used for Active Hangover and Stop Loss
      const dateMap = dailyAccum.get(campaignId)!;
      if (!dateMap.has(date)) {
        dateMap.set(date, { date, cost: 0, clicks: 0, conversions: 0, conversionValue: 0 });
      }
      const day = dateMap.get(date)!;
      day.cost += cost;
      day.clicks += clicks;
      day.conversions += conversions;
      day.conversionValue += conversionValue;

      // Store per-network cost — used for Reach Expansion detection
      if (cost > 0) {
        networkAccum.get(campaignId)!.push({ date, networkType, cost });
      }
    }

    const campaignMap = new Map<string, PmaxCampaignData>();
    for (const [campaignId, meta] of campaignMeta) {
      const dateMap = dailyAccum.get(campaignId)!;
      const days = [...dateMap.values()].sort((a, b) => a.date.localeCompare(b.date));
      const networkRows = networkAccum.get(campaignId)!;
      campaignMap.set(campaignId, {
        campaignId,
        campaignName: meta.name,
        labels: meta.labels,
        days,
        networkRows,
      });
    }

    return campaignMap;
  }
}

export const googleAdsService = new GoogleAdsService();
