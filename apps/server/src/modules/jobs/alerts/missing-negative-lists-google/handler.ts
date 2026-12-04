// apps/server/src/modules/jobs/alerts/missing-negative-lists-google/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { alertRunLogger } from '../../services/alertRunLogger';
import { googleAdsNegativeListService } from './services/google-ads';
import { getSlackRouting } from '../../services/slack/routing';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'missing_negative_lists_google';
const DELAY_BETWEEN_CALLS_MS = 100;
const WEAVER_CLIENT_ID = '1389';

const REQUIRED_LIST_PHRASES = [
  { phrase: 'standard branded negation list', label: '[SB] Standard Branded Negation List' },
  { phrase: 'account wide negatives', label: '[SB] Account Wide Negatives' },
];

const DIMINISHING_QUALIFIERS = [
  'minor',
  'temporary',
  'presumed temporary',
  'archived',
  'legacy',
  'phrase match',
  'exact match',
  'broad match',
];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
  client_id: string;
  all_site_ids?: string[];
}

interface MissingNegativeListIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  missingLists: string[];
  siteId: string;
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT 
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      w.id as site_id,
      c.id as client_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL 
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  const websites: ActiveWebsite[] = rows.map((row) => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString(),
    client_id: row.client_id.toString(),
  }));

  // For Weaver, group all site_ids under the same google_account_id
  const weaverAccounts = new Map<string, string[]>();
  for (const w of websites) {
    if (w.client_id === WEAVER_CLIENT_ID) {
      if (!weaverAccounts.has(w.google_account_id)) {
        weaverAccounts.set(w.google_account_id, []);
      }
      weaverAccounts.get(w.google_account_id)!.push(w.site_id);
    }
  }

  return websites.map((w) => ({
    ...w,
    all_site_ids: weaverAccounts.get(w.google_account_id),
  }));
}

function normalizeListName(name: string): string {
  return name
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidMatch(listName: string, requiredPhrase: string): boolean {
  const normalized = normalizeListName(listName);
  if (!normalized.includes(requiredPhrase)) return false;
  return !DIMINISHING_QUALIFIERS.some((q) => normalized.includes(q));
}

function accountHasRequiredList(listNames: string[], requiredPhrase: string): boolean {
  return listNames.some((name) => isValidMatch(name, requiredPhrase));
}

function buildAlertMessage(
  issue: MissingNegativeListIssue,
  slackChannelId: string,
  slackTags: string,
) {
  const missingListsText = issue.missingLists.map((l) => `- ${l}`).join('\n');

  return {
    channel: slackChannelId,
    text: `Missing Required Negative Lists (Google Ads) — ${issue.clientName} (${issue.websiteName})`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text:
            `⚠️ *Missing Required Negative Lists (Google Ads) — ${issue.clientName}*\n` +
            (slackTags ? `${slackTags}\n\n` : '\n') +
            `*Website:* ${issue.websiteName}\n` +
            `*Account ID:* ${issue.accountId}\n\n` +
            `*Missing Lists:*\n` +
            `${missingListsText}\n\n` +
            `> Create the missing list(s) in Google Ads → Tools → Shared Library → Exclusion Lists and attach to all relevant campaigns.`,
        },
      },
    ],
  };
}

export const missingNegativeListsGoogleHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/missing-negative-lists-google',
    'live',
  );
  console.log(
    `[${new Date().toISOString()}] Starting Missing Required Negative Lists (Google Ads) check...`,
  );

  const issues: MissingNegativeListIssue[] = [];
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
        const { status: accountStatus } = await googleAdsNegativeListService.getAccountStatus(
          website.google_account_id,
        );

        if (accountStatus !== 2 && (accountStatus as any) !== 'ENABLED') {
          console.log(
            `⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${accountStatus} (not ENABLED)`,
          );
          continue;
        }

        // --- Step 2: Query all enabled shared negative keyword lists ---
        const listNames = await googleAdsNegativeListService.getEnabledNegativeKeywordLists(
          website.google_account_id,
        );

        // --- Step 3: Check each required phrase ---
        const missingLists: string[] = [];
        for (const { phrase, label } of REQUIRED_LIST_PHRASES) {
          if (!accountHasRequiredList(listNames, phrase)) {
            missingLists.push(label);
          }
        }

        // --- Step 4: Push to issues if any are missing ---
        if (missingLists.length > 0) {
          console.log(
            `🚨 ${website.website_name} (${website.google_account_id}) — missing: ${missingLists.join(', ')}`,
          );
          issues.push({
            accountId: website.google_account_id,
            clientName: website.client_name,
            websiteName: website.website_name,
            missingLists,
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

    // Dev-mode confirmation post — always fires in non-production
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
          text: `Missing Negative Lists Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} accounts with missing lists`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Missing Negative Lists Check — Google Ads (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} accounts with missing lists`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[Missing Negative Lists] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    if (issues.length === 0) {
      console.log('✅ No missing negative list issues found across all accounts.');
      const body = {
        success: true,
        message: 'No missing negative list issues found',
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
          `[Missing Negative Lists] No Slack channel configured for ${issue.websiteName} (site_id=${issue.siteId}), skipping`,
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

    console.log(`✅ Missing negative list alerts sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Missing negative list alerts sent for ${issues.length} account(s)`,
      issues: issues.map((i) => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        missingLists: i.missingLists,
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
    console.error('❌ Missing negative lists alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Missing negative lists alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Missing negative lists alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};
