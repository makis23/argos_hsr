// apps/server/src/modules/jobs/alerts/missing-required-campaign-types/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsCampaignTypeService } from './services/google-ads';
import { buildSlackTags } from '../../services/slack/tags';
import { alertRunLogger } from '../../services/alertRunLogger';

const SLACK_CHANNEL = 'C0AS8GT28C8';
const ALERT_RULE_ID = 'missing_required_campaign_types_google';
const CRITICAL_SLACK_TAG = '<@U09BANKH6Q7>';
const DELAY_BETWEEN_CALLS_MS = 100;
const GRACE_PERIOD_DAYS = 60;
const WEAVER_CLIENT_ID = '1389';

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  client_id: string;
  site_id: string;
  all_site_ids?: string[];
}

interface CampaignTypeIssue {
  accountId: string;
  websiteName: string;
  clientName: string;
  missingBrandSearch: boolean;
  missingNonBrandPMax: boolean;
  hasGmc: boolean;
  siteId: string;
}

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT 
      ga.id as google_account_id,
      w.name as website_name,
      c.name as client_name,
      c.id as client_id,
      w.id as site_id
    FROM google_accounts ga
    JOIN websites w ON ga.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    WHERE ga.start_date IS NOT NULL 
      AND ga.end_date IS NULL
      AND c.status = 'Active'
  `);

  const websites: ActiveWebsite[] = rows.map(row => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    client_id: row.client_id.toString(),
    site_id: row.site_id.toString(),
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

  return websites.map(w => ({
    ...w,
    all_site_ids: weaverAccounts.get(w.google_account_id),
  }));
}

function buildAlertMessage(issue: CampaignTypeIssue, slackTag: string) {
  const missingLines = [
    issue.missingBrandSearch ? '❌ Missing: Brand Search' : null,
    issue.missingNonBrandPMax ? '❌ Missing: Non-Brand PMax' : null,
  ]
    .filter(Boolean)
    .join('\n');

  const gmcLine = issue.missingNonBrandPMax
    ? issue.hasGmc
      ? '📋 GMC linked: Yes — missing PMax may need attention'
      : '📋 GMC linked: No — PMax absence may be intentional'
    : issue.hasGmc
      ? '📋 GMC linked: Yes'
      : '📋 GMC linked: No';

  return {
    channel: SLACK_CHANNEL,
    text: `Missing Required Campaign Types — ${issue.clientName} (${issue.accountId})`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: `🚨 Missing Required Campaign Types — ${issue.clientName}`,
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Website:* ${issue.websiteName}\n*Google Account ID:* ${issue.accountId}`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: missingLines,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: gmcLine,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `> Build missing campaign(s) per the Standard Account Structure SOP.\n${slackTag}`,
        },
      },
    ],
  };
}

export const missingRequiredCampaignTypesHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Missing Required Campaign Types check...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/missing-required-campaign-types', 'uat');

  const issues: CampaignTypeIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    // Step 1: Get all active websites (with Weaver dedup)
    const websites = await getActiveWebsites();
    console.log(`[MissingCampaignTypes] Found ${websites.length} active websites`);

    // Step 2: Apply grace period filter — skip accounts onboarded within the last 60 days
    const [recentRows] = await argosPool.query<RowDataPacket[]>(
      `SELECT site_id FROM google_accounts WHERE start_date IS NOT NULL AND DATEDIFF(NOW(), start_date) < ?`,
      [GRACE_PERIOD_DAYS]
    );
    const recentSiteIds = new Set(recentRows.map((r: any) => String(r.site_id)));
    const eligibleWebsites = websites.filter(w => !recentSiteIds.has(w.site_id));

    const skippedCount = websites.length - eligibleWebsites.length;
    console.log(
      `[MissingCampaignTypes] ${eligibleWebsites.length} accounts eligible after grace period filter` +
        (skippedCount > 0 ? ` (${skippedCount} skipped — onboarded within ${GRACE_PERIOD_DAYS} days)` : '')
    );

    // Step 3: Process accounts sequentially
    for (const website of eligibleWebsites) {
      const accountId = website.google_account_id;

      try {
        await sleep(DELAY_BETWEEN_CALLS_MS);

        console.log(
          `[MissingCampaignTypes] Checking ${website.client_name} — ${website.website_name} (${accountId})`
        );

        // Pre-check: skip accounts that are not ENABLED
        const { isEnabled, status: rawStatus } = await googleAdsCampaignTypeService.getAccountStatus(accountId);

        if (!isEnabled) {
          console.log(
            `[MissingCampaignTypes] Skipping ${accountId} — account status: ${rawStatus || 'unknown'}`
          );
          continue;
        }

        // Fetch all label names for exclude_ resolution
        const labelMap = await googleAdsCampaignTypeService.getLabels(accountId);

        // Fetch all non-removed campaigns
        const campaignRows = await googleAdsCampaignTypeService.getCampaigns(accountId);

        // Filter out campaigns that carry an exclude_ label
        const activeCampaigns = googleAdsCampaignTypeService.filterExcludedCampaigns(campaignRows, labelMap);

        console.log(
          `[MissingCampaignTypes] ${accountId}: ${campaignRows.length} total campaigns, ` +
            `${activeCampaigns.length} after exclude_ filter`
        );

        // Detect required campaign types
        const { hasBrandSearch, hasNonBrandPMax } =
          googleAdsCampaignTypeService.checkRequiredCampaignTypes(activeCampaigns);

        if (hasBrandSearch && hasNonBrandPMax) {
          console.log(`[MissingCampaignTypes] ✅ ${website.website_name} — all required campaign types present`);
          continue;
        }

        // Look up GMC context for flagged accounts
        const [gmcRows] = await argosPool.query<RowDataPacket[]>(
          `SELECT gmc_id FROM google_accounts WHERE id = ?`,
          [accountId]
        );
        const hasGmc = gmcRows.length > 0 && (gmcRows[0] as any).gmc_id != null;

        issues.push({
          accountId,
          websiteName: website.website_name,
          clientName: website.client_name,
          missingBrandSearch: !hasBrandSearch,
          missingNonBrandPMax: !hasNonBrandPMax,
          hasGmc,
          siteId: website.site_id,
        });

        const missingTypes = [
          !hasBrandSearch ? 'Brand Search' : null,
          !hasNonBrandPMax ? 'Non-Brand PMax' : null,
        ]
          .filter(Boolean)
          .join(', ');

        console.log(`[MissingCampaignTypes] 🚨 ${website.website_name} — missing: ${missingTypes}`);
      } catch (error: any) {
        const errorMessage: string = error?.message ?? String(error) ?? 'Unknown error';
        console.error(`[MissingCampaignTypes] ❌ Error checking ${accountId}:`, errorMessage);
        errors.push({ accountId, error: errorMessage });
      }
    }

    // Step 4: Always send dev-run confirmation
    if (process.env.NODE_ENV !== 'production') {
      await slackClient.chat.postMessage({
        channel: SLACK_CHANNEL,
        text: '🔍 Missing Required Campaign Types Check (Dev Run)',
        blocks: [
          {
            type: 'header',
            text: {
              type: 'plain_text',
              text: '🔍 Missing Required Campaign Types Check (Dev Run)',
              emoji: true,
            },
          },
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `${CRITICAL_SLACK_TAG}\n` +
                `*Timestamp:* ${new Date().toISOString()}\n` +
                `*Result:* ${eligibleWebsites.length} accounts checked — ${issues.length} account${issues.length !== 1 ? 's' : ''} with issues`,
            },
          },
        ],
      });
    }

    // Step 5: Early return if no issues
    if (issues.length === 0) {
      console.log('[MissingCampaignTypes] ✅ No missing campaign type issues found');
      const body = {
        success: true,
        message: 'Missing Required Campaign Types check completed — no issues found',
        accountsChecked: eligibleWebsites.length,
        issues: [],
        errors: errors.length > 0 ? errors : undefined,
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: eligibleWebsites.length,
        issuesFound: 0,
        errorsCount: errors.length,
      });
      return res.status(200).json(body);
    }

    // Step 6: Post one Slack message per flagged account
    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;

      const { shouldPost } = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!shouldPost) continue;

      const slackTag = await buildSlackTags(CRITICAL_SLACK_TAG, issue.siteId);
      const message = buildAlertMessage(issue, slackTag);
      const postResult = await slackClient.chat.postMessage(message);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          SLACK_CHANNEL,
          postResult.ts
        );
      }
    }

    // Step 7: Return summary
    const body = {
      success: true,
      message: `Missing Required Campaign Types check completed — ${issues.length} issue${issues.length !== 1 ? 's' : ''} found`,
      accountsChecked: eligibleWebsites.length,
      issues: issues.map(i => ({
        accountId: i.accountId,
        website: i.websiteName,
        client: i.clientName,
        missingBrandSearch: i.missingBrandSearch,
        missingNonBrandPMax: i.missingNonBrandPMax,
        hasGmc: i.hasGmc,
      })),
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: eligibleWebsites.length,
      issuesFound: issues.length,
      errorsCount: errors.length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('[MissingCampaignTypes] ❌ Fatal error:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message ?? 'Unknown error',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: 'Missing Required Campaign Types check failed',
      details: error.message ?? 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }
};