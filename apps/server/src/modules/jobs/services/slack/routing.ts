// apps/server/src/modules/jobs/services/slack/routing.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';

export type SlackTagRole = 'sem_analyst' | 'product_data_analyst';

export interface SlackRoutingResult {
  slackChannelId: string | null;
  slackTags: string;
}

/**
 * Resolves the dynamic Slack channel and user tags for a given site_id
 * from the website_account_team table.
 *
 * @param siteId - The website ID to look up
 * @param hardcodedTag - Optional hardcoded tag to prepend (for backward compatibility with other alerts)
 * @param tagRole - Which role column to use for the dynamic tag. Defaults to 'sem_analyst'.
 * @returns { slackChannelId, slackTags } — slackChannelId is null if no channel is configured (caller should skip posting)
 */
export async function getSlackRouting(
  siteId: string | number,
  hardcodedTag?: string,
  tagRole: SlackTagRole = 'sem_analyst',
): Promise<SlackRoutingResult> {
  try {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      'SELECT slack_channel_id, sem_analyst_slack_id, product_data_analyst_slack_id FROM website_account_team WHERE website_id = ? LIMIT 1',
      [siteId],
    );

    const row = rows[0];

    if (!row) {
      console.warn(`[SlackRouting] No website_account_team record for site_id=${siteId}`);
      return {
        slackChannelId: null,
        slackTags: hardcodedTag ?? '',
      };
    }

    const slackChannelId: string | null = row.slack_channel_id || null;

    const roleColumnMap: Record<SlackTagRole, string> = {
      sem_analyst: 'sem_analyst_slack_id',
      product_data_analyst: 'product_data_analyst_slack_id',
    };

    const dynamicTags: string[] = [];
    const slackId = row[roleColumnMap[tagRole]];
    if (slackId) dynamicTags.push(`<@${slackId}>`);

    // #test-channel is for manually firing an alert to see its output — never a place to
    // ping an analyst. Alerts opt into it with ALERT_FORCE_TEST_CHANNEL=1, so that flag is
    // also the signal to drop every tag, hardcoded ones included. Unset in production and
    // on the scheduled runs, so #_alerts_uat and the client channels keep their tags.
    if (process.env.ALERT_FORCE_TEST_CHANNEL === '1') {
      return { slackChannelId, slackTags: '' };
    }

    const allTags: string[] = [];
    if (hardcodedTag) allTags.push(hardcodedTag);
    allTags.push(...dynamicTags);

    return {
      slackChannelId,
      slackTags: allTags.join(' | '),
    };
  } catch (error) {
    console.error(`[SlackRouting] Failed to fetch routing for site_id=${siteId}:`, error);
    return {
      slackChannelId: null,
      slackTags: hardcodedTag ?? '',
    };
  }
}
