// apps/server/src/modules/jobs/alerts/budget-constrained/services/google-ads.ts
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

const CHANNEL_TYPE_MAP: Record<string, string> = {
  '2': 'SEARCH',
  '4': 'SHOPPING',
  '10': 'PERFORMANCE_MAX',
};

export interface CampaignIsData {
  campaignId: string;
  campaignName: string;
  campaignType: string; // 'SEARCH' | 'SHOPPING' | 'PERFORMANCE_MAX'
  dailyBudget: number;
  labels: string[]; // reporting_ tier names with prefix stripped
  dailyRows: {
    date: string;
    cost: number;
    conversionValue: number;
    budgetLostIs: number | null;
  }[];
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
   * Fetches 30 days of daily spend + impression share data for enabled
   * Search, Shopping, and PMax campaigns.
   */
  async getCampaignIsData(
    customerId: string,
    startDate: string,
    endDate: string,
  ): Promise<Map<string, CampaignIsData>> {
    const customer = this.getCustomer(customerId);

    const labelRows = await customer
      .query(`SELECT label.id, label.name FROM label`)
      .catch(() => []);
    const labelMap = new Map<string, string>();
    for (const row of labelRows) {
      if (row.label?.id != null) {
        labelMap.set(String(row.label.id), String(row.label.name || ''));
      }
    }

    const rows = await customer
      .query(
        `
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        campaign.labels,
        campaign_budget.amount_micros,
        segments.date,
        metrics.cost_micros,
        metrics.conversions_value,
        metrics.search_budget_lost_impression_share
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type IN ('SEARCH', 'SHOPPING', 'PERFORMANCE_MAX')
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY campaign.id, segments.date
    `,
      )
      .catch((e: unknown) => {
        console.error(
          `⚠️ Budget-Constrained query failed for ${customerId}:`,
          e instanceof Error ? e.message : String(e),
        );
        return [];
      });

    if (rows.length === 0) return new Map();

    const campaignMap = new Map<string, CampaignIsData>();

    for (const row of rows) {
      const campaignId = String(row.campaign?.id || '');
      const date = String(row.segments?.date || '');
      if (!campaignId || !date) continue;

      if (!campaignMap.has(campaignId)) {
        const labelResources: string[] = Array.isArray(row.campaign?.labels)
          ? row.campaign.labels
          : [];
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
          campaignType: (() => {
            const raw = String(row.campaign?.advertising_channel_type || '');
            return CHANNEL_TYPE_MAP[raw] ?? raw;
          })(),
          dailyBudget: Number(row.campaign_budget?.amount_micros || 0) / 1e6,
          labels: tierNames,
          dailyRows: [],
        });
      }

      const isRaw = row.metrics?.search_budget_lost_impression_share;
      const budgetLostIs = isRaw === null || isRaw === undefined ? null : Number(isRaw);

      campaignMap.get(campaignId)!.dailyRows.push({
        date,
        cost: Number(row.metrics?.cost_micros || 0) / 1e6,
        conversionValue: Number(row.metrics?.conversions_value || 0),
        budgetLostIs,
      });
    }

    for (const data of campaignMap.values()) {
      data.dailyRows.sort((a, b) => a.date.localeCompare(b.date));
    }

    return campaignMap;
  }

  /**
   * Returns whether the account has an active account-level budget and, if so,
   * its approved monthly spending limit in dollars. Returns null for the limit
   * when no account budget exists or when the limit is INFINITE (no cap).
   * Summing campaign daily budgets is not a reliable proxy — use this instead.
   */
  async getAccountBudgetInfo(
    customerId: string,
  ): Promise<{ hasAccountBudget: boolean; monthlyLimitDollars: number | null }> {
    const customer = this.getCustomer(customerId);
    let rows: any[];
    try {
      // NOTE: the field is `approved_spending_limit_type` — `spending_limit_type`
      // is not a valid field and made this query 400 for every account, which was
      // then swallowed and mislabeled every account as having no account budget.
      rows = await customer.query(
        `SELECT account_budget.status,
                account_budget.approved_spending_limit_micros,
                account_budget.approved_spending_limit_type,
                account_budget.approved_end_date_time
         FROM account_budget
         WHERE account_budget.status = 'APPROVED'`,
      );
    } catch (e: unknown) {
      // A failed query must NOT be silently treated as "no budget" — log it.
      console.error(
        `⚠️ Budget-Constrained account_budget query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return { hasAccountBudget: false, monthlyLimitDollars: null };
    }

    if (rows.length === 0) return { hasAccountBudget: false, monthlyLimitDollars: null };

    // Monthly-invoiced accounts have one approved budget per period; the current one
    // is the latest by end date (ISO datetime strings sort lexicographically).
    const current = rows.reduce((latest, row) => {
      const a = String(row.account_budget?.approved_end_date_time ?? '');
      const b = String(latest.account_budget?.approved_end_date_time ?? '');
      return a > b ? row : latest;
    });
    const ab = current.account_budget ?? {};

    // INFINITE = an approved budget with no in-platform spending cap (typical for
    // invoiced accounts). The account HAS a budget; there is just no finite ceiling.
    if (ab.approved_spending_limit_type === 'INFINITE') {
      return { hasAccountBudget: true, monthlyLimitDollars: null };
    }
    const limitMicros = Number(ab.approved_spending_limit_micros || 0);
    if (limitMicros > 0) {
      return { hasAccountBudget: true, monthlyLimitDollars: limitMicros / 1_000_000 };
    }
    // Approved budget exists but no usable finite limit surfaced.
    return { hasAccountBudget: true, monthlyLimitDollars: null };
  }
}

export const googleAdsService = new GoogleAdsService();
