// apps/server/src/modules/checks/checks/high-spend-risk-nonbrand/services/google-ads.ts
//
// The two GAQL reads per account: the account's labels, and 28 days of daily rows for enabled,
// non-Performance Max campaigns with spend.
//
// Brand campaigns are NOT excluded in the query. They are dropped in detect(), after the account
// average is taken over the non-brand set — see the note there. Filtering them out here would be
// equivalent, but keeping the whole set makes the denominator explicit rather than implied by
// what the query happened to return.
//
// Every failure throws, so the run is failed and closes nothing. NO_DATA_TO_DISPLAY reads as
// empty, which is a real answer.

import type { HighSpendRiskCampaign } from '@argos/types';
import { asError, describeGoogleAdsError, googleAdsCustomer } from '../../../services/google-ads';

interface Row {
  label?: { id?: unknown; name?: string | null };
  campaign?: {
    id?: unknown;
    name?: string | null;
    resource_name?: string | null;
    advertising_channel_type?: unknown;
    labels?: string[] | null;
  };
  campaign_budget?: { amount_micros?: unknown };
  segments?: { date?: string | null };
  metrics?: { cost_micros?: unknown; conversions_value?: unknown };
}

const REPORTING_PREFIX = 'reporting_';

/** google-ads-api 24.1.0 returns enums as numbers. */
const CHANNEL_TYPE: Record<number, string> = {
  2: 'SEARCH',
  3: 'DISPLAY',
  4: 'SHOPPING',
  6: 'VIDEO',
  8: 'LOCAL',
  9: 'SMART',
  11: 'LOCAL_SERVICES',
  13: 'TRAVEL',
  14: 'DEMAND_GEN',
};

async function query(customerId: string, gaql: string, what: string): Promise<Row[]> {
  try {
    return (await googleAdsCustomer(customerId).query(gaql)) as unknown as Row[];
  } catch (error) {
    if (describeGoogleAdsError(error).includes('NO_DATA_TO_DISPLAY')) return [];
    throw asError(error, `${what} query failed for ${customerId}`);
  }
}

/** label id → name. */
export async function accountLabels(customerId: string): Promise<Map<string, string>> {
  const rows = await query(customerId, 'SELECT label.id, label.name FROM label', 'Label');
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (row.label?.id != null) labels.set(String(row.label.id), String(row.label.name ?? ''));
  }
  return labels;
}

/** Daily rows from `from` to `to` ('YYYY-MM-DD', inclusive), grouped per campaign, oldest first. */
export async function campaignDays(
  customerId: string,
  from: string,
  to: string,
  labels: ReadonlyMap<string, string>,
): Promise<HighSpendRiskCampaign[]> {
  const rows = await query(
    customerId,
    `SELECT campaign.id, campaign.name, campaign.resource_name,
            campaign.advertising_channel_type, campaign.labels,
            campaign_budget.amount_micros, segments.date,
            metrics.cost_micros, metrics.conversions_value
       FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${from}' AND '${to}'
        AND metrics.cost_micros > 0
      ORDER BY campaign.id, segments.date`,
    'Campaign',
  );

  const campaigns = new Map<string, HighSpendRiskCampaign>();
  for (const row of rows) {
    const campaignId = row.campaign?.id == null ? '' : String(row.campaign.id);
    const date = String(row.segments?.date ?? '');
    if (campaignId === '' || date === '') continue;

    if (!campaigns.has(campaignId)) {
      const channel = Number(row.campaign?.advertising_channel_type);
      campaigns.set(campaignId, {
        campaignId,
        resourceName:
          row.campaign?.resource_name ?? `customers/${customerId}/campaigns/${campaignId}`,
        name: String(row.campaign?.name ?? ''),
        channelType: CHANNEL_TYPE[channel] ?? String(row.campaign?.advertising_channel_type ?? ''),
        dailyBudget: Number(row.campaign_budget?.amount_micros ?? 0) / 1e6,
        tierLabels: (row.campaign?.labels ?? [])
          .map((resource) => labels.get(String(resource).split('/').pop() ?? '') ?? '')
          .filter((name) => name.startsWith(REPORTING_PREFIX))
          .map((name) => name.slice(REPORTING_PREFIX.length)),
        days: [],
      });
    }

    campaigns.get(campaignId)!.days.push({
      date,
      cost: Number(row.metrics?.cost_micros ?? 0) / 1e6,
      conversionValue: Number(row.metrics?.conversions_value ?? 0),
    });
  }

  for (const campaign of campaigns.values())
    campaign.days.sort((a, b) => a.date.localeCompare(b.date));
  return [...campaigns.values()];
}
