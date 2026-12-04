// apps/server/src/modules/jobs/alerts/duplicate-reporting-label/services/google-ads.ts
import { GoogleAdsApi, Customer } from 'google-ads-api';
import env from '../../../../../config/env';
import type { CampaignLabelInfo } from '@argos/types';

const client = new GoogleAdsApi({
  client_id: env.GOOGLE_ADS_CLIENT_ID!,
  client_secret: env.GOOGLE_ADS_CLIENT_SECRET!,
  developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN!,
});

const LOGIN_CUSTOMER_ID = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, '');

function getCustomer(customerId: string): Customer {
  return client.Customer({
    customer_id: customerId,
    login_customer_id: LOGIN_CUSTOMER_ID!,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN!,
  });
}

export async function getCampaignsWithReportingLabels(
  customerId: string,
): Promise<CampaignLabelInfo[]> {
  const customer = getCustomer(customerId);

  const labelRows = await customer
    .query(`SELECT label.id, label.name FROM label`)
    .catch(() => []);

  const labelMap = new Map<string, string>();
  for (const row of labelRows) {
    if (row.label?.id != null) {
      labelMap.set(String(row.label.id), String(row.label.name || ''));
    }
  }

  const campaignRows = await customer
    .query(`SELECT campaign.id, campaign.name, campaign.labels FROM campaign`)
    .catch((e: unknown) => {
      console.error(
        `[DuplicateReportingLabel] Google Ads query failed for ${customerId}:`,
        e instanceof Error ? e.message : String(e),
      );
      return [];
    });

  return campaignRows.map((row: any) => {
    const labelResources: string[] = Array.isArray(row.campaign?.labels)
      ? row.campaign.labels
      : [];

    const reportingLabels = labelResources
      .map((resource: string) => {
        const labelId = resource.split('/').pop() ?? '';
        return labelMap.get(labelId) ?? '';
      })
      .filter((name: string) => name.startsWith('reporting_'));

    return {
      campaignId: String(row.campaign?.id || ''),
      campaignName: String(row.campaign?.name || ''),
      labels: reportingLabels,
    };
  });
}
