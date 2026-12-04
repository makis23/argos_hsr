// apps/server/src/modules/jobs/alerts/account-policy-warning/services/google-ads.ts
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
  status: string | number | undefined; 
  descriptiveName: string | undefined;
}

export interface PolicyScanResult {
  flaggedAdGroupCount: number;
  policyTopics: string[];
}

class GoogleAdsPolicyService {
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
      SELECT customer.id, customer.descriptive_name, customer.status
      FROM customer
      LIMIT 1
    `);

    return {
      status: accountRow?.customer?.status ?? undefined,
      descriptiveName: accountRow?.customer?.descriptive_name ?? undefined,
    };
  }

  async scanPolicyViolations(customerId: string): Promise<PolicyScanResult> {
    const customer = this.getCustomer(customerId);

    let policyRows: any[] = [];
    try {
      policyRows = await customer.query(`
        SELECT
          ad_group_ad.ad_group,
          ad_group_ad.policy_summary.approval_status,
          ad_group_ad.policy_summary.policy_topic_entries
        FROM ad_group_ad
        WHERE ad_group_ad.status != 'REMOVED'
          AND ad_group_ad.policy_summary.approval_status = 'DISAPPROVED'
      `);
    } catch (policyError: any) {
      const msg: string = policyError?.message ?? '';
      if (msg.includes('NO_DATA_TO_DISPLAY')) {
        return { flaggedAdGroupCount: 0, policyTopics: [] };
      }
      throw policyError;
    }

    if (!policyRows || policyRows.length === 0) {
      return { flaggedAdGroupCount: 0, policyTopics: [] };
    }

    const flaggedAdGroups = new Set<string>();
    const topicSet = new Set<string>();

    for (const row of policyRows) {
      if (flaggedAdGroups.size >= 3) break;

      const adGroup: string = row.ad_group_ad?.ad_group ?? '';
      const entries: any[] = row.ad_group_ad?.policy_summary?.policy_topic_entries ?? [];

      const hasFlaggedEntry = entries.some((e: any) =>
        e?.type === 'PROHIBITED' || e?.topic === 'WEBSITE_CANNOT_BE_CRAWLED'
      );

      if (hasFlaggedEntry) {
        flaggedAdGroups.add(adGroup);
        entries.forEach((e: any) => {
          if (e?.type === 'PROHIBITED' || e?.topic === 'WEBSITE_CANNOT_BE_CRAWLED') {
            topicSet.add(e?.topic ?? e?.type ?? 'UNKNOWN');
          }
        });
      }
    }

    return {
      flaggedAdGroupCount: flaggedAdGroups.size,
      policyTopics: Array.from(topicSet),
    };
  }
}

export const googleAdsPolicyService = new GoogleAdsPolicyService();