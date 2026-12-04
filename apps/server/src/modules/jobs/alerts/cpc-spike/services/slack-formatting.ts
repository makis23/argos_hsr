// apps/server/src/modules/jobs/alerts/cpc-spike/services/slack-formatting.ts
import { CpcSpikeIssue } from './detection';

function issueEmoji(issue: CpcSpikeIssue): string {
  if (issue.severity === 'critical' || issue.severity === 'elevated') return '🔴';
  return '🟡';
}

function issueAction(issue: CpcSpikeIssue): string {
  // Suggested max CPC: baseline + 5% buffer (gives algorithm slight room above historical norm)
  const suggestedMaxCpc = issue.cpcBaseline > 0
    ? `$${(issue.cpcBaseline * 1.05).toFixed(2)}`
    : null;
  const bidReductionPct = issue.cpcBaseline > 0 && issue.cpcCurrent > issue.cpcBaseline
    ? Math.round((1 - issue.cpcBaseline / issue.cpcCurrent) * 100)
    : null;
  const bidNote = suggestedMaxCpc && bidReductionPct !== null
    ? ` Set max CPC to ~${suggestedMaxCpc} (reduce by ~${bidReductionPct}% from current $${issue.cpcCurrent.toFixed(2)}).`
    : '';

  // Recovering trend: CPC already coming down — hold before cutting further
  const trendNote = issue.cpcTrend === 'recovering'
    ? ' CPC is already recovering — hold before reducing bids further.'
    : '';

  // Extreme overspend: COS is so far above target that bid adjustments are meaningless.
  // The COS alert already handles this with "pause immediately" guidance.
  if ((issue.cosRatio ?? 0) > 10) {
    return `COS is critically over target (${issue.cosRatio?.toFixed(1)}x) — follow COS alert guidance to pause or restructure this campaign. CPC spike may be a symptom of structural issues (product feed, tracking, or conversion rate collapse).${bidNote}`;
  }

  if (issue.isDemandGenCampaign) {
    const urgencyNote = issue.consecutiveDaysElevated >= 5
      ? ` Elevated for ${issue.consecutiveDaysElevated}d — review audience targeting and creative fatigue.`
      : '';
    return `This is a Demand Gen (awareness) campaign — direct-response bid cuts don't apply. Review impression share and CPM trends instead of CPC.${urgencyNote} Investigate: (1) audience overlap changes, (2) creative rotation, (3) whether a new creative test inflated CPCs.`;
  }

  if (issue.isBrandCampaign) {
    const cosWithinTarget = issue.recentCos === null || issue.targetCos === null || issue.recentCos <= issue.targetCos;
    if (cosWithinTarget) {
      // Long-running brand spike: escalate to negative keyword review
      const urgencyNote = issue.consecutiveDaysElevated >= 5
        ? ` Elevated for ${issue.consecutiveDaysElevated}d — escalate to negative keyword review if query expansion is confirmed.`
        : '';
      return `Check phrase match expansion on brand terms — long-tail queries may be inflating CPC without impacting efficiency. COS is within target — do not reduce bids without confirming query expansion first.${urgencyNote} Review search terms report.`;
    }
    // Brand spike AND COS above target — more urgency
    return `COS is above target despite brand traffic — check phrase match expansion and review search terms report.${bidNote}${trendNote}`;
  }

  // Compute specific tROAS recommendation from target COS + cosRatio (same logic as PMax).
  // Skip when cosRatio > 10x — campaign is so far off that pausing is the right call,
  // not a tROAS adjustment; the action text already handles this case.
  const troasNote = (() => {
    if (!issue.targetCos || issue.targetCos <= 0) return '';
    if ((issue.cosRatio ?? 0) > 10) return '';
    const targetTroas = 1 / issue.targetCos;
    const multiplier = Math.max(issue.severity === 'critical' ? 1.5 : 1.25, issue.cosRatio ?? 1.25);
    const recommendedTroasPct = Math.round(targetTroas * multiplier * 100);
    const currentTargetTroasPct = Math.round(targetTroas * 100);
    return ` Set tROAS to **${recommendedTroasPct}%** (target implies ${currentTargetTroasPct}% — scaled ${multiplier.toFixed(1)}x for current overspend).`;
  })();

  if (issue.severity === 'critical') {
    const ratioNote = issue.cosRatio !== null ? ` COS is ${issue.cosRatio.toFixed(1)}x target.` : '';
    return `Urgent —${ratioNote}${troasNote || ` Raise tROAS 35-50% immediately.`}${bidNote}${trendNote} Investigate: (1) recent tROAS/bid setting changes, (2) VPC drop (landing page issue, pricing change, or tracking break). If promotion recently ended, apply negative seasonality adjustment (−30 to −50%) for 2-3 days.`;
  }

  if (issue.severity === 'elevated') {
    return `${troasNote || ` Raise tROAS 25-35%.`}${bidNote}${trendNote} Check: (1) recent bid setting changes, (2) VPC trends. If promotion recently ended, apply negative seasonality adjustment (−30 to −50%) for 2-3 days.`;
  }

  // Monitor: CPC spike but COS still within target — no intervention yet
  return `COS is within target — no intervention needed yet.${trendNote} Monitor day-level CPC trend. Intervene if COS deteriorates or spike persists beyond 3 consecutive days.`;
}

