// apps/server/src/modules/sem/label-cost-revenue/sumByLabel.ts
import type { LabelCostRevenuePlatform, LabelCostRevenueRow, LabelCostRevenueUncategorizedCampaign } from '@argos/types';

/** A campaign row from the shared fetch*DataWithLabels services (only the fields read here). */
interface LabeledRow {
  processedLabel?: string;
  accountId?: string | number;
  websiteId?: string | number;
  websiteName?: string;
  campaignId?: string | number;
  campaignName?: string;
  cost?: number;
  conversionValue?: number;
  conversion_value?: number;
}

/** A label row before the account name and COS target are looked up. */
type SummedLabelRow = Omit<LabelCostRevenueRow, 'accountName' | 'cosTarget'>;
type SummedCampaign = Omit<LabelCostRevenueUncategorizedCampaign, 'accountName'>;

const revenueOf = (item: LabeledRow) => item.conversionValue || item.conversion_value || 0;
const labelOf = (item: LabeledRow) => item.processedLabel || 'Uncategorized';
const hasMoney = (cost: number, revenue: number) => cost > 0 || revenue > 0;

/** The client, website and account a campaign row belongs to. */
const ownerOf = (client: { id: string; name: string }, platform: LabelCostRevenuePlatform, item: LabeledRow) => ({
  clientId: client.id,
  clientName: client.name,
  websiteId: String(item.websiteId ?? ''),
  websiteName: item.websiteName ?? '',
  platform,
  accountId: String(item.accountId ?? ''),
});

/**
 * One client's Google and Microsoft campaign rows summed into one row per website, account and
 * reporting label, the same way SEM Summary sums them. Rows with no cost and no revenue are dropped.
 */
export function sumByLabel(
  client: { id: string; name: string },
  googleRows: LabeledRow[],
  microsoftRows: LabeledRow[]
): SummedLabelRow[] {
  const byKey = new Map<string, SummedLabelRow>();
  const add = (platform: LabelCostRevenuePlatform, rows: LabeledRow[]) => {
    for (const item of rows) {
      const owner = ownerOf(client, platform, item);
      const label = labelOf(item);
      const key = `${platform}:${owner.accountId}:${owner.websiteId}:${label}`;
      let row = byKey.get(key);
      if (!row) {
        row = { ...owner, label, cost: 0, revenue: 0 };
        byKey.set(key, row);
      }
      row.cost += item.cost || 0;
      row.revenue += revenueOf(item);
    }
  };
  add('google', googleRows);
  add('microsoft', microsoftRows);

  return Array.from(byKey.values())
    .filter((row) => hasMoney(row.cost, row.revenue))
    .sort(
      (a, b) =>
        a.websiteName.localeCompare(b.websiteName) ||
        a.label.localeCompare(b.label) ||
        a.platform.localeCompare(b.platform) ||
        a.accountId.localeCompare(b.accountId)
    );
}

/**
 * The campaigns behind one client's Uncategorized rows, each summed across its daily rows.
 * Campaigns with no cost and no revenue are dropped, as in sumByLabel.
 */
export function sumUncategorizedByCampaign(
  client: { id: string; name: string },
  googleRows: LabeledRow[],
  microsoftRows: LabeledRow[]
): SummedCampaign[] {
  const byCampaign = new Map<string, SummedCampaign>();
  const add = (platform: LabelCostRevenuePlatform, rows: LabeledRow[]) => {
    for (const item of rows) {
      if (labelOf(item) !== 'Uncategorized') continue;
      const owner = ownerOf(client, platform, item);
      const key = `${platform}:${owner.accountId}:${owner.websiteId}:${item.campaignId}`;
      let campaign = byCampaign.get(key);
      if (!campaign) {
        campaign = { ...owner, campaignId: String(item.campaignId ?? ''), campaignName: item.campaignName ?? '', cost: 0, revenue: 0 };
        byCampaign.set(key, campaign);
      }
      campaign.cost += item.cost || 0;
      campaign.revenue += revenueOf(item);
    }
  };
  add('google', googleRows);
  add('microsoft', microsoftRows);

  return Array.from(byCampaign.values()).filter((campaign) => hasMoney(campaign.cost, campaign.revenue));
}
