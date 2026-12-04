// apps/server/src/modules/jobs/alerts/gmc-account-warning/services/gmc.ts
import type { MerchantApiAccountIssue } from '@argos/types';
import { getHomepage, listAccountIssues } from '../../../../../services/merchant-api';

type Severity = 'CRITICAL' | 'HIGH' | 'LOW';

export interface GmcAccountStatus {
  websiteClaimed: boolean;
  severity: Severity;
  highPriorityIssues: Array<{ title: string; detail: string; destination: string }>;
  lowPriorityIssues: Array<{ title: string; detail: string; destination: string }>;
}

// The v2.1 call asked for the Shopping and SurfacesAcrossGoogle destinations only.
// In v1 those are these reporting contexts; an issue that names none of them is
// out of scope, one that names no destination at all is account-wide and kept.
const DESTINATION_BY_CONTEXT: Record<string, string> = {
  SHOPPING_ADS: 'Shopping',
  LOCAL_INVENTORY_ADS: 'Shopping',
  FREE_LISTINGS: 'SurfacesAcrossGoogle',
  FREE_LOCAL_LISTINGS: 'SurfacesAcrossGoogle',
};

// Google has removed logo upload functionality from GMC. These issues are
// stale and no longer user-editable. v1 hyphenates the id v2.1 underscored.
const IGNORED_ISSUE_IDS = new Set(['merchant-image-rejected', 'merchant_image_rejected']);

function issueId(issue: MerchantApiAccountIssue): string {
  return issue.name.split('/').pop() ?? '';
}

function issueDestination(issue: MerchantApiAccountIssue): string | null {
  const contexts = (issue.impactedDestinations ?? []).map(d => d.reportingContext ?? '');
  if (contexts.length === 0) return 'Shopping';
  for (const context of contexts) {
    const destination = DESTINATION_BY_CONTEXT[context];
    if (destination) return destination;
  }
  return null;
}

class GmcService {
  async getAccountStatus(merchantId: string): Promise<GmcAccountStatus | null> {
    const [homepage, accountIssues] = await Promise.all([
      getHomepage(merchantId),
      listAccountIssues(merchantId),
    ]);

    const websiteClaimed: boolean = homepage?.claimed !== false;

    const filteredIssues = accountIssues
      .filter(issue => !IGNORED_ISSUE_IDS.has(issueId(issue)))
      .map(issue => ({ issue, destination: issueDestination(issue) }))
      .filter((entry): entry is { issue: MerchantApiAccountIssue; destination: string } => entry.destination !== null);

    if (websiteClaimed && filteredIssues.length === 0) {
      return null; // No issues
    }

    const highPriorityIssues = filteredIssues.filter(
      ({ issue }) => issue.severity === 'CRITICAL' || issue.severity === 'ERROR'
    );
    const lowPriorityIssues = filteredIssues.filter(
      ({ issue }) => issue.severity !== 'CRITICAL' && issue.severity !== 'ERROR'
    );

    const hasCritical =
      !websiteClaimed || highPriorityIssues.some(({ issue }) => issue.severity === 'CRITICAL');
    const hasError = highPriorityIssues.some(({ issue }) => issue.severity === 'ERROR');

    const severity: Severity = hasCritical ? 'CRITICAL' : hasError ? 'HIGH' : 'LOW';

    const toEntry = ({ issue, destination }: { issue: MerchantApiAccountIssue; destination: string }) => ({
      title: issue.title ?? 'Unknown issue',
      detail: issue.detail ?? '',
      destination,
    });

    return {
      websiteClaimed,
      severity,
      highPriorityIssues: highPriorityIssues.map(toEntry),
      lowPriorityIssues: lowPriorityIssues.map(toEntry),
    };
  }
}

export const gmcService = new GmcService();
