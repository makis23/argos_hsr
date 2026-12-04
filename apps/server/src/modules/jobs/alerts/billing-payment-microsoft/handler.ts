// apps/server/src/modules/jobs/alerts/billing-payment-microsoft/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { buildSlackTags } from '../../services/slack/tags';
import { bingAdsBillingService } from './services/bing-ads';
import { buildBillingIssueBlocks, buildDevRunBlocks } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';

const SLACK_CHANNEL = 'C0AS8GT28C8';
const ALERT_RULE_ID_HOLD = 'billing_hold_microsoft';
const ALERT_RULE_ID_PAUSE_VOLUNTARY = 'billing_pause_voluntary_microsoft';
const ALERT_RULE_ID_PAUSE_BILLING = 'billing_pause_billing_microsoft';
const ALERT_RULE_ID_SUSPENDED = 'billing_suspended_microsoft';
const BILLING_PAYMENT_MICROSOFT_RUN_LOG_ID = 'billing_payment_microsoft';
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
  bing_account_id: string;
  website_name: string;
  client_name: string;
  client_id: string;
  site_id: string;
  all_site_ids?: string[];
}

type IssuePath = 'hold' | 'pause_voluntary' | 'pause_billing' | 'suspended';

interface BillingIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  path: IssuePath;
  siteId: string;
}

const RULE_ID_MAP: Record<IssuePath, string> = {
  hold: ALERT_RULE_ID_HOLD,
  pause_voluntary: ALERT_RULE_ID_PAUSE_VOLUNTARY,
  pause_billing: ALERT_RULE_ID_PAUSE_BILLING,
  suspended: ALERT_RULE_ID_SUSPENDED,
};

