// apps/server/src/modules/jobs/alerts/high-spend-risk-nonbrand/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { getSlackRouting } from '../../services/slack/routing';
import { googleAdsService } from './services/google-ads';
import { detectHighSpendRisk } from './services/detection';
import { buildHighSpendRiskMessage } from './services/slack-formatting';
import { alertRunLogger } from '../../services/alertRunLogger';

// #test-channel — manual verification only. ALERT_FORCE_TEST_CHANNEL=1 sends every post here
// instead of the client's channel, so a local run never reaches a client.
const TEST_CHANNEL = 'C081R7ZJ00Z';
const ALERT_RULE_ID = 'high_spend_risk_nonbrand';

interface AccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
}

interface ReportingTargetRow extends RowDataPacket {
  tier_name: string;
  target: number;
  site_id: number;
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

function getDateRange(): { startDate: string; endDate: string } {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  const start = new Date(yesterday);
  start.setDate(start.getDate() - 27); // 28 days total including yesterday

  const fmt = (d: Date) => d.toISOString().split('T')[0]!;
  return { startDate: fmt(start), endDate: fmt(yesterday) };
}

export const highSpendRiskNonBrandHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] [HighSpendRisk] Starting...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/high-spend-risk-nonbrand',
    'live',
  );

  try {
    const slackClient = getSlackClient();
    const { startDate, endDate } = getDateRange();
    console.log(`[HighSpendRisk] Lookback: ${startDate} → ${endDate}`);

    const accounts = await getActiveGoogleAccounts();
    console.log(`[HighSpendRisk] Found ${accounts.length} active accounts`);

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

    for (const account of accounts) {
      const accountId = account.id;
      const accountName = account.name;
      const entityId = `account_${accountId}_high_spend_nonbrand`;
      const entityName = `${accountName} (${accountId})`;

      console.log(`[HighSpendRisk] Processing: ${accountName} (${accountId})`);

      const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

      if (!muteResult.shouldPost) {
        console.log(`[HighSpendRisk] Muted (${muteResult.reason}): ${accountName}`);
        results.push({ accountId, accountName, action: 'skipped', reason: muteResult.reason });
        continue;
      }

      const [campaigns, cosTargets] = await Promise.all([
        googleAdsService.getNonBrandCampaignSpend(accountId, startDate, endDate),
        getCosTargetsForSite(account.site_id),
      ]);

      if (campaigns.size === 0) {
        console.log(`[HighSpendRisk] No campaign data for ${accountName}, skipping`);
        continue;
      }

      const detection = detectHighSpendRisk(accountId, accountName, campaigns, cosTargets);

      if (detection.flaggedCampaigns.length === 0) {
        console.log(`[HighSpendRisk] No issues for ${accountName}`);
        continue;
      }

      console.log(
        `[HighSpendRisk] ${detection.flaggedCampaigns.length} campaigns flagged for ${accountName}`,
      );

      const { slackChannelId: routedChannel, slackTags } = await getSlackRouting(account.site_id);
      // A local run must never reach a client: the flag redirects delivery to #test-channel.
      // getSlackRouting itself only blanks the tags, it still returns the client's channel.
      const slackChannelId =
        process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL : routedChannel;

      if (!slackChannelId) {
        console.warn(
          `[HighSpendRisk] No Slack channel configured for ${accountName} (site_id=${account.site_id}), skipping`,
        );
        continue;
      }

      const message = buildHighSpendRiskMessage(detection, slackChannelId, slackTags);
      const postResult = await slackClient.chat.postMessage(message as any);

      if (postResult.ok && postResult.ts) {
        await muteService.upsertAlertRecord(
          ALERT_RULE_ID,
          entityId,
          entityName,
          slackChannelId,
          postResult.ts,
        );

        console.log(`[HighSpendRisk] ✅ Posted: ${entityName}, ts: ${postResult.ts}`);
        results.push({
          accountId,
          accountName,
          action: 'posted',
          flaggedCount: detection.flaggedCampaigns.length,
        });
      } else {
        console.error(`[HighSpendRisk] ❌ Slack post failed for ${entityName}`);
        results.push({ accountId, accountName, action: 'failed', reason: 'slack_post_failed' });
      }
    }

    console.log(`[HighSpendRisk] ✅ Done.`);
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
    console.error('[HighSpendRisk] ❌ Fatal error:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: error.message || 'Handler failed',
      errorsCount: 1,
    });
    return res
      .status(500)
      .json({
        success: false,
        error: error.message || 'Handler failed',
        timestamp: new Date().toISOString(),
      });
  }
};
