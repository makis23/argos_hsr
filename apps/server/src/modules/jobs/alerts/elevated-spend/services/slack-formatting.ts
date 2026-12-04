// apps/server/src/modules/jobs/alerts/elevated-spend/services/slack-formatting.ts
import { ElevatedSpendIssue } from './detection';

function issueEmoji(issue: ElevatedSpendIssue): string {
  if (issue.severity === 'critical' || issue.severity === 'elevated') return '🔴';
  return '🟡';
}

function issueAction(issue: ElevatedSpendIssue): string {
  const cosAbove = issue.cosRatio !== null ? `${issue.cosRatio.toFixed(1)}x target` : 'above target';

  if (issue.severity === 'critical') {
    return `COS is ${cosAbove}. Raise tROAS 35-50% immediately. If promotion recently ended, apply negative seasonality adjustment (−30 to −50%) for 2-3 days. Investigate: (1) recent tROAS/bid changes, (2) VPC drop (landing page, pricing change, or tracking break).`;
  }

  if (issue.severity === 'elevated') {
    return `COS is ${cosAbove}. Raise tROAS 25-35%. Check: (1) recent bid setting changes, (2) VPC trends. If promotion recently ended, apply negative seasonality adjustment (−30 to −50%) for 2-3 days.`;
  }

  return `COS is ${cosAbove}. Monitor closely — no immediate intervention required but trajectory is unfavourable. Intervene if COS ratio exceeds 1.5x or at-risk amount continues to grow.`;
}

function buildElevatedSpendMessage(issue: ElevatedSpendIssue): string {
  const severityLabel = issue.severity === 'critical' ? ' *(Critical)*' : '';
  const cosStr = issue.currentCos !== null
    ? `*${(issue.currentCos * 100).toFixed(1)}%*`
    : 'N/A';
  const targetStr = `*${(issue.targetCos * 100).toFixed(1)}%*`;
  const ratioStr = issue.cosRatio !== null ? ` *(${issue.cosRatio.toFixed(1)}x target)*` : '';

  const lines: string[] = [];
  lines.push(`${issueEmoji(issue)} *${issue.labelName}* — Elevated Spend${severityLabel}`);
  lines.push(
    `COS: ${cosStr} → Target: ${targetStr}${ratioStr} | MTD Spend: *$${Math.round(issue.mtdSpend).toLocaleString('en-US')}* | MTD Revenue: *$${Math.round(issue.mtdRevenue).toLocaleString('en-US')}*`,
  );
  lines.push(
    `Projected Month-End Spend: *$${Math.round(issue.projectedSpend).toLocaleString('en-US')}* | At-Risk: *$${Math.round(issue.atRiskAmount).toLocaleString('en-US')}*`,
  );
  lines.push(`_${issue.daysElapsed} of ${issue.daysInMonth} days elapsed_`);
  lines.push(`_Action: ${issueAction(issue)}_`);

  return lines.join('\n');
}

/**
 * Builds Slack Block Kit blocks for a single Elevated Spend label alert.
 */
export function buildElevatedSpendBlocks(
  siteName: string,
  issue: ElevatedSpendIssue,
  slackTag: string,
): any[] {
  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `Elevated Spend Alert — ${siteName}`, emoji: false },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Action Required | Daily monitoring | Google Ads & Bing Ads` }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: buildElevatedSpendMessage(issue) },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}
