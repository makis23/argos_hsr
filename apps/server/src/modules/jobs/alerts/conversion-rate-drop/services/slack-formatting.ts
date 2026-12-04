// apps/server/src/modules/jobs/alerts/conversion-rate-drop/services/slack-formatting.ts
import { CvrDropIssue } from './detection';

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function issueAction(issue: CvrDropIssue): string {
  if (issue.isBrokenTracking) {
    return 'Conduct a conversion tracking audit immediately. Do not adjust bids until tracking is confirmed working. Consider budget reductions as a precaution until the audit is complete.';
  }

  const cosUnderTarget = issue.cosRatio !== null && issue.cosRatio < 0.8;

  if (issue.isPromoEndScenario) {
    return 'Likely a promotion ending rather than a tracking fault — spend is declining on this brand campaign. Verify, then investigate landing page or offer changes if spend levels return to normal.';
  }

  if (issue.severity === 'critical') {
    if (cosUnderTarget) {
      return 'COS is currently under target — investigate the CVR drop but no immediate bid action required. Monitor for continued decline.';
    }
    return 'Investigate: (1) landing page changes or errors, (2) pricing or offer changes, (3) audience/match type shifts, (4) checkout or form issues. Correct bids or apply a negative seasonality adjustment if root cause is not immediately clear.';
  }

  if (issue.severity === 'elevated') {
    if (cosUnderTarget) {
      return 'COS is under target — watch but no intervention needed yet. Escalate if the trend continues or COS deteriorates.';
    }
    return 'Check landing page performance, recent offer or copy changes, and audience composition. Monitor daily.';
  }

  // Monitor
  if (issue.cosRatio !== null && issue.cosRatio >= 1.5) {
    return 'Pre-alert watchlist — COS is elevated. Escalate if the drop persists beyond a few more days.';
  }
  return 'Watchlist only. No action unless the drop persists.';
}

function buildIssueText(issue: CvrDropIssue): string {
  const dropAbs = Math.abs(issue.cvrChangePct);
  const severityLabel = issue.severity === 'critical'
    ? ' *(Critical)*'
    : issue.severity === 'elevated'
    ? ' *(Elevated)*'
    : '';
  const trackingLabel = issue.isBrokenTracking ? ' *(Broken Tracking)*' : '';
  const promoLabel = issue.isPromoEndScenario ? ' *(Likely Promo-End)*' : '';
  const lagNote = !issue.hasLagData ? ' ⚠️ _No lag data — conversion numbers unconfirmed_' : '';

  const lines: string[] = [];
  lines.push(`🔻 *${issue.campaignName}* — CVR Drop${severityLabel}${trackingLabel}${promoLabel}`);

  const cvrStr = `CVR: *${pct(issue.currentCvr)}* → Baseline: *${pct(issue.baselineCvr)}* *(${issue.cvrChangePct.toFixed(0)}%)*`;
  const clickStr = ` | Clicks (7d): *${issue.recentClicks.toLocaleString('en-US')}*`;
  const daysStr = issue.consecutiveDaysDown > 0
    ? ` | *${issue.consecutiveDaysDown}d* consecutive drop`
    : '';
  lines.push(`${cvrStr}${clickStr}${daysStr}${lagNote}`);

  if (issue.currentCos !== null && issue.targetCos !== null) {
    const cosStr = `COS: *${pct(issue.currentCos)}* → Target: *${pct(issue.targetCos)}*`;
    const ratioStr = issue.cosRatio !== null ? ` *(${issue.cosRatio.toFixed(1)}x target)*` : '';
    lines.push(`${cosStr}${ratioStr}`);
  }

  lines.push(`_Action: ${issueAction(issue)}_`);
  return lines.join('\n');
}

/**
 * Builds Slack Block Kit blocks for a single CVR drop issue (Critical or Elevated).
 */
export function buildCvrDropBlocks(
  accountName: string,
  issue: CvrDropIssue,
  slackTag: string,
): any[] {
  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `CVR Drop Alert — ${accountName}`, emoji: false },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: 'Action Required | Daily monitoring | Google Ads' }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: buildIssueText(issue) },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}

/**
 * Builds a compact digest block for accounts where all flagged campaigns are Monitor-level.
 */
export function buildCvrMonitorDigestBlocks(
  accountName: string,
  issues: CvrDropIssue[],
  slackTag: string,
): any[] {
  const lines = issues.map((issue) => {
    const dropAbs = Math.abs(issue.cvrChangePct);
    const lagNote = !issue.hasLagData ? ' ⚠️' : '';
    return `• *${issue.campaignName}* — CVR ${issue.cvrChangePct.toFixed(0)}% | Baseline: ${pct(issue.baselineCvr)} | ${issue.recentClicks.toLocaleString('en-US')} clicks${lagNote}`;
  });

  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `CVR Watch — ${accountName}`, emoji: false },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: 'Monitor | Daily monitoring | Google Ads' }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `🟡 *${issues.length} campaign${issues.length > 1 ? 's' : ''} in CVR watch:*\n${lines.join('\n')}\n_Watchlist only — no action required unless drop persists._`,
      },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}
