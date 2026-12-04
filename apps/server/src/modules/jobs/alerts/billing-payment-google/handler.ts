// apps/server/src/modules/jobs/alerts/billing-payment-google/handler.ts
import { Request, Response } from 'express';
import { GoogleAdsApi } from 'google-ads-api';
import { getSlackClient } from '../../services/slack';
import { muteService } from '../../services/mute';
import { alertRunLogger } from '../../services/alertRunLogger';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import env from '../../../../config/env';
import { buildSlackTags } from '../../services/slack/tags';


const TEST_SLACK_CHANNEL = 'C0AS8GT28C8';
const ALERT_RULE_ID = 'billing_payment_google';
const CRITICAL_SLACK_TAG = '<@U09BANKH6Q7>';
const DELAY_BETWEEN_CALLS_MS = 100;

const CLIENT_ANALYST_TAGS: Record<string, string> = {
  HockeyMonkey: '<@UNFHH9Z89>',
  LacrosseMonkey: '<@UNFHH9Z89>',
  MojoMotoSport: '<@UHP5NA2G0>',
};

const CRITICAL_BILLING_STATUSES = [3];

const BILLING_STATUS_NAMES: Record<number, string> = {
  0: 'UNSPECIFIED',
  1: 'UNKNOWN',
  2: 'PENDING',
  3: 'APPROVED_HELD',
  4: 'APPROVED',
  5: 'CANCELLED',
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

interface BillingIssue {
  accountId: string;
  clientName: string;
  websiteName: string;
  billingStatus: string;
  paymentsAccountName: string | null;
  paymentsProfileId: string | null;
  siteId: string;
}

interface ActiveWebsite {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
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

  return rows.map(row => ({
    google_account_id: row.google_account_id.toString(),
    website_name: row.website_name,
    client_name: row.client_name,
    site_id: row.site_id.toString()
  }));
}

export const billingPaymentGoogleHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] Starting Google Ads billing/payment alert check...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(ALERT_RULE_ID, '/billing-payment-google', 'uat');

  const adsClient = new GoogleAdsApi({
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
  });

  const slackClient = getSlackClient();

  const issues: BillingIssue[] = [];
  const errors: Array<{ accountId: string; error: string }> = [];

  try {
    const websites = await getActiveWebsites();
    console.log(`📊 Found ${websites.length} active websites to check`);

    const accountsToCheck = websites.filter((site, index, self) =>
      index === self.findIndex(s => s.google_account_id === site.google_account_id)
    );

    for (const website of accountsToCheck) {
      await sleep(DELAY_BETWEEN_CALLS_MS);

      try {
        const customer = adsClient.Customer({
          customer_id: website.google_account_id,
          login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/-/g, ''),
          refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
        });

        const [accountRow] = await customer.query(`
          SELECT customer.status FROM customer
        `);

        const accountStatus = accountRow?.customer?.status;
        if (accountStatus !== 2) {
          console.log(`⏭️ Skipping ${website.website_name} (${website.google_account_id}) — account status: ${accountStatus} (not ENABLED)`);
          continue;
        }

        let totalImpressions = 0;
        try {
          const impressionRows = await customer.query(`
            SELECT metrics.impressions
            FROM customer
            WHERE segments.date DURING YESTERDAY
          `);
          totalImpressions = impressionRows.reduce(
            (sum: number, row: any) => sum + Number(row.metrics?.impressions ?? 0),
            0
          );
        } catch (impressionError: any) {
          const msg: string = impressionError?.message ?? '';
          if (!msg.includes('NO_DATA_TO_DISPLAY')) {
            throw impressionError;
          }
        }

        if (totalImpressions > 0) {
          console.log(`⏭️ Skipping ${website.website_name} (${website.google_account_id}) — has impressions in last 2 days, billing is active`);
          continue;
        }

        let billingStatus: number | string = 'UNKNOWN';
        try {
          const billingRows = await customer.query(`
            SELECT
              billing_setup.id,
              billing_setup.status
            FROM billing_setup
            WHERE billing_setup.status IN ('PENDING', 'APPROVED_HELD', 'APPROVED')
          `);

          if (!billingRows || billingRows.length === 0) {
            console.log(`✅ OK: ${website.website_name} (${website.google_account_id}) — no active billing setup rows`);
            continue;
          }

          const approvedHeldRow = billingRows.find((row: any) => row?.billing_setup?.status === 3);
          billingStatus = approvedHeldRow
            ? 3
            : (billingRows[0]?.billing_setup?.status ?? 'UNKNOWN');
        } catch (billingError: any) {
          const msg: string = billingError?.message ?? '';
          if (msg.includes('NO_DATA_TO_DISPLAY')) {
            console.log(`✅ OK: ${website.website_name} (${website.google_account_id}) — no billing setup data`);
            continue;
          } else {
            throw billingError;
          }
        }

        const isCritical = CRITICAL_BILLING_STATUSES.includes(billingStatus as number);
        const billingStatusName = BILLING_STATUS_NAMES[billingStatus as number] ?? String(billingStatus);
        if (!isCritical) {
          console.log(`✅ OK: ${website.website_name} (${website.google_account_id}) — billing status: ${billingStatusName}`);
          continue;
        }

        console.log(`🚨 Billing issue: ${website.website_name} (${website.google_account_id}) — status: ${billingStatusName}`);

        let paymentsAccountName: string | null = null;
        let paymentsProfileId: string | null = null;
        try {
          const paymentsRows: any[] = await customer.query(`
            SELECT
              payments_account.id,
              payments_account.name,
              payments_account.payments_profile_id
            FROM payments_account
          `);

          console.log(`[payments_account] Raw result for ${website.google_account_id}:`, JSON.stringify(paymentsRows, null, 2));

          if (paymentsRows && paymentsRows.length > 0) {
            paymentsAccountName = paymentsRows[0]?.payments_account?.name ?? null;
            paymentsProfileId = paymentsRows[0]?.payments_account?.payments_profile_id ?? null;
          }
        } catch (paymentsError: any) {
          const msg: string = paymentsError?.message ?? '';
          if (!msg.includes('NO_DATA_TO_DISPLAY')) {
            console.error(`❌ payments_account fetch failed for ${website.google_account_id}:`, msg);
          }
        }

       issues.push({
          accountId: website.google_account_id,
          clientName: website.client_name,
          websiteName: website.website_name,
          billingStatus: billingStatusName,
          paymentsAccountName,
          paymentsProfileId,
          siteId: website.site_id,
        });

      } catch (error: any) {
        const errorMessage = error?.message || JSON.stringify(error) || 'Unknown error';
        console.error(`❌ Error checking ${website.website_name} (${website.google_account_id}):`, errorMessage);
        errors.push({ accountId: website.google_account_id, error: errorMessage });
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      await slackClient.chat.postMessage({
        channel: TEST_SLACK_CHANNEL,
        text: `Billing & Payment Check — Google Ads (Dev Run): ${accountsToCheck.length} accounts checked — ${issues.length} issues found`,
        blocks: [
          {
            type: 'header',
            text: {
              type: 'plain_text',
              text: '🔍 Billing & Payment Check — Google Ads (Dev Run)',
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
      console.log('✅ No billing/payment issues found across all accounts.');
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
 
      const paymentsName = issue.paymentsAccountName ?? 'Not available';
      const paymentsProfileId = issue.paymentsProfileId ?? 'Not available';
 
      const postResult = await slackClient.chat.postMessage({
        channel: TEST_SLACK_CHANNEL,
        text: `Billing Issue Detected — ${issue.clientName} (${issue.websiteName})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text:
                `🚨 *Billing Issue Detected — Google Ads*\n\n` +
                `*Client:* ${issue.clientName}\n` +
                `*Website:* ${issue.websiteName}\n` +
                `*Account ID:* ${issue.accountId}\n` +
                `*Billing Status:* ⛔ APPROVED_HELD — payment declined or held\n` +
                `*Payments Account:* ${paymentsName} (Profile ID: ${paymentsProfileId})\n\n` +
                `${slackTag}\n` +
                `> Ads may already be paused. Contact the client immediately and escalate to AM and CSM.`,
            },
          },
        ],
      });
 
      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          TEST_SLACK_CHANNEL,
          postResult.ts
        );
      }
    }

    console.log(`✅ Billing alert sent for ${issues.length} account(s)`);

    const body = {
      success: true,
      message: `Billing alert sent for ${issues.length} account(s)`,
      issues: issues.map(i => ({
        accountId: i.accountId,
        client: i.clientName,
        website: i.websiteName,
        billingStatus: i.billingStatus,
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
    console.error('❌ Billing/payment alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Billing/payment alert job failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Billing/payment alert job failed',
      timestamp: new Date().toISOString(),
    });
  }
};