// apps/server/src/modules/jobs/alerts/conflicting-negative-keywords-google/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsConflictingNegativesService } from '../../../shared/negative-keywords/google-ads';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';
import { KeywordConflict } from '@argos/types';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'conflicting_negative_keywords_google';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface ConflictingNegativesIssue {
  accountId: string;
  accountName: string;
  clientName: string;
  websiteName: string;
  siteId: string;
  conflicts: KeywordConflict[];
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      w.id as site_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  return rows.map((row) => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
  }));
}

export const conflictingNegativeKeywordsGoogleHandler = async (_req: Request, res: Response) => {
  console.log(
    `[${new Date().toISOString()}] Starting Conflicting Negative Keywords (Google Ads) check...`,
  );
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/conflicting-negative-keywords-google',
    'live',
  );

  const issues: ConflictingNegativesIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();
    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    // Deduplicate by account ID
    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex((s) => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const result = await googleAdsConflictingNegativesService.checkConflictingNegativeKeywords(
          website.google_account_id,
        );

        if (result.skipped) {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — ${result.skipReason}`,
          );
          continue;
        }

        if (result.conflicts.length > 0) {
          console.log(
            `🚨 ${result.accountName} (${website.google_account_id}) — ${result.conflicts.length} conflict(s) found`,
          );
          issues.push({
            accountId: website.google_account_id,
            accountName: result.accountName,
            clientName: website.client_name,
            websiteName: website.website_name,
            siteId: website.site_id,
            conflicts: result.conflicts,
          });
        } else {
          console.log(`✅ OK: ${website.website_name} (${website.google_account_id})`);
        }
      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(
          `❌ Error checking ${website.website_name} (${website.google_account_id}):`,
          errorMessage,
        );
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      const firstWebsite = accountsToCheck[0];
      const devRouting = firstWebsite ? await getSlackRouting(firstWebsite.site_id) : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `Conflicting Negative Keywords Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with conflicts`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Conflicting Negative Keywords Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with conflicting negative keywords`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[ConflictingNegativeKeywordsGoogle] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No conflicting negative keywords found across all accounts.');
      const body = {
        success: true,
        message: 'No conflicting negative keywords found',
        accountsChecked: accountsToCheck.length,
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: accountsToCheck.length,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(body);
    }

    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
      if (!shouldPost) continue;

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(issue.siteId);
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[ConflictingNegativeKeywordsGoogle] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const visible = issue.conflicts.slice(0, 10);
      const overflow = issue.conflicts.length - 10;

      const conflictLines = visible
        .map(
          (c) =>
            `- *${c.campaignName} : ${c.adGroupName}* | \`${c.blockedKeyword}\` (${c.blockedMatchType}) blocked by \`${c.negativeKeyword}\` (${c.negativeMatchType}) — _${c.negativeSource}_`,
        )
        .join('\n');

      const conflictText =
        overflow > 0
          ? `${conflictLines}\n_+ ${overflow} more — review in Google Ads_`
          : conflictLines;

      const postResult = await slackClient.chat.postMessage({
        channel: slackChannelId,
        text: `Conflicting Negative Keywords (Google Ads) — ${issue.clientName} (${issue.websiteName})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `⚠️ *Conflicting Negative Keywords (Google Ads) — ${issue.clientName}*\n` +
                (slackTags ? `${slackTags}\n\n` : '\n') +
                `*Account:* ${issue.accountName}\n` +
                `*Account ID:* ${issue.accountId}\n` +
                `*Total Conflicts:* ${issue.conflicts.length}\n\n` +
                `*Blocked Keywords:*\n` +
                `${conflictText}\n\n` +
                `> Active positive keywords are being blocked by negative keywords. Review each conflict — remove, narrow, or intentionally accept the negative causing the block.`,
            },
          },
        ],
      });

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );
      }
    }

    console.log(`✅ Conflicting negative keyword alerts sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Conflicting negative keyword alerts sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        conflictCount: i.conflicts.length,
        conflicts: i.conflicts,
      })),
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accountsToCheck.length,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('❌ Conflicting negative keywords alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Conflicting negative keywords alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Conflicting negative keywords alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
