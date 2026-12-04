// apps/server/src/modules/jobs/alerts/budget-constrained/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';
import { googleAdsService } from './services/google-ads';
import { detectBudgetConstrained } from './services/detection';
import { buildBudgetConstrainedMessage } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';

const ALERT_RULE_ID = 'budget_constrained_campaign';
// #test-channel. Set ALERT_FORCE_TEST_CHANNEL=1 to send every post here instead of the
// client channels — same convention as cpc-spike, elevated-spend and the PMax alerts.
const TEST_CHANNEL = 'C081R7ZJ00Z';

interface AccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
}

interface ReportingTargetRow extends RowDataPacket {
  tier_name: string;
  target: number;
}

async function getActiveGoogleAccounts(): Promise<AccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<AccountRow[]>(`
      SELECT ga.id, w.name, ga.site_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY w.name
    `);
    return rows;
  } finally {
    connection.release();
  }
}

async function getCosTargetsForSite(siteId: number): Promise<Map<string, number>> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<ReportingTargetRow[]>(
      `
      SELECT tier_name, target
      FROM reporting_targets
      WHERE site_id = ?
        AND target IS NOT NULL
    `,
      [siteId],
    );

    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.tier_name, Number(row.target));
    }
    return map;
  } finally {
    connection.release();
  }
}

/**
 * The account's monthly budget as set in Argos (Client Management) for the CURRENT month.
 * Used as the ceiling for the headroom check when Google Ads reports no finite cap —
 * invoiced accounts report INFINITE, which leaves the alert with nothing to check against.
 *
 * Current month only: a stale prior-month budget is not a safe basis for suppressing a real
 * finding. Returns null when nothing is set, and the alert then reports that it could not
 * check headroom. LIMIT 1 because a site can carry duplicate rows for the same month.
 */
async function getArgosMonthlyBudget(siteId: number): Promise<number | null> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `
      SELECT budget_amount
      FROM account_monthly_budgets
      WHERE site_id = ?
        AND channel = 'google'
        AND month = DATE_FORMAT(CURDATE(), '%Y-%m-01')
      LIMIT 1
    `,
      [siteId],
    );

    const amount = rows[0]?.budget_amount;
    if (amount == null) return null;
    const parsed = Number(amount);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } finally {
    connection.release();
  }
}

function getDateRange(): { startDate: string; endDate: string } {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  const start = new Date(yesterday);
  start.setDate(start.getDate() - 29); // 30 days total including yesterday

  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  return { startDate: fmt(start), endDate: fmt(yesterday) };
}

