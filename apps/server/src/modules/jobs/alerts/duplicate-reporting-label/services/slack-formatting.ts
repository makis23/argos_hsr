// apps/server/src/modules/jobs/alerts/duplicate-reporting-label/services/slack-formatting.ts
import type { CampaignLabelInfo } from '@argos/types';

export function buildDuplicateReportingLabelMessage(
  accountName: string,
  accountId: string,
  platform: 'Google Ads' | 'Microsoft Ads',
  flaggedCampaigns: CampaignLabelInfo[],
  channel: string,
  slackTag: string,
) {
  const campaignLines = flaggedCampaigns
    .map(c => `• *${c.campaignName}*: ${c.labels.map(l => `\`${l}\``).join(', ')}`)
    .join('\n');

  return {
    channel,
    text: `🟡 Duplicate Reporting Labels Detected — ${accountName}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '🟡 Duplicate Reporting Labels Detected',
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${slackTag} *${accountName}* — ${platform} (ID: \`${accountId}\`)`,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: campaignLines,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: 'Each campaign above has more than one `reporting_` label assigned. This causes ambiguous tier matching across all COS-based alerts. Remove the extra label in Google Ads or Microsoft Ads.',
          },
        ],
      },
    ],
  };
}
