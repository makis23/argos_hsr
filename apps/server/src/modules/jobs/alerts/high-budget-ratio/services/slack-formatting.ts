// apps/server/src/modules/jobs/alerts/high-budget-ratio/services/slack-formatting.ts
import { DetectionResult, FlaggedCampaign } from './detection';

const CAMPAIGN_TYPE_LABEL: Record<string, string> = {
  SEARCH: 'Search',
  SHOPPING: 'Shopping',
  DISPLAY: 'Display',
  MULTI_CHANNEL: 'Multi-Channel',
};

const MAX_CAMPAIGNS_IN_MESSAGE = 10;

function formatDollars(amount: number): string {
  const decimals = amount < 10 ? 2 : 0;
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function buildCampaignRow(c: FlaggedCampaign): string {
  const typeLabel = CAMPAIGN_TYPE_LABEL[c.campaignType] ?? c.campaignType;
  return [
    `• *${c.campaignName}*`,
    `  ${typeLabel} | Budget: ${formatDollars(c.dailyBudget)}/day | Avg Spend: ${formatDollars(c.avgDailySpend)}/day | Ratio: *${c.budgetRatio.toFixed(1)}x*`,
    `  Suggested Budget: *${formatDollars(c.suggestedBudget)}/day*`,
  ].join('\n');
}

export function buildHighBudgetRatioMessage(
  result: DetectionResult,
  slackChannel: string,
  slackTag: string,
): object {
  const { accountName, flaggedCampaigns, totalExcessBudget } = result;
  const total = flaggedCampaigns.length;
  const displayed = flaggedCampaigns.slice(0, MAX_CAMPAIGNS_IN_MESSAGE);
  const overflow = total - displayed.length;

  const summaryLine = total === 1 ? '1 campaign flagged' : `${total} campaigns flagged`;
  const campaignText = displayed.map(buildCampaignRow).join('\n\n')
    + (overflow > 0 ? `\n\n_…and ${overflow} more campaign${overflow > 1 ? 's' : ''} flagged_` : '');

  return {
    channel: slackChannel,
    text: `🔴 High Budget-to-Spend Ratio — ${accountName}`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: '🔴 High Budget-to-Spend Ratio', emoji: true },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Account:* ${accountName}\n*Finding:* ${summaryLine} with daily budget exceeding 5× average daily spend.\n*Total daily excess:* ${formatDollars(totalExcessBudget)}/day`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: campaignText },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Action:* Review each flagged campaign and reduce the daily budget to the suggested amount, or confirm the higher buffer is intentional.\n${slackTag}`,
        },
      },
    ],
  };
}
