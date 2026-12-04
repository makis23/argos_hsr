// apps/server/src/modules/jobs/alerts/attribution-model-mismatch-google/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsAttributionService, FlaggedAction } from './services/google-ads';
import { getSlackRouting } from '../../services/slack/routing';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'attribution_model_mismatch_google';
const DELAY_BETWEEN_CALLS_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
}

interface AttributionMismatchIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  flaggedActions: FlaggedAction[];
  siteId: string;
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

function buildAlertMessage(
  issue: AttributionMismatchIssue,
  slackChannelId: string,
  slackTags: string,
) {
  const visibleActions = issue.flaggedActions.slice(0, 5);
  const remainingCount = issue.flaggedActions.length - visibleActions.length;

  const actionsText =
    visibleActions.map((a) => `- ${a.actionName} — currently ${a.currentModel}`).join('\n') +
    (remainingCount > 0
      ? `\n_+ ${remainingCount} more — check Google Ads conversion settings_`
      : '');

  return {
    channel: slackChannelId,
    text: `Attribution Model Mismatch (Google Ads) — ${issue.clientName} (${issue.websiteName})`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `⚠️ *Attribution Model Mismatch (Google Ads) — ${issue.clientName}*\n` +
            (slackTags ? `${slackTags}\n\n` : '\n') +
            `*Website:* ${issue.websiteName}\n` +
            `*Account ID:* ${issue.accountId}\n\n` +
            `*Conversion actions not using Data-Driven Attribution:*\n` +
            `${actionsText}\n\n` +
            `> Switch these conversion actions to Data-Driven Attribution in Google Ads → Goals → Conversions → Summary → click the action → Settings → Attribution model.`,
        },
      },
    ],
  };
}

export const attributionModelMismatchGoogleHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/attribution-model-mismatch-google',
    'live',
  );
  console.log(
    `[${new Date().toISOString()}] Starting Attribution Model Mismatch (Google Ads) check...`,
  );

  const issues: AttributionMismatchIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex((s) => s.google_account_id === site.google_account_id),
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        // --- Step 1: Account status pre-check ---
        const { status: accountStatus } = await googleAdsAttributionService.getAccountStatus(
          website.google_account_id,
        );

        const rawStatus = String(accountStatus ?? '');
        if (rawStatus !== 'ENABLED' && rawStatus !== '2') {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${rawStatus || 'unknown'} (not ENABLED)`,
          );
          continue;
        }

        // --- Step 2: Scan for attribution mismatches ---
        const { flaggedActions } = await googleAdsAttributionService.scanAttributionMismatches(
          website.google_account_id,
        );

        if (flaggedActions.length > 0) {
          console.log(
            `🚨 ${website.website_name} (${website.google_account_id}) — ${flaggedActions.length} action(s) not on DDA`,
          );
          issues.push({
            accountId: website.google_account_id,
            clientName: website.client_name,
            websiteName: website.website_name,
            flaggedActions,
            siteId: website.site_id,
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

    // Dev-mode confirmation post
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
          text: `Attribution Model Mismatch Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with attribution mismatches`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Attribution Model Mismatch Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with attribution mismatches`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[Attribution Mismatch] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No attribution model mismatch issues found across all accounts.');
      const body = {
        success: true,
        message: 'No attribution model mismatch issues found',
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
          `[Attribution Mismatch] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
        );
        continue;
      }

      const message = buildAlertMessage(issue, slackChannelId, slackTags);
      const postResult = await slackClient.chat.postMessage(message);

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

    console.log(`✅ Attribution model mismatch alerts sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Attribution model mismatch alerts sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        flaggedActions: i.flaggedActions,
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
    console.error('❌ Attribution model mismatch alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Attribution model mismatch alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Attribution model mismatch alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
