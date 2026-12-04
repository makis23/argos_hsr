// apps/server/src/modules/checks/core/registry.ts
//
// The checks this server can run. To add a check: copy checks/template/, then add it to the
// list below. Its check_definitions row is created automatically on the next dispatch (or
// when the Alerts Manager loads), enabled with Slack delivery off.

import type { CheckModule, CheckTarget } from '@argos/types';
import { gmcProductDisapprovalsCheck } from '../checks/gmc-product-disapprovals/check';
import { feedProductTypeDelimitersCheck } from '../checks/feed-quality/product-type-delimiters/check';
import { accountNotEnabledCheck } from '../checks/account-health/account-not-enabled/check';
import { advertiserVerificationIncompleteCheck } from '../checks/account-health/advertiser-verification-incomplete/check';
import { emptyProductGroupingCheck } from '../checks/empty-product-grouping/check';
import { highSpendRiskNonbrandCheck } from '../checks/high-spend-risk-nonbrand/check';
import { cpcSpikeCheck } from '../checks/cpc-spike/check';
import { duplicateReportingLabelCheck } from '../checks/duplicate-reporting-label/check';
import { duplicateReportingLabelMicrosoftCheck } from '../checks/duplicate-reporting-label-microsoft/check';
import { conflictingNegativeKeywordsCheck } from '../checks/conflicting-negative-keywords/check';
import { campaignWithoutNegativeListGoogleCheck } from '../checks/campaign-without-negative-list/check';
import { campaignWithoutNegativeListMicrosoftCheck } from '../checks/campaign-without-negative-list-microsoft/check';
import { suspensionRiskViolationCheck } from '../checks/account-health/suspension-risk-violation/check';
import { adDisapprovedCheck } from '../checks/ad-disapproved/check';
import { accountNotEnabledMicrosoftCheck } from '../checks/account-health/account-not-enabled-microsoft/check';
import { paymentProblemMicrosoftCheck } from '../checks/account-health/payment-problem-microsoft/check';
import { semrushSiteAuditCheck } from '../checks/semrush-site-audit/check';

const CHECKS: CheckModule<any>[] = [
  gmcProductDisapprovalsCheck,
  feedProductTypeDelimitersCheck,
  accountNotEnabledCheck,
  advertiserVerificationIncompleteCheck,
  emptyProductGroupingCheck,
  highSpendRiskNonbrandCheck,
  cpcSpikeCheck,
  duplicateReportingLabelCheck,
  duplicateReportingLabelMicrosoftCheck,
  conflictingNegativeKeywordsCheck,
  campaignWithoutNegativeListGoogleCheck,
  campaignWithoutNegativeListMicrosoftCheck,
  suspensionRiskViolationCheck,
  adDisapprovedCheck,
  accountNotEnabledMicrosoftCheck,
  paymentProblemMicrosoftCheck,
  semrushSiteAuditCheck,
];

const byId = new Map<string, CheckModule<any>>(CHECKS.map((check) => [check.meta.id, check]));

export function getCheck<T extends CheckTarget = CheckTarget>(
  id: string,
): CheckModule<T> | undefined {
  return byId.get(id) as CheckModule<T> | undefined;
}

export function listChecks(): CheckModule<any>[] {
  return CHECKS;
}
