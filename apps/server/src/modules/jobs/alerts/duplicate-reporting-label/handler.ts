// apps/server/src/modules/jobs/alerts/duplicate-reporting-label/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { buildSlackTags } from '../../services/slack/tags';
import { alertRunLogger } from '../../services/alertRunLogger';
import { getCampaignsWithReportingLabels as getGoogleCampaigns } from './services/google-ads';
import { getCampaignsWithReportingLabels as getMicrosoftCampaigns } from './services/microsoft-ads';
import { detectDuplicateReportingLabels } from './services/detection';
import { buildDuplicateReportingLabelMessage } from './services/slack-formatting';

const SLACK_CHANNEL = 'C0AS8GT28C8';
const ALERT_RULE_ID = 'duplicate_reporting_label';

interface GoogleAccountRow extends RowDataPacket {
  id: string;
  name: string;
  site_id: number;
}

interface MicrosoftAccountRow extends RowDataPacket {
  bing_account_id: string;
  website_name: string;
  site_id: number;
}

async function getActiveGoogleAccounts(): Promise<GoogleAccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<GoogleAccountRow[]>(`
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

async function getActiveMicrosoftAccounts(): Promise<MicrosoftAccountRow[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<MicrosoftAccountRow[]>(`
      SELECT
        b.id AS bing_account_id,
        w.name AS website_name,
        w.id AS site_id
      FROM bing_accounts b
      JOIN websites w ON b.site_id = w.id
      JOIN clients c ON w.client_id = c.id
      JOIN google_accounts ga ON ga.site_id = w.id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
        AND c.status = 'Active'
        AND b.id IS NOT NULL
      ORDER BY w.name
    `);
    return rows;
  } finally {
    connection.release();
  }
}

export const duplicateReportingLabelHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] [DuplicateReportingLabel] Starting...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/duplicate-reporting-label',
    'uat',
  );

  const results: object[] = [];
  let errorsCount = 0;
  const seenGoogleIds = new Set<string>();
  const seenMsIds = new Set<string>();

  try {
    const slackClient = getSlackClient();

    // --- Google Ads ---
    const googleAccounts = await getActiveGoogleAccounts();
    console.log(
      `[DuplicateReportingLabel] Found ${googleAccounts.length} active Google accounts`,
    );

    for (const account of googleAccounts) {
      const accountId = account.id;
      const accountName = account.name;

      if (seenGoogleIds.has(accountId)) continue;
      seenGoogleIds.add(accountId);

      const entityId = `google_${accountId}_duplicate_reporting_label`;

      try {
        const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
        if (!muteResult.shouldPost) {
          console.log(
            `[DuplicateReportingLabel] Muted (${muteResult.reason}): ${accountName}`,
          );
          results.push({
            platform: 'google',
            accountId,
            accountName,
            action: 'skipped',
            reason: muteResult.reason,
          });
          continue;
        }

        const campaigns = await getGoogleCampaigns(accountId);
        const flagged = detectDuplicateReportingLabels(campaigns);

        if (flagged.length === 0) {
          console.log(`[DuplicateReportingLabel] No issues for Google: ${accountName}`);
          continue;
        }

        console.log(
          `[DuplicateReportingLabel] ${flagged.length} campaigns flagged for Google: ${accountName}`,
        );

        const googleSlackTag = await buildSlackTags(undefined, account.site_id);
        const message = buildDuplicateReportingLabelMessage(
          accountName,
          accountId,
          'Google Ads',
          flagged,
          SLACK_CHANNEL,
          googleSlackTag,
        );
        const postResult = await slackClient.chat.postMessage(message as any);

        if (postResult.ok && postResult.ts) {
          await muteService.upsertAlertRecord(
            ALERT_RULE_ID,
            entityId,
            `${accountName} (${accountId})`,
            SLACK_CHANNEL,
            postResult.ts,
          );
          results.push({
            platform: 'google',
            accountId,
            accountName,
            action: 'posted',
            flaggedCount: flagged.length,
          });
        } else {
          results.push({
            platform: 'google',
            accountId,
            accountName,
            action: 'failed',
            reason: 'slack_post_failed',
          });
          errorsCount++;
        }
      } catch (err: any) {
        console.error(
          `[DuplicateReportingLabel] Error for Google account ${accountId}:`,
          err.message,
        );
        results.push({
          platform: 'google',
          accountId,
          accountName,
          action: 'error',
          reason: err.message,
        });
        errorsCount++;
      }
    }

    // --- Microsoft Ads ---
    const msAccounts = await getActiveMicrosoftAccounts();
    console.log(
      `[DuplicateReportingLabel] Found ${msAccounts.length} active Microsoft accounts`,
    );

    for (const account of msAccounts) {
      const accountId = String(account.bing_account_id).replace(/-/g, '');
      const accountName = account.website_name;

      if (seenMsIds.has(accountId)) continue;
      seenMsIds.add(accountId);

      const entityId = `microsoft_${accountId}_duplicate_reporting_label`;

      try {
        const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
        if (!muteResult.shouldPost) {
          console.log(
            `[DuplicateReportingLabel] Muted (${muteResult.reason}): ${accountName}`,
          );
          results.push({
            platform: 'microsoft',
            accountId,
            accountName,
            action: 'skipped',
            reason: muteResult.reason,
          });
          continue;
        }

        const campaigns = await getMicrosoftCampaigns(accountId);
        const flagged = detectDuplicateReportingLabels(campaigns);

        if (flagged.length === 0) {
          console.log(`[DuplicateReportingLabel] No issues for Microsoft: ${accountName}`);
          continue;
        }

        console.log(
          `[DuplicateReportingLabel] ${flagged.length} campaigns flagged for Microsoft: ${accountName}`,
        );

        const msSlackTag = await buildSlackTags(undefined, account.site_id);
        const message = buildDuplicateReportingLabelMessage(
          accountName,
          accountId,
          'Microsoft Ads',
          flagged,
          SLACK_CHANNEL,
          msSlackTag,
        );
        const postResult = await slackClient.chat.postMessage(message as any);

        if (postResult.ok && postResult.ts) {
          await muteService.upsertAlertRecord(
            ALERT_RULE_ID,
            entityId,
            `${accountName} (${accountId})`,
            SLACK_CHANNEL,
            postResult.ts,
          );
          results.push({
            platform: 'microsoft',
            accountId,
            accountName,
            action: 'posted',
            flaggedCount: flagged.length,
          });
        } else {
          results.push({
            platform: 'microsoft',
            accountId,
            accountName,
            action: 'failed',
            reason: 'slack_post_failed',
          });
          errorsCount++;
        }
      } catch (err: any) {
        console.error(
          `[DuplicateReportingLabel] Error for Microsoft account ${accountId}:`,
          err.message,
        );
        results.push({
          platform: 'microsoft',
          accountId,
          accountName,
          action: 'error',
          reason: err.message,
        });
        errorsCount++;
      }
    }

    const body = { success: true, results, timestamp: new Date().toISOString() };
    const posted = (results as any[]).filter(r => r.action === 'posted').length;
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: seenGoogleIds.size + seenMsIds.size,
      issuesFound: posted,
      errorsCount,
    });

    console.log(`[DuplicateReportingLabel] ✅ Done.`);
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('[DuplicateReportingLabel] ❌ Fatal error:', error);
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
