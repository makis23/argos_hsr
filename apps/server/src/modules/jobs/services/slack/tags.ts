// apps/server/src/modules/jobs/services/slack/tags.ts
import { getSlackRouting } from './routing';

/**
 * Looks up dynamic Slack user tags from website_account_team for a given site_id.
 *
 * @param hardcodedTag - Optional hardcoded tag to prepend. Pass undefined/empty to use dynamic tags only.
 * @param siteId - The website ID to look up
 */
export async function buildSlackTags(
  hardcodedTag: string | undefined,
  siteId: string | number
): Promise<string> {
  const { slackTags } = await getSlackRouting(siteId, hardcodedTag || undefined);
  return slackTags;
}
