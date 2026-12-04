// apps/server/src/modules/checks/checks/gmc-product-disapprovals/services/slack-format.ts
//
// Builds the Slack message for an issue. Same layout as the legacy alert, but read from the
// issue's measures and payload so a message can be rebuilt (or previewed) at any time.

import type {
  CheckIssueForDelivery,
  CheckSlackMessage,
  GmcDisapprovalPayload,
  GmcDisapprovalSeverity,
  GmcDisapprovalTarget,
} from '@argos/types';

const SEVERITY_EMOJI: Record<GmcDisapprovalSeverity, string> = {
  CRITICAL: '🚨',
  HIGH: '⚠️',
  MEDIUM: '⚠️',
  LOW: 'ℹ️',
};

const MAX_COUNTRIES_SHOWN = 3;

const money = (amount: number) =>
  '$' + amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function actionCopy(severity: GmcDisapprovalSeverity, revenue: number | null): string {
  const atStake = revenue !== null && revenue > 0 ? `${money(revenue)} in revenue at stake — ` : '';
  switch (severity) {
    case 'CRITICAL':
      return atStake
        ? `> ${atStake}address the top disapproval issues immediately to restore Shopping coverage.`
        : '> Significant disapprovals detected — address the top issues immediately to restore Shopping coverage.';
    case 'HIGH':
      return atStake
        ? `> ${atStake}resolve the top disapproval issues to recover Shopping coverage.`
        : '> Elevated disapprovals detected — resolve the top issues to recover Shopping coverage.';
    case 'MEDIUM':
      return atStake
        ? `> ${atStake}review and fix the top disapproval issues to improve Shopping coverage.`
        : '> Review and fix the top disapproval issues to improve Shopping coverage.';
    default:
      return '> Review the flagged disapprovals in GMC Diagnostics and fix where possible.';
  }
}

export function formatDisapprovalMessage(
  issue: CheckIssueForDelivery,
  target: GmcDisapprovalTarget,
): CheckSlackMessage {
  const { finding } = issue;
  const evidence = finding.payload as GmcDisapprovalPayload;
  const severity = finding.severity.toUpperCase() as GmcDisapprovalSeverity;
  const totalDisapproved = finding.measures.disapproved_products ?? 0;
  const totalProducts = finding.measures.total_products ?? 0;
  const rate = finding.measures.disapproval_rate_pct ?? 0;
  const revenue = evidence.revenueFromAffectedProducts;

  const countries = [...(evidence.countries ?? [])].sort((a, b) => b.disapproved - a.disapproved);
  const shown = countries.slice(0, MAX_COUNTRIES_SHOWN);
  const rest = countries.slice(MAX_COUNTRIES_SHOWN);
  const restDisapproved = rest.reduce((sum, c) => sum + c.disapproved, 0);

  const breakdown = evidence.isMultiCountry
    ? [
        ...shown.map((c) => {
          const label = c.channel === 'local' ? `Local (${c.country})` : `Online (${c.country})`;
          return `*${label}:* ${c.disapproved.toLocaleString()} disapproved / ${c.total.toLocaleString()} total (${c.rate.toFixed(1)}%)`;
        }),
        rest.length > 0
          ? `_+ ${rest.length} more ${rest.length === 1 ? 'country' : 'countries'} with ${restDisapproved.toLocaleString()} disapproved products_`
          : '',
      ].filter(Boolean).join('\n')
    : `*Disapproved:* ${totalDisapproved.toLocaleString()} / ${totalProducts.toLocaleString()} (${rate.toFixed(1)}% of catalog)`;

  const revenueLine = revenue !== null
    ? `*Revenue from disapproved products (last 30 days):* ${money(revenue)}` +
      (evidence.elevatedByRevenue ? '\n⚠️ Severity elevated due to high revenue exposure' : '')
    : '';

  const issueLines = (evidence.topIssues ?? [])
    .map((i) => `- ${i.description} (${i.channel === 'local' ? `Local - ${i.country}` : i.country}) — ${i.numItems.toLocaleString()} products`)
    .join('\n');
  const overflow = evidence.remainingIssueCount > 0 ? `_+ ${evidence.remainingIssueCount} more — see GMC Diagnostics_` : '';

  const mrkdwn = [
    `${SEVERITY_EMOJI[severity] ?? '⚠️'} *GMC Product Disapprovals (Google Merchant Center) — ${target.clientName}*`,
    '',
    `*Website:* ${target.websiteName}`,
    `*Merchant ID:* ${target.merchantId}`,
    '',
    breakdown,
    '',
    ...(revenueLine ? [revenueLine, ''] : []),
    ...(evidence.hasHighPriorityCode
      ? ['⚠️ High-priority policy violation detected — resolve immediately to prevent account-level warnings', '']
      : []),
    '*Top Issues:*',
    issueLines,
    ...(overflow ? [overflow] : []),
    '',
    actionCopy(severity, revenue),
  ].join('\n');

  return {
    text: `GMC Product Disapprovals — ${target.clientName} (${target.merchantId}): ${totalDisapproved} disapproved (${rate.toFixed(1)}%)`,
    mrkdwn,
  };
}
