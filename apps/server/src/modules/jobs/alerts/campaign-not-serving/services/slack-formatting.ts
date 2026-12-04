// apps/server/src/modules/jobs/alerts/campaign-not-serving/services/slack-formatting.ts
//
// Slack blocks for the Campaign Not Serving alert (ALT-030).
// One message per account, listing every enabled campaign with no serving path left.
// Spec: https://statbid.atlassian.net/wiki/spaces/sb/pages/887750657
import { NotServingIssue, FaultLevel } from './detection';

/** Cap on campaigns listed in one message. Slack truncates long blocks; the count still tells the
 *  full story and the rest are in the run log. */
const MAX_CAMPAIGNS_LISTED = 12;

const FAULT_LABEL: Record<FaultLevel, string> = {
  no_asset_groups: 'No enabled asset groups',
  no_ad_groups: 'No enabled ad groups',
  no_ads: 'No enabled ads',
  no_listing_groups: 'No product groups serving',
};

function money(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function channelLabel(channelType: string): string {
  if (channelType === 'PERFORMANCE_MAX') return 'PMax';
  if (channelType === 'MULTI_CHANNEL') return 'App';
  if (channelType === 'DEMAND_GEN' || channelType === 'DISCOVERY') return 'Demand Gen';
  return channelType.charAt(0) + channelType.slice(1).toLowerCase();
}

function campaignLine(issue: NotServingIssue): string {
  const parts = [
    `*${issue.campaignName}*`,
    `${channelLabel(issue.channelType)} · ${money(issue.dailyBudget)}/day`,
    `${FAULT_LABEL[issue.faultLevel]} — ${issue.faultDetail}`,
  ];
  parts.push(
    issue.lastSpendDate
      ? `Last spent: ${issue.lastSpendDate}`
      : 'No spend recorded in the last 30 days',
  );
  return parts.join('\n> ');
}

export function buildNotServingBlocks(
  accountName: string,
  issues: NotServingIssue[],
  slackTags: string,
): any[] {
  const listed = issues.slice(0, MAX_CAMPAIGNS_LISTED);
  const hidden = issues.length - listed.length;
  const lostPerDay = issues.reduce((sum, i) => sum + i.dailyBudget, 0);

  const blocks: any[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `🚫 Campaign Not Serving — ${accountName}`,
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text:
          `${issues.length} enabled campaign${issues.length === 1 ? '' : 's'} cannot serve — ` +
          `nothing is enabled beneath ${issues.length === 1 ? 'it' : 'them'}. ` +
          `Budgeted at ${money(lostPerDay)}/day in total.`,
      },
    },
  ];

  for (const issue of listed) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: `> ${campaignLine(issue)}` },
    });
  }

  if (hidden > 0) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `_…and ${hidden} more campaign${hidden === 1 ? '' : 's'} in the same state._`,
        },
      ],
    });
  }

  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text:
        '*Next step:* either enable the intended groups or ads, or pause the campaign if the work ' +
        'moved elsewhere. Left as is, the campaign keeps counting as active in budget pacing and ' +
        'reporting while delivering nothing.',
    },
  });

  if (slackTags) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Assigned: ${slackTags}` }],
    });
  }

  blocks.push({ type: 'divider' });
  return blocks;
}
