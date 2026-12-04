// apps/server/src/modules/jobs/alerts/account-policy-warning/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsPolicyService } from './services/google-ads';
import { buildSlackTags } from '../../services/slack/tags';
import { alertRunLogger } from '../../services/alertRunLogger';
 
 
const SLACK_CHANNEL = 'C0AS8GT28C8';
const ALERT_RULE_ID = 'account_policy_warning_google';
const CRITICAL_SLACK_TAG = '<@U09BANKH6Q7>';
const DELAY_BETWEEN_CALLS_MS = 100;
const WEAVER_CLIENT_ID = '1389';

const CLIENT_ANALYST_TAGS: Record<string, string> = {
  HockeyMonkey: '<@UNFHH9Z89>',
  LacrosseMonkey: '<@UNFHH9Z89>',
  MojoMotoSport: '<@UHP5NA2G0>',
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  client_id: string;
  site_id: string;
  all_site_ids?: string[];
}

interface PolicyIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  severity: 'CRITICAL' | 'HIGH';
  reason: string;
  policyTopics: string[];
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
    WHERE w.ads_start IS NOT NULL
      AND w.ads_end IS NULL
      AND c.status = 'active'
      AND ga.id IS NOT NULL
    ORDER BY c.name, w.name
  `);

  // For Weaver (client 1389), deduplicate by google_account_id
  const weaverRows = rows.filter(row => String(row.client_id) === WEAVER_CLIENT_ID);
  const nonWeaverRows = rows.filter(row => String(row.client_id) !== WEAVER_CLIENT_ID);

  const weaverAccountMap = new Map<string, ActiveWebsite>();
  weaverRows.forEach(row => {
    const accountId = row.google_account_id.toString().replace(/-/g, '');

    if (!weaverAccountMap.has(accountId)) {
      weaverAccountMap.set(accountId, {
        google_account_id: accountId,
        website_name: row.website_name,
        client_name: row.client_name,
        client_id: String(row.client_id),
        site_id: row.site_id.toString(),
        all_site_ids: [row.site_id.toString()],
      });
    } else {
      const existing = weaverAccountMap.get(accountId)!;
      existing.all_site_ids!.push(row.site_id.toString());
    }
  });

  const nonWeaverWebsites: ActiveWebsite[] = nonWeaverRows.map(row => ({
    google_account_id: row.google_account_id.toString().replace(/-/g, ''),
    website_name: row.website_name,
    client_name: row.client_name,
    client_id: String(row.client_id),
    site_id: row.site_id.toString(),
  }));

  const allWebsites = [...Array.from(weaverAccountMap.values()), ...nonWeaverWebsites];

  console.log(`[AccountPolicyWarning] Total websites: ${allWebsites.length} (Weaver deduplicated: ${weaverAccountMap.size}, Other: ${nonWeaverWebsites.length})`);

  return allWebsites;
}

export const accountPolicyWarningHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Google Ads account policy warning check...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/account-policy-warning', 'uat');

  const issues: PolicyIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();

    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter((site, index, self) =>
      index === self.findIndex(s => s.google_account_id === site.google_account_id)
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        // --- Query 1: Customer status ---
        const { status: accountStatus } = await googleAdsPolicyService.getAccountStatus(website.google_account_id);

        if (accountStatus !== 2) {
          // SUSPENDED (4) or CANCELED (5) → flag as CRITICAL, skip policy query
          if (accountStatus === 4 || accountStatus === 5) {
            const statusName = accountStatus === 4 ? 'SUSPENDED' : 'CANCELED';
            console.log(`🚨 CRITICAL: ${website.website_name} (${website.google_account_id}) — account status: ${statusName}`);
           issues.push({
              accountId: website.google_account_id,
              clientName: website.client_name,
              websiteName: website.website_name,
              severity: 'CRITICAL',
              reason: `Account is ${statusName}`,
              policyTopics: [],
              siteId: website.site_id,
            });
          } else {
            console.log(`⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${accountStatus} (not ENABLED)`);
          }
          continue;
        }

        // --- Query 2: Policy topic scan (only for ENABLED accounts) ---
        const { flaggedAdGroupCount, policyTopics } = await googleAdsPolicyService.scanPolicyViolations(website.google_account_id);

        if (flaggedAdGroupCount < 3) {
          console.log(`✅ OK: ${website.website_name} (${website.google_account_id}) — ${flaggedAdGroupCount} flagged ad group(s), below threshold`);
          continue;
        }

        console.log(`⚠️ HIGH: ${website.website_name} (${website.google_account_id}) — ${flaggedAdGroupCount} ad groups with PROHIBITED/WEBSITE_CANNOT_BE_CRAWLED policy entries`);

         issues.push({
          accountId: website.google_account_id,
          clientName: website.client_name,
          websiteName: website.website_name,
          severity: 'HIGH',
          reason: `${flaggedAdGroupCount} ad groups with prohibited or uncrawlable policy violations`,
          policyTopics,
          siteId: website.site_id,
        });

      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(`❌ Error checking ${website.website_name} (${website.google_account_id}):`, errorMessage);
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    // Dev-mode confirmation post — always fires in non-production
    if (process.env.NODE_ENV !== 'production') {
      await slackClient.chat.postMessage({
        channel: SLACK_CHANNEL,
        text: `Account Policy Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} issues found`,
        blocks: [
          {
            type: 'header',
            text: {
              type: 'plain_text',
              text: '🔍 Account-Level Policy Check — Google Ads (Dev Run)',
              emoji: true,
            },
          },
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `${CRITICAL_SLACK_TAG}\n*Timestamp:* ${new Date().toISOString()}\n*Result:* ${accountsToCheck.length} accounts checked — ${issues.length} issues found`,
            },
          },
        ],
      });
    }

    if (issues.length === 0) {
      console.log('✅ No policy issues found across all accounts.');
      const body = {
        success: true,
        message: 'No policy issues found',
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






      const analystTag = CLIENT_ANALYST_TAGS[issue.clientName];
      const slackTag = analystTag
        ? analystTag
        : await buildSlackTags(undefined, issue.siteId);
 
      const icon = issue.severity === 'CRITICAL' ? '🚨' : '⚠️';
      const severityIcon = issue.severity === 'CRITICAL' ? '🔴 CRITICAL' : '🟠 HIGH';
      const escalation = issue.severity === 'CRITICAL'
        ? '> Account-level policy issue — escalate to AM and CSM immediately.'
        : '> Policy pattern detected across multiple ads — investigate within 24 hours.';
      const topicsLine = issue.policyTopics.length > 0
        ? `*Policy Topics:* ${issue.policyTopics.join(', ')}\n`
        : '';
 
      const postResult = await slackClient.chat.postMessage({
        channel: SLACK_CHANNEL,
        text: `Account-Level Policy Warning — ${issue.clientName} (${issue.websiteName})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `${icon} *Account-Level Policy Warning — Google Ads*\n\n` +
                `*Client:* ${issue.clientName}\n` +
                `*Website:* ${issue.websiteName}\n` +
                `*Account ID:* ${issue.accountId}\n` +
                `*Severity:* ${severityIcon}\n` +
                `*Reason:* ${issue.reason}\n` +
                `${topicsLine}\n` +
                `${slackTag}\n` +
                escalation,
            },
          },
        ],
      });
 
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

    console.log(`✅ Policy warning alert sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Policy warning alert sent for ${issues.length} account(s)`,
      issues: issues.map(i => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        severity: i.severity,
        reason: i.reason,
        policyTopics: i.policyTopics,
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
    console.error('❌ Policy warning alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Policy warning alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Policy warning alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};