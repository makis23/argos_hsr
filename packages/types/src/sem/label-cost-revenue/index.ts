// packages/types/src/sem/label-cost-revenue/index.ts

/** 'ALL_ACTIVE': clients with status Active. 'ALL': every client. (One client is SEM Summary's job.) */
export type LabelCostRevenueClientScope = 'ALL_ACTIVE' | 'ALL';

export type LabelCostRevenuePlatform = 'google' | 'microsoft';

export interface LabelCostRevenueRequest {
  clientScope: LabelCostRevenueClientScope;
  /** 'YYYY-MM-DD', inclusive. */
  startDate: string;
  endDate: string;
}

/**
 * One client × website × ad account × reporting label; campaigns without a reporting_ label are
 * under 'Uncategorized'. An account is on one platform (`platform`, shown as Channel).
 */
export interface LabelCostRevenueRow {
  clientId: string;
  clientName: string;
  websiteId: string;
  websiteName: string;
  platform: LabelCostRevenuePlatform;
  accountId: string;
  /** The account's name in Google/Microsoft Ads; the account ID when the name couldn't be fetched. */
  accountName: string;
  label: string;
  cost: number;
  revenue: number;
  /** reporting_targets.target for this website and label (0.315 = 31.5%); null when none is set. */
  cosTarget: number | null;
}

/** One campaign without a reporting_ label; per account and website these add up to the Uncategorized row. */
export interface LabelCostRevenueUncategorizedCampaign {
  clientId: string;
  clientName: string;
  websiteId: string;
  websiteName: string;
  platform: LabelCostRevenuePlatform;
  accountId: string;
  accountName: string;
  campaignId: string;
  campaignName: string;
  cost: number;
  revenue: number;
}

/** A Google campaign with more than one reporting_ label: it is counted under each one. */
export interface LabelCostRevenueMultiLabelCampaign {
  clientName: string;
  campaignName: string;
  labels: string[];
}

export interface LabelCostRevenueResponse {
  rows: LabelCostRevenueRow[];
  uncategorizedCampaigns: LabelCostRevenueUncategorizedCampaign[];
  multiLabelCampaigns: LabelCostRevenueMultiLabelCampaign[];
  /** Clients whose Google Ads fetch failed; their rows are missing. */
  failedClients: string[];
}