export const budgetConstrainedHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] [BudgetConstrained] Starting...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/budget-constrained',
    'live',
  );

  try {
    const slackClient = getSlackClient();
    const { startDate, endDate } = getDateRange();
    console.log(`[BudgetConstrained] Lookback: ${startDate} → ${endDate}`);

    const accounts = await getActiveGoogleAccounts();
    console.log(`[BudgetConstrained] Found ${accounts.length} active accounts`);

    if (accounts.length === 0) {
      const body = {
        success: true,
        message: 'No active accounts',
        timestamp: new Date().toISOString(),
      };
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: body,
        accountsChecked: 0,
        issuesFound: 0,
        errorsCount: 0,
      });
      return res.status(200).json(body);
    }

    const results: object[] = [];
    // Deduplicate by Google Ads account ID — the same account can be linked to
    // multiple websites in google_accounts, which would fire duplicate alerts.
    const seenAccountIds = new Set<string>();

    for (const account of accounts) {
      const accountId = account.id;
      const accountName = account.name;
      const entityId = `account_${accountId}_budget_constrained`;
      const entityName = `${accountName} (${accountId})`;

      if (seenAccountIds.has(accountId)) {
        console.log(
          `[BudgetConstrained] Skipping duplicate account ID ${accountId} (${accountName})`,
        );
        continue;
      }
      seenAccountIds.add(accountId);

      console.log(`[BudgetConstrained] Processing: ${accountName} (${accountId})`);

      const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!muteResult.shouldPost) {
        console.log(`[BudgetConstrained] Muted (${muteResult.reason}): ${accountName}`);
        results.push({ accountId, accountName, action: 'skipped', reason: muteResult.reason });
        continue;
      }

      const [campaigns, cosTargets, accountBudgetInfo, argosMonthlyBudget] = await Promise.all([
        googleAdsService.getCampaignIsData(accountId, startDate, endDate),
        getCosTargetsForSite(account.site_id),
        googleAdsService.getAccountBudgetInfo(accountId),
        getArgosMonthlyBudget(account.site_id),
      ]);

      if (campaigns.size === 0) {
        console.log(`[BudgetConstrained] No campaign data for ${accountName}, skipping`);
        continue;
      }

      const detection = detectBudgetConstrained(
        accountId,
        accountName,
        campaigns,
        cosTargets,
        accountBudgetInfo.hasAccountBudget,
        accountBudgetInfo.monthlyLimitDollars,
        argosMonthlyBudget,
      );

      if (detection.flaggedCampaigns.length === 0) {
        console.log(`[BudgetConstrained] No issues for ${accountName}`);
        continue;
      }

      console.log(
        `[BudgetConstrained] ${detection.flaggedCampaigns.length} campaigns flagged for ${accountName}`,
      );

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(account.site_id);
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[BudgetConstrained] No Slack channel configured for ${accountName} (site_id=${account.site_id}), skipping`,
        );
        continue;
      }

      const message = buildBudgetConstrainedMessage(detection, slackChannelId, slackTags);
      const postResult = await slackClient.chat.postMessage(message as any);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );

        console.log(`[BudgetConstrained] ✅ Posted: ${entityName}, ts: ${postResult.ts}`);
        results.push({
          accountId,
          accountName,
          action: 'posted',
          flaggedCount: detection.flaggedCampaigns.length,
        });
      } else {
        console.error(`[BudgetConstrained] ❌ Slack post failed for ${entityName}`);
        results.push({ accountId, accountName, action: 'failed', reason: 'slack_post_failed' });
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      const firstAccount = accounts[0];
      const devRouting = firstAccount ? await getSlackRouting(firstAccount.site_id) : null;

      // getSlackRouting only blanks tags under ALERT_FORCE_TEST_CHANNEL, it still returns the
      // client's channel — so this confirmation has to pick the test channel itself.
      const devChannel =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : devRouting?.slackChannelId;

      if (devChannel) {
        const posted = (results as any[]).filter((r) => r.action === 'posted').length;
        await slackClient.chat.postMessage({
          channel: devChannel,
          text: `Budget Constrained Check (Dev Run): ${accounts.length} accounts checked — ${posted} alerts posted`,
          blocks: [
            {
              type: 'header',
              text: {
                type: 'plain_text',
                text: '🔍 Budget Constrained Check (Dev Run)',
                emoji: true,
              },
            },
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text:
                  `*Timestamp:* ${new Date().toISOString()}\n` +
                  `*Result:* ${accounts.length} accounts checked — ${posted} alerts posted`,
              },
            },
          ],
        });
      } else {
        console.warn(
          '[BudgetConstrained] Dev run: no Slack channel configured for first account, skipping dev message',
        );
      }
    }

    console.log(`[BudgetConstrained] ✅ Done.`);
    const body = { success: true, results, timestamp: new Date().toISOString() };
    const posted = (results as any[]).filter((r) => r.action === 'posted').length;
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accounts.length,
      issuesFound: posted,
      errorsCount: (results as any[]).filter((r) => r.action === 'failed').length,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('[BudgetConstrained] ❌ Fatal error:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Handler failed',
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: error.message || 'Handler failed',
      timestamp: new Date().toISOString(),
    });
  }
};
