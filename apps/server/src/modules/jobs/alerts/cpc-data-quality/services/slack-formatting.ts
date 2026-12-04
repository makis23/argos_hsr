// apps/server/src/modules/jobs/alerts/cpc-data-quality/services/slack-formatting.ts

/**
 * Builds Slack Block Kit blocks for a CPC data quality alert.
 */
export function buildDataQualityBlocks(
  accountName: string,
  dataQualityFlags: string[],
  slackTag: string,
): any[] {
  return [
    {
      type: 'header',
      text: { type: 'plain_text', text: `Data Quality — ${accountName}`, emoji: false },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Data Quality | Weekly monitoring | Google Ads` }],
    },
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `🔍 *Data Quality Flags*\n${dataQualityFlags.join('\n')}`,
      },
    },
    { type: 'divider' },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: slackTag },
    },
  ];
}
