// apps/server/src/modules/jobs/alerts/missing-negative-lists-microsoft/services/slack-formatting.ts

interface IssueInput {
  clientName: string;
  websiteName: string;
  accountId: string;
  missingLists: string[];
  slackTag: string;
}

export function buildMissingListBlocks(input: IssueInput): {
  text: string;
  blocks: any[];
} {
  const { clientName, websiteName, accountId, missingLists, slackTag } = input;
  const missingListsText = missingLists.map(l => `- ${l}`).join('\n');

  return {
    text: `Missing Required Negative Lists (Microsoft Ads) — ${clientName} (${websiteName})`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `⚠️ *Missing Required Negative Lists (Microsoft Ads) — ${clientName}*\n` +
            `${slackTag}\n\n` +
            `*Website:* ${websiteName}\n` +
            `*Account ID:* ${accountId}\n\n` +
            `*Missing Lists:*\n` +
            `${missingListsText}\n\n` +
            `> Create the missing list(s) in Microsoft Ads → search "Negative Keyword Lists" in the search bar → click + Create and attach to all relevant campaigns.`,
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
    text: `Missing Negative Lists Check — Microsoft Ads (Dev Run): ${accountsChecked} accounts checked — ${issuesCount} accounts with missing lists`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '🔍 Missing Negative Lists Check — Microsoft Ads (Dev Run)',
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
            `*Result:* ${accountsChecked} accounts checked — ${issuesCount} accounts with missing lists`,
        },
      },
    ],
  };
}