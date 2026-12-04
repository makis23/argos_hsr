// apps/server/src/modules/checks/checks/duplicate-reporting-label/services/google-ads.ts
//
// The three Google Ads reads this check needs. Label and campaign reads throw on failure: an
// empty label map would resolve every campaign to no labels and look exactly like a clean
// account (the legacy alert's `.catch(() => [])`). The caller decides what a cost failure means.

import type { GoogleCampaignReportingLabels } from '@argos/types';
import { googleAdsCustomer } from '../../../services/google-ads';

const REPORTING_PREFIX = 'reporting_';

/** Every campaign in the account, any status, with its `reporting_` label names resolved. */
export async function readCampaignReportingLabels(customerId: string): Promise<GoogleCampaignReportingLabels[]> {
  const customer = googleAdsCustomer(customerId);
  const labelRows = await customer.query(`SELECT label.resource_name, label.name FROM label`);
  const labelNames = new Map<string, string>();
  for (const row of labelRows) {
    if (row.label?.resource_name) labelNames.set(row.label.resource_name, String(row.label.name ?? ''));
  }

  // No status filter: paused and removed duplicates are listed in the payload (spec, Issue contents).
  const campaignRows = await customer.query(
    `SELECT campaign.id, campaign.name, campaign.status, campaign.labels FROM campaign`,
  );
  return campaignRows.map((row) => ({
    campaignId: String(row.campaign?.id ?? ''),
    campaignName: String(row.campaign?.name ?? ''),
    status: Number(row.campaign?.status ?? 0),
    reportingLabels: (row.campaign?.labels ?? [])
      .map((resource) => labelNames.get(resource) ?? '')
      .filter((name) => name.startsWith(REPORTING_PREFIX)),
  }));
}

/** 30-day cost per campaign id, in account currency units. Campaigns with no spend are absent. */
export async function readCost30d(customerId: string, campaignIds: string[]): Promise<Map<string, number>> {
  const ids = campaignIds.filter((id) => /^\d+$/.test(id));
  const cost = new Map<string, number>();
  if (ids.length === 0) return cost;
  const rows = await googleAdsCustomer(customerId).query(`
    SELECT campaign.id, metrics.cost_micros
      FROM campaign
     WHERE segments.date DURING LAST_30_DAYS
       AND campaign.id IN (${ids.join(', ')})
  `);
  for (const row of rows) {
    const id = String(row.campaign?.id ?? '');
    cost.set(id, (cost.get(id) ?? 0) + Number(row.metrics?.cost_micros ?? 0) / 1_000_000);
  }
  return cost;
}
