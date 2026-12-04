// apps/server/src/modules/jobs/alerts/inefficient-pmax-spend/services/slack-formatting.ts
import { PmaxIssue, PmaxIssueType } from './detection';

const ISSUE_LABEL: Record<PmaxIssueType, string> = {
  active_hangover: '🔴 Active Hangover',
  stop_loss: '🔴 Stop Loss Trigger',
  reach_expansion: '🔴 Reach Expansion',
};

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function pp(value: number): string {
  return `${(value * 100).toFixed(1)}pp`;
}

function dollars(value: number): string {
  return `$${value.toFixed(2)}`;
}

const DISCLAIMER = `This is automated advice based on StatBid guidelines — the campaign may need different changes.`;

function buildActionText(issue: PmaxIssue): string {
  if (issue.issueType === 'active_hangover') {
    const cosRatio = issue.cosRatio ?? 0;

    if (cosRatio > 10) {
      return `COS is critically over target (*${cosRatio.toFixed(1)}x*) — consider cutting budget by 50% and raising tROAS to 3× the target value to help control spend. Algorithm recovery may be slow at this level of overspend; worth revisiting after 48 hours. ${DISCLAIMER}`;
    }

    const troasNote = issue.targetCos && issue.targetCos > 0
      ? (() => {
          const targetTroas = 1 / issue.targetCos;
          const multiplier = Math.max(1.35, cosRatio);
          const recommended = Math.round(targetTroas * multiplier * 100);
          return ` Consider raising tROAS to *${recommended}%* (target implies ${Math.round(targetTroas * 100)}% — scaled ${multiplier.toFixed(1)}x).`;
        })()
      : ' Consider raising tROAS 25–50%.';
    return `CPC is flat/rising and COS is ${cosRatio > 0 ? `${cosRatio.toFixed(1)}x target` : 'above target'} — the algorithm may be chasing inflated signals.${troasNote} If a promotion recently ended, a negative seasonality adjustment (−30 to −50%) for 2–3 days may help. ${DISCLAIMER}`;
  }

  if (issue.issueType === 'stop_loss') {
    const cpcStr = issue.cpcRecent > 0 ? ` at ~${dollars(issue.cpcRecent)} CPC` : '';
    return `Consider a significant budget cut — ${issue.consecutiveDaysNoConversion} consecutive days with zero conversions${cpcStr}. Maintaining a floor that allows 10–15 clicks/day may help preserve data. Probably no need to raise tROAS; this is risk mitigation only. ${DISCLAIMER}`;
  }

  if (issue.issueType === 'reach_expansion') {
    const shareDelta = ((issue.reachShareRecent ?? 0) - (issue.reachShareBaseline ?? 0));
    const troasNote = issue.targetCos && issue.targetCos > 0
      ? ` Consider raising tROAS to at least *${Math.round((1 / issue.targetCos) * 1.5 * 100)}%* to push the algorithm back toward search.`
      : ' Consider raising tROAS to redirect the algorithm back toward search.';
    return `CPC is dropping but Display/YouTube/Discover share increased *${pp(shareDelta)}* — the algorithm may be shifting budget to reach channels while COS is above target.${troasNote} Reviewing asset group performance and considering pausing low-quality audiences could help. ${DISCLAIMER}`;
  }

  return '';
}

function buildCampaignRow(issue: PmaxIssue): string {
  const label = ISSUE_LABEL[issue.issueType];
  const lines: string[] = [];

  lines.push(`• *${issue.campaignName}* — ${label}`);

  if (issue.issueType === 'reach_expansion') {
    const cosStr = issue.cosRecent !== null
      ? `COS: *${pct(issue.cosRecent)}*${issue.targetCos ? ` → Target: *${pct(issue.targetCos)}*` : ''}`
      : 'COS: —';
    const cosRatioStr = issue.cosRatio !== null ? ` *(${issue.cosRatio.toFixed(1)}x)*` : '';
    const reachStr = `Reach share: *${pct(issue.reachShareRecent ?? 0)}* (baseline: ${pct(issue.reachShareBaseline ?? 0)})`;
    const cpcStr = `CPC: *${dollars(issue.cpcRecent)}* vs Baseline: *${dollars(issue.cpcBaseline)}*`;
    lines.push(`  ${cpcStr} | ${cosStr}${cosRatioStr} | Spend (3d): *$${Math.round(issue.totalSpend3d)}*`);
    lines.push(`  ${reachStr}`);
  } else {
    const cosStr = issue.cosRecent !== null
      ? `COS: *${pct(issue.cosRecent)}*${issue.targetCos ? ` → Target: *${pct(issue.targetCos)}*` : ''}`
      : 'COS: —';
    const cosRatioStr = issue.cosRatio !== null ? ` *(${issue.cosRatio.toFixed(1)}x)*` : '';
    const cpcStr = issue.cpcBaseline > 0
      ? `CPC: *${dollars(issue.cpcRecent)}* vs Baseline: *${dollars(issue.cpcBaseline)}*`
      : `CPC: *${dollars(issue.cpcRecent)}*`;

    const convStr = issue.issueType === 'stop_loss'
      ? `  ${cpcStr} | *${issue.consecutiveDaysNoConversion}d* no conversions | Spend (3d): *$${Math.round(issue.totalSpend3d)}*`
      : `  ${cpcStr} | ${cosStr}${cosRatioStr} | Spend (3d): *$${Math.round(issue.totalSpend3d)}*`;

    lines.push(convStr);
  }

  lines.push(`  _Suggested Actions: ${buildActionText(issue)}_`);

  return lines.join('\n');
}

export function buildPmaxAlertBlocks(
  accountName: string,
  issues: PmaxIssue[],
  slackTag: string,
): any[] {
  const summaryLine = issues.length === 1
    ? `1 PMax campaign flagged`
    : `${issues.length} PMax campaigns flagged`;

  const campaignLines = issues.map(buildCampaignRow).join('\n\n');

  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `🔴 Inefficient PMax Spend — ${accountName}`, emoji: true },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Action Required | Daily monitoring | Google Ads PMax` }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Account:* ${accountName}\n*Finding:* ${summaryLine} with inefficient spend patterns.`,
      },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: campaignLines },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}
