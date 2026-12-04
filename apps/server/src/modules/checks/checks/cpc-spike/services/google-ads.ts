// apps/server/src/modules/checks/checks/cpc-spike/services/google-ads.ts
//
// The two GAQL reads this check makes per account: the account's labels, and daily rows for
// enabled non-Performance Max campaigns with spend. Every failure throws (a failed run; the spec's
// success needs both reads); NO_DATA_TO_DISPLAY reads as empty.

import type { CpcSpikeCampaign } from '@argos/types';
import { asError, describeGoogleAdsError, googleAdsCustomer } from '../../../services/google-ads';

/** The GAQL fields this file reads (numbers may arrive as strings or Long-like values). */
interface Row {
  label?: { id?: unknown; name?: string | null };
  campaign?: { id?: unknown; name?: string | null; advertising_channel_type?: unknown; labels?: string[] | null };
  segments?: { date?: string | null };
  metrics?: { cost_micros?: unknown; clicks?: unknown; conversions_value?: unknown };
}

const REPORTING_PREFIX = 'reporting_';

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
  for (const row of rows) if (row.label?.id != null) labels.set(String(row.label.id), String(row.label.name ?? ''));
  return labels;
}

/**
 * Daily rows from `from` to `to` ('YYYY-MM-DD', inclusive) for ENABLED, non-Performance Max
 * campaigns, cost > 0 only, grouped per campaign with days oldest first. Revenue is unadjusted.
 */
export async function campaignDays(
  customerId: string,
  from: string,
  to: string,
  labels: Map<string, string>,
): Promise<CpcSpikeCampaign[]> {
  const rows = await query(
    customerId,
    `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.labels,
            segments.date, metrics.cost_micros, metrics.clicks, metrics.conversions_value
       FROM campaign
      WHERE campaign.advertising_channel_type != 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
        AND segments.date BETWEEN '${from}' AND '${to}'
        AND metrics.cost_micros > 0`,
    'Campaign daily',
  );

  const campaigns = new Map<string, CpcSpikeCampaign>();
  for (const row of rows) {
    const campaignId = row.campaign?.id != null ? String(row.campaign.id) : '';
    const date = String(row.segments?.date ?? '');
    if (!campaignId || !date) continue;
    let campaign = campaigns.get(campaignId);
    if (!campaign) {
      const resources = row.campaign?.labels ?? [];
      campaign = {
        campaignId,
        name: String(row.campaign?.name ?? ''),
        channelType: Number(row.campaign?.advertising_channel_type),
        tiers: resources
          .map((resource) => labels.get(resource.split('/').pop() ?? '') ?? '')
          .filter((name) => name.startsWith(REPORTING_PREFIX))
          .map((name) => name.slice(REPORTING_PREFIX.length)),
        days: [],
      };
      campaigns.set(campaignId, campaign);
    }
    campaign.days.push({
      date,
      cost: Number(row.metrics?.cost_micros ?? 0) / 1_000_000,
      clicks: Number(row.metrics?.clicks ?? 0),
      revenue: Number(row.metrics?.conversions_value ?? 0),
    });
  }
  for (const campaign of campaigns.values()) campaign.days.sort((a, b) => a.date.localeCompare(b.date));
  return [...campaigns.values()];
}
