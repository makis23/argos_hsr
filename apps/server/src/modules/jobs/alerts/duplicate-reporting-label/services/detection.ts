// apps/server/src/modules/jobs/alerts/duplicate-reporting-label/services/detection.ts
import type { CampaignLabelInfo } from '@argos/types';

export function detectDuplicateReportingLabels(
  campaigns: CampaignLabelInfo[],
): CampaignLabelInfo[] {
  return campaigns.filter(c => c.labels.length > 1);
}
