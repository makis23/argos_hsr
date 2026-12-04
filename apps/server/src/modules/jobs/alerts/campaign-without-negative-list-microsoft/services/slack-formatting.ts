// apps/server/src/modules/jobs/alerts/campaign-without-negative-list-microsoft/services/slack-formatting.ts
import { FlaggedCampaign } from './detection';

const MAX_CAMPAIGNS_IN_MESSAGE = 10;

interface IssueInput {
  clientName: string;
  websiteName: string;
  accountId: string;
  campaigns: FlaggedCampaign[];
  slackTag: string;
}

export function buildCampaignWithoutNegativeListBlocks(input: IssueInput): {
  text: string;
  blocks: any[];
} {
  const { clientName, websiteName, accountId, campaigns, slackTag } = input;

  const visible = campaigns.slice(0, MAX_CAMPAIGNS_IN_MESSAGE);
  const overflow = campaigns.length - MAX_CAMPAIGNS_IN_MESSAGE;
  const campaignLines = visible.map(c => `- ${c.name} (${c.type})`).join('\n');
  const campaignText =
    overflow > 0
      ? `${campaignLines}\n_+ ${overflow} more — check Microsoft Ads negative keyword lists_`
      : campaignLines;

  return {
    text: `Campaign Without Negative List (Microsoft Ads) — ${clientName} (${websiteName})`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `⚠️ *Campaign Without Negative List (Microsoft Ads) — <https://ui.ads.microsoft.com/campaign/Campaigns?aid=${accountId}|${clientName}>*\n` +
            `${slackTag}\n\n` +
            `*Website:* ${websiteName}\n` +
            `*Account ID:* ${accountId}\n\n` +
            `*Campaigns with no negative lists attached:*\n` +
            `${campaignText}\n\n` +
            `> Each flagged campaign has no negative lists attached. Connect at least one shared negative keyword list to each campaign in Microsoft Ads.`,
        },
      },
    ],
  };
}


export function buildDevRunBlocks(
  accountsChecked: number,
  issuesCount: number,
  slackTag: string = '',
): { text: string; blocks: any[] } {
  return {
    text: `Campaign Without Negative List Check — Microsoft Ads (Dev Run): ${accountsChecked} accounts checked — ${issuesCount} accounts with campaigns missing negative lists`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '🔍 Campaign Without Negative List Check — Microsoft Ads (Dev Run)',
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `${slackTag}\n` +
            `*Timestamp:* ${new Date().toISOString()}\n` +
            `*Result:* ${accountsChecked} accounts checked — ${issuesCount} accounts with campaigns missing negative lists`,
        },
      },
    ],
  };
}