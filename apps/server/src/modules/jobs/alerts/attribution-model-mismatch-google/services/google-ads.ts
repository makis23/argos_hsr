// apps/server/src/modules/jobs/alerts/attribution-model-mismatch-google/services/google-ads.ts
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
  status: number | string | undefined;
}

export interface FlaggedAction {
  actionName: string;
  currentModel: string;
}

export interface AttributionScanResult {
  flaggedActions: FlaggedAction[];
}

const ATTRIBUTION_MODEL_NAMES: Record<number, string> = {
  101: 'Last Click',
  102: 'First Click',
  103: 'Linear',
  104: 'Time Decay',
  105: 'Position-Based',
  106: 'Data-Driven',
};

class GoogleAdsAttributionService {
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

    const [accountRow] = await customer.query(`
      SELECT customer.status FROM customer
    `);

    return {
      status: accountRow?.customer?.status ?? undefined, 
    };
  }

  async getBiddableCategories(customerId: string): Promise<Set<number>> {
    const customer = this.getCustomer(customerId);

    let rows: any[] = [];
    try {
      rows = await customer.query(`
        SELECT
          customer_conversion_goal.category,
          customer_conversion_goal.biddable
        FROM customer_conversion_goal
      `);
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return new Set();
      }
      throw queryError;
    }

    const biddableCategories = new Set<number>();
    for (const row of rows) {
      if (row.customer_conversion_goal?.biddable === true) {
        biddableCategories.add(Number(row.customer_conversion_goal.category));
      }
    }
    return biddableCategories;
  }

  async scanAttributionMismatches(customerId: string): Promise<AttributionScanResult> {
    const customer = this.getCustomer(customerId);

    const biddableCategories = await this.getBiddableCategories(customerId);

    let conversionRows: any[] = [];
    try {
      conversionRows = await customer.query(`
        SELECT
          conversion_action.id,
          conversion_action.name,
          conversion_action.status,
          conversion_action.category,
          conversion_action.include_in_conversions_metric,
          conversion_action.attribution_model_settings.attribution_model,
          conversion_action.attribution_model_settings.data_driven_model_status,
          conversion_action.primary_for_goal
        FROM conversion_action
        WHERE conversion_action.status = 'ENABLED'
      `);
    } catch (queryError: any) {
      const msg: string = queryError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return { flaggedActions: [] };
      }
      throw queryError;
    }

    const flaggedActions: FlaggedAction[] = [];

    for (const row of conversionRows) {
      const primaryForGoal: boolean = row.conversion_action?.primary_for_goal ?? false;
      const category: number = row.conversion_action?.category ?? 0;
      const model: number = row.conversion_action?.attribution_model_settings?.attribution_model ?? 0;
      const ddaStatus: number = row.conversion_action?.attribution_model_settings?.data_driven_model_status ?? 0;
      const actionName: string = row.conversion_action?.name ?? 'Unknown';

      if (!row.conversion_action?.include_in_conversions_metric) continue; // excluded from Conversions column (archived/inactive)
      if (!primaryForGoal) continue;           // secondary conversion action
      if (!biddableCategories.has(category)) continue; // category not used for bidding
      if (model === 106) continue;             // already Data-Driven
      if (model === 1) continue;               // UNKNOWN — externally managed (GA4/Store visits)
      if (model === 0) continue;               // UNSPECIFIED
      if (ddaStatus !== 2) continue;           // DDA not AVAILABLE

      const currentModel = ATTRIBUTION_MODEL_NAMES[model] ?? `Model ${model}`;
      flaggedActions.push({ actionName, currentModel });
    }

    return { flaggedActions };
  }
}

export const googleAdsAttributionService = new GoogleAdsAttributionService();