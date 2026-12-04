// packages/types/src/alerts/duplicate-reporting-label/index.ts
export interface CampaignLabelInfo {
  campaignId: string;
  campaignName: string;
  labels: string[]; // full reporting_xxx names, prefix kept for display
}