function buildCpcSpikeMessage(issue: CpcSpikeIssue): string {
  const emoji = issueEmoji(issue);
  const severityLabel = issue.severity === 'critical' ? ' *(Critical)*' : '';
  const brandLabel = issue.isBrandCampaign ? ' *(Brand)*' : '';
  const demandGenLabel = issue.isDemandGenCampaign ? ' *(Demand Gen)*' : '';
  const lines: string[] = [];

  lines.push(`${emoji} *${issue.campaignName}* — CPC Spike${severityLabel}${brandLabel}${demandGenLabel}`);

  const trendStr = issue.cpcTrend === 'rising'
    ? ' ↑ rising'
    : issue.cpcTrend === 'recovering'
    ? ' ↓ recovering'
    : '';

  const cpcStr = `CPC: *$${issue.cpcCurrent.toFixed(2)}* → Baseline: *$${issue.cpcBaseline.toFixed(2)}* *(+${issue.cpcChangePct.toFixed(0)}%)*${trendStr}`;

  const cosStr = issue.recentCos !== null
    ? ` | COS: *${(issue.recentCos * 100).toFixed(1)}%*${issue.targetCos ? ` → Target: *${(issue.targetCos * 100).toFixed(1)}%*` : ''}`
    : '';

  const ratioStr = issue.cosRatio !== null && issue.cosRatio >= 1.5
    ? ` *(${issue.cosRatio.toFixed(1)}x target)*`
    : '';

  const vpcStr = (() => {
    if (issue.vpcRecent === null || issue.vpcBaseline === null) return '';
    const dir = issue.vpcChangePct !== null
      ? ` *(${issue.vpcChangePct >= 0 ? '+' : ''}${issue.vpcChangePct.toFixed(0)}%)*`
      : '';
    return ` | VPC: *$${issue.vpcRecent.toFixed(2)}* → Baseline: *$${issue.vpcBaseline.toFixed(2)}*${dir}`;
  })();

  const spendStr = ` | Spend (7d): *$${Math.round(issue.totalSpend7d)}*`;

  const daysStr = issue.consecutiveDaysElevated > 1
    ? ` | *${issue.consecutiveDaysElevated}d* consecutive`
    : '';

  lines.push(`${cpcStr}${cosStr}${ratioStr}${vpcStr}${spendStr}${daysStr}`);
  lines.push(`_Action: ${issueAction(issue)}_`);

  return lines.join('\n');
}

/**
 * Builds Slack Block Kit blocks for a single CPC spike issue alert.
 */
export function buildCpcSpikeBlocks(
  accountName: string,
  issue: CpcSpikeIssue,
  slackTag: string,
): any[] {
  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `CPC Spike Alert — ${accountName}`, emoji: false },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Review Recommended | Daily monitoring | Google Ads` }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: buildCpcSpikeMessage(issue) },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}

