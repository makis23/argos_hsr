// apps/server/src/modules/jobs/alerts/high-spend-risk-nonbrand/services/slack-formatting.ts
import { DetectionResult, FlaggedCampaign, Severity } from './detection';

const SEVERITY_EMOJI: Record<Severity, string> = {
  Critical: '🔴',
  Elevated: '🟠',
  Monitor: '🟡',
};

function formatDollars(amount: number): string {
  const decimals = amount < 10 ? 2 : 0;
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function formatPercent(value: number | null): string {
  if (value === null) return 'N/A';
  return `${(value * 100).toFixed(1)}%`;
}

function buildCampaignRow(c: FlaggedCampaign): string {
  const cosLine = c.currentCos !== null && c.targetCos !== null
    ? `  COS: *${formatPercent(c.currentCos)}* (target: ${formatPercent(c.targetCos)})`
    : `  COS: N/A`;

  return [
    `• *${c.campaignName}*`,
    `  Current Budget: ${formatDollars(c.dailyBudget)} | Peak Spend: ${formatDollars(c.peakDailySpend)} | Suggested: ${formatDollars(c.suggestedBudget)}`,
    `  Budget is *${c.budgetRatio}x* peak daily spend ${SEVERITY_EMOJI[c.severity]} ${c.severity}`,
    cosLine,
  ].join('\n');
}

export function buildHighSpendRiskMessage(
  result: DetectionResult,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, flaggedCampaigns } = result;

  const criticalCount = flaggedCampaigns.filter(c => c.severity === 'Critical').length;
  const headerEmoji = criticalCount > 0 ? '🔴' : '🟠';
  const title = `${headerEmoji} High Budget Risk — Non-Brand Campaigns`;

  const campaignLines = flaggedCampaigns.map(buildCampaignRow).join('\n\n');

  const summaryLine = flaggedCampaigns.length === 1
    ? `1 non-brand campaign flagged`
    : `${flaggedCampaigns.length} non-brand campaigns flagged`;

  return {
    channel: slackChannel,
    text: `${title} — ${accountName}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `${title}`,
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Account:* ${accountName}\n*Finding:* ${summaryLine} with budgets exceeding safe thresholds relative to peak daily spend.`,
        },
      },
      {
        type: 'divider',
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: campaignLines,
        },
      },
      {
        type: 'divider',
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Action:* Reduce daily budgets to ~3x peak daily spend. Use suggested budgets above as starting points.\n${slackTag}`,
        },
      },
    ],
  };
}