async function getActiveWebsites(): Promise<ActiveWebsite[]> {
  const [rows] = await argosPool.query<RowDataPacket[]>(`
    SELECT
      b.id AS bing_account_id,
      w.name AS website_name,
      c.name AS client_name,
      c.id AS client_id,
      w.id AS site_id
    FROM bing_accounts b
    JOIN websites w ON b.site_id = w.id
    JOIN clients c ON w.client_id = c.id
    JOIN google_accounts ga ON ga.site_id = w.id
    WHERE ga.start_date IS NOT NULL
      AND ga.end_date IS NULL
      AND c.status = 'Active'
      AND b.id IS NOT NULL
    ORDER BY c.name, w.name
  `);

  // Weaver (client 1389): deduplicate by bing_account_id
  const weaverRows = rows.filter(row => String(row.client_id) === WEAVER_CLIENT_ID);
  const nonWeaverRows = rows.filter(row => String(row.client_id) !== WEAVER_CLIENT_ID);

  const weaverAccountMap = new Map<string, ActiveWebsite>();
  weaverRows.forEach(row => {
    const accountId = row.bing_account_id.toString().replace(/-/g, '');

    if (!weaverAccountMap.has(accountId)) {
      weaverAccountMap.set(accountId, {
        bing_account_id: accountId,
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
    bing_account_id: row.bing_account_id.toString().replace(/-/g, ''),
    website_name: row.website_name,
    client_name: row.client_name,
    client_id: String(row.client_id),
    site_id: row.site_id.toString(),
  }));

  const allWebsites = [...Array.from(weaverAccountMap.values()), ...nonWeaverWebsites];

  console.log(
    `[BillingPaymentMicrosoft] Total websites: ${allWebsites.length} (Weaver deduplicated: ${weaverAccountMap.size}, Other: ${nonWeaverWebsites.length})`,
  );

  return allWebsites;
}

export const billingPaymentMicrosoftHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    BILLING_PAYMENT_MICROSOFT_RUN_LOG_ID,
    '/billing-payment-microsoft',
    'uat',
  );
  console.log(`[${new Date().toISOString()}] Starting Microsoft Ads billing/payment alert check...`);

  const issues: BillingIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const slackClient = getSlackClient();
    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter(
      (site, index, self) =>
        index === self.findIndex(s => s.bing_account_id === site.bing_account_id),
    );
    console.log(`📊 ${accountsToCheck.length} unique accounts after deduplication`);

    for (const account of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const status = await bingAdsBillingService.getAccountStatus(account.bing_account_id);

        if (!status.lifeCycleStatus) {
          console.warn(
            `⚠️ Could not parse AccountLifeCycleStatus for ${account.website_name} (${account.bing_account_id})`,
          );
          continue;
        }

        // Path 1 — Billing Hold
        if (status.lifeCycleStatus === 'Active' && status.financialStatus === 'Hold') {
          console.log(`🚨 Billing hold: ${account.website_name} (${account.bing_account_id})`);
          issues.push({
            accountId: account.bing_account_id,
            clientName: account.client_name,
            websiteName: account.website_name,
            path: 'hold',
            siteId: account.site_id,
          });
          continue;
        }

        // Path 2 — Paused (split by PauseReason)
        if (status.lifeCycleStatus === 'Pause') {
          if (status.pauseReason === 2 || status.pauseReason === 4) {
            console.log(
              `🚨 Account paused by billing: ${account.website_name} (${account.bing_account_id}) — PauseReason: ${status.pauseReason}`,
            );
            issues.push({
              accountId: account.bing_account_id,
              clientName: account.client_name,
              websiteName: account.website_name,
              path: 'pause_billing',
              siteId: account.site_id,
            });
          } else {
            console.log(
              `⚠️ Account paused voluntarily: ${account.website_name} (${account.bing_account_id}) — PauseReason: ${status.pauseReason ?? 'nil'}`,
            );
            issues.push({
              accountId: account.bing_account_id,
              clientName: account.client_name,
              websiteName: account.website_name,
              path: 'pause_voluntary',
              siteId: account.site_id,
            });
          }
          continue;
        }

        // Path 3 — Suspended
        if (status.lifeCycleStatus === 'Suspended') {
          console.log(`🚨 Account suspended: ${account.website_name} (${account.bing_account_id})`);
          issues.push({
            accountId: account.bing_account_id,
            clientName: account.client_name,
            websiteName: account.website_name,
            path: 'suspended',
            siteId: account.site_id,
          });
          continue;
        }

        console.log(
          `✅ OK: ${account.website_name} (${account.bing_account_id}) — lifecycle: ${status.lifeCycleStatus}, financial: ${status.financialStatus ?? 'n/a'}`,
        );
      } catch (error: any) {
        const errorMsg = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(`❌ Error checking ${account.website_name} (${account.bing_account_id}):`, errorMsg);
        errors.push({ accountId: account.bing_account_id, error: errorMsg });
      }
    }

    const holdCount = issues.filter(i => i.path === 'hold').length;
    const pauseVoluntaryCount = issues.filter(i => i.path === 'pause_voluntary').length;
    const pauseBillingCount = issues.filter(i => i.path === 'pause_billing').length;
    const suspendedCount = issues.filter(i => i.path === 'suspended').length;

    // Dev-run confirmation (always fires in non-production)
    if (process.env.NODE_ENV !== 'production') {
      const devMsg = buildDevRunBlocks(
        accountsToCheck.length,
        holdCount,
        pauseVoluntaryCount,
        pauseBillingCount,
        suspendedCount,
        CRITICAL_SLACK_TAG,
      );
      await slackClient.chat.postMessage({
        channel: SLACK_CHANNEL,
        ...devMsg,
      });
    }

    if (issues.length === 0) {
      console.log('✅ No billing/payment issues found across all Microsoft Ads accounts.');
      const body = {
        success: true,
        message: 'No billing/payment issues found',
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

    // Per-account Slack messages
    for (const [i, issue] of issues.entries()) {
      if (i > 0) await sleep(DELAY_BETWEEN_CALLS_MS);

      const entityId = `account_${issue.accountId}`;
      const entityName = issue.websiteName;
      const ruleId = RULE_ID_MAP[issue.path];

      const { shouldPost } = await muteService.checkAndProcessMute(ruleId, entityId);
      if (!shouldPost) continue;

      const analystTag = CLIENT_ANALYST_TAGS[issue.clientName];
      const slackTag = analystTag
        ? analystTag
        : await buildSlackTags(undefined, issue.siteId);

      const message = buildBillingIssueBlocks({
        clientName: issue.clientName,
        websiteName: issue.websiteName,
        accountId: issue.accountId,
        path: issue.path,
        slackTag,
      });

      const postResult = await slackClient.chat.postMessage({
        channel: SLACK_CHANNEL,
        ...message,
      });

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ruleId,
          entityId,
          entityName,
          SLACK_CHANNEL,
          postResult.ts,
        );
      }
    }

    console.log(`✅ Microsoft Ads billing alert sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Billing alert sent for ${issues.length} account(s)`,
      issues: issues.map(i => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        path: i.path,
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
    console.error('❌ Microsoft Ads billing/payment alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Microsoft Ads billing/payment alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Microsoft Ads billing/payment alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};