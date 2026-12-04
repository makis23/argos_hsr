// apps/server/src/modules/checks/checks/campaign-without-negative-list/services/google-ads.ts
//
// The four GAQL reads this check makes per account. Every failure throws (a failed run);
// NO_DATA_TO_DISPLAY reads as empty, as in the legacy alert.

import type { services } from 'google-ads-api';
import type { NegativeListCampaign } from '@argos/types';
import { asError, describeGoogleAdsError, googleAdsCustomer } from '../../../services/google-ads';

type Row = services.IGoogleAdsRow;

async function query(customerId: string, gaql: string, what: string): Promise<Row[]> {
  try {
    return await googleAdsCustomer(customerId).query(gaql);
  } catch (error) {
    if (describeGoogleAdsError(error).includes('NO_DATA_TO_DISPLAY')) return [];
    throw asError(error, `${what} query failed for ${customerId}`);
  }
}

export async function enabledCampaigns(customerId: string): Promise<NegativeListCampaign[]> {
  const rows = await query(
    customerId,
    `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type
       FROM campaign
      WHERE campaign.status = 'ENABLED'`,
    'Campaign',
  );
  return rows
    .filter((row) => row.campaign?.id != null)
    .map((row) => ({
      campaignId: String(row.campaign!.id),
      name: String(row.campaign!.name ?? ''),
      channelType: Number(row.campaign!.advertising_channel_type),
    }));
}

/** Ids of campaigns with at least one enabled NEGATIVE_KEYWORDS shared set attached. */
export async function campaignsWithNegativeList(customerId: string): Promise<Set<string>> {
  const rows = await query(
    customerId,
    `SELECT campaign.id, shared_set.id
       FROM campaign_shared_set
      WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
        AND shared_set.status = 'ENABLED'`,
    'Campaign shared set',
  );
  return new Set(rows.filter((row) => row.campaign?.id != null).map((row) => String(row.campaign!.id)));
}

/** Names of the enabled negative keyword lists the account owns. */
export async function negativeListNames(customerId: string): Promise<string[]> {
  const rows = await query(
    customerId,
    `SELECT shared_set.id, shared_set.name
       FROM shared_set
      WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
        AND shared_set.status = 'ENABLED'`,
    'Shared set',
  );
  return rows.map((row) => String(row.shared_set?.name ?? '')).sort((a, b) => a.localeCompare(b));
}

/** Cost over the last 30 days per campaign id, in the account currency. Missing ids spent nothing. */
export async function cost30d(customerId: string, campaignIds: string[]): Promise<Map<string, number>> {
  const ids = campaignIds.filter((id) => /^\d+$/.test(id));
  const costs = new Map<string, number>();
  if (ids.length === 0) return costs;
  const rows = await query(
    customerId,
    `SELECT campaign.id, metrics.cost_micros
       FROM campaign
      WHERE campaign.id IN (${ids.join(', ')})
        AND segments.date DURING LAST_30_DAYS`,
    'Campaign cost',
  );
  for (const row of rows) {
    const id = String(row.campaign?.id);
    costs.set(id, (costs.get(id) ?? 0) + Number(row.metrics?.cost_micros ?? 0) / 1_000_000);
  }
  return costs;
}
