// apps/server/src/modules/jobs/alerts/impressions-dropped-to-zero/handler.ts
import { Request, Response } from 'express';
import { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../../config/database';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { buildSlackTags } from '../../services/slack/tags';
import { isJobEnabled, logJobExecution } from '../../utils';
import { alertRunLogger } from '../../services/alertRunLogger';
import { zeroImpressionsGoogleAdsService, LabelDiagnostics } from './services/google-ads';
import { detectZeroImpressions } from './services/detection';
import { buildZeroImpressionsMessage } from './services/slack-formatting';

const SLACK_CHANNEL = 'C0AS8GT28C8';
const SLACK_TAG = '<@U095XA1B17T>';
const ALERT_RULE_ID = 'alert_dropped_to_zero';
const WEAVER_CLIENT_ID = '1389';

interface AccountRow extends RowDataPacket {
  google_account_id: string;
  website_name: string;
  client_name: string;
  site_id: string;
  client_id: string;
}

interface ActiveAccount {
  google_account_id: string;
  account_name: string;
  site_id: string;
  client_id: string;
  all_site_ids?: string[];
}

async function getActiveAccounts(): Promise<ActiveAccount[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<AccountRow[]>(`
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
      ORDER BY w.name
    `);

    const weaverMap = new Map<string, ActiveAccount>();
    const nonWeaver: ActiveAccount[] = [];

    for (const row of rows) {
      const accountId = String(row.google_account_id).replace(/-/g, '');
      if (String(row.client_id) === WEAVER_CLIENT_ID) {
        if (!weaverMap.has(accountId)) {
          weaverMap.set(accountId, {
            google_account_id: accountId,
            account_name: row.website_name,
            site_id: String(row.site_id),
            client_id: String(row.client_id),
            all_site_ids: [String(row.site_id)],
          });
        } else {
          weaverMap.get(accountId)!.all_site_ids!.push(String(row.site_id));
        }
      } else {
        nonWeaver.push({
          google_account_id: accountId,
          account_name: row.website_name,
          site_id: String(row.site_id),
          client_id: String(row.client_id),
        });
      }
    }

    return [...Array.from(weaverMap.values()), ...nonWeaver];
  } finally {
    connection.release();
  }
}

export const droppedToZeroHandler = async (req: Request, res: Response) => {
  console.log(`[${new Date().toISOString()}] [ZeroImpressions] Starting...`);
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/alert-dropped-to-zero',
    'uat',
  );

  const enabled = await isJobEnabled(3);
  if (!enabled) {
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: { message: 'Job is disabled' },
      accountsChecked: 0,
      issuesFound: 0,
      errorsCount: 0,
    });
    return res.status(200).json({ message: 'Job is disabled' });
  }

  await logJobExecution('alert_dropped_to_zero');

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();
    console.log(`[ZeroImpressions] Found ${accounts.length} active accounts`);

    if (accounts.length === 0) {
      await alertRunLogger.complete(runId, logStart, {
        success: true,
        summary: { message: 'No active accounts' },
        accountsChecked: 0,
        issuesFound: 0,
        errorsCount: 0,
      });
      return res.status(200).json({
        success: true,
        message: 'No active accounts',
        timestamp: new Date().toISOString(),
      });
    }

    const results: object[] = [];
    let postedCount = 0;
    let errorCount = 0;

    for (const account of accounts) {
      const accountId = account.google_account_id;
      const accountName = account.account_name;

      try {
        const isWeaver = account.client_id === WEAVER_CLIENT_ID;
        const siteIds = isWeaver ? account.all_site_ids : undefined;

        const timeZone = await zeroImpressionsGoogleAdsService.getAccountTimeZone(accountId);
        const {
          labels: labelResults,
          checkedHour,
          profiles,
          budgets,
        } = await zeroImpressionsGoogleAdsService.getLabelImpressions(accountId, timeZone, siteIds);

        if (labelResults.size === 0) {
          console.log(`[ZeroImpressions] No label groups for ${accountName}, skipping`);
          continue;
        }

        const detection = detectZeroImpressions(
          accountId,
          accountName,
          labelResults,
          checkedHour,
          profiles,
          budgets,
        );

        if (detection.flaggedGroups.length === 0) {
          console.log(`[ZeroImpressions] No issues for ${accountName}`);
          continue;
        }

        console.log(
          `[ZeroImpressions] ${detection.flaggedGroups.length} group(s) flagged for ${accountName}`,
        );

        // Per-label-group mute check — only post unmuted groups
        const unmutedGroups: typeof detection.flaggedGroups = [];
        for (const group of detection.flaggedGroups) {
          const entityId = `${accountId}_label_${group.label}`;
          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);
          if (muteResult.shouldPost) {
            unmutedGroups.push(group);
          } else {
            console.log(
              `[ZeroImpressions] Muted (${muteResult.reason}): ${accountName} — ${group.label}`,
            );
          }
        }

        if (unmutedGroups.length === 0) {
          results.push({ accountId, accountName, action: 'skipped', reason: 'all_muted' });
          continue;
        }

        // Fetch diagnostics only for unmuted groups
        const diagnosticsMap = new Map<string, LabelDiagnostics>();
        for (const group of unmutedGroups) {
          try {
            const diag = await zeroImpressionsGoogleAdsService.getLabelDiagnostics(
              accountId,
              group.label,
              group.campaigns,
              timeZone,
            );
            diagnosticsMap.set(group.label, diag);
          } catch (err: any) {
            console.error(
              `[ZeroImpressions] Diagnostics failed for ${accountName}/${group.label}: ${err.message}`,
            );
          }
        }

        // Display date for the same now-2h window the service measured. The hour itself now
        // comes back from getLabelImpressions, so the two can no longer drift apart.
        const twoHoursAgoUTC = new Date(Date.now() - 2 * 60 * 60 * 1000);
        const checkedDate = twoHoursAgoUTC.toLocaleDateString('en-CA', { timeZone });

        const siteIdForTag = unmutedGroups[0]?.siteId ?? account.site_id;
        // When SLACK_TAG_OVERRIDE is set (test mode), skip dynamic analyst lookup
        const slackTag = process.env.SLACK_TAG_OVERRIDE
          ? SLACK_TAG
          : await buildSlackTags(SLACK_TAG, siteIdForTag);

        const partialDetection = { ...detection, flaggedGroups: unmutedGroups };
        const message = buildZeroImpressionsMessage(
          partialDetection,
          diagnosticsMap,
          timeZone,
          checkedHour,
          checkedDate,
          SLACK_CHANNEL,
          slackTag,
        );

        const postResult = await slackClient.chat.postMessage(message as any);

        if (postResult.ok && postResult.ts) {
          for (const group of unmutedGroups) {
            const entityId = `${accountId}_label_${group.label}`;
            const entityName = `${accountName} — ${group.label}`;
            await muteService.upsertAlertRecord(
              ALERT_RULE_ID,
              entityId,
              entityName,
              SLACK_CHANNEL,
              postResult.ts,
            );
          }
          console.log(`[ZeroImpressions] ✅ Posted: ${accountName}, ts: ${postResult.ts}`);
          results.push({
            accountId,
            accountName,
            action: 'posted',
            flaggedCount: unmutedGroups.length,
          });
          postedCount += unmutedGroups.length;
        } else {
          console.error(`[ZeroImpressions] ❌ Slack post failed for ${accountName}`);
          results.push({ accountId, accountName, action: 'failed', reason: 'slack_post_failed' });
        }
      } catch (err: any) {
        console.error(`[ZeroImpressions] ❌ Error for ${accountName}: ${err.message}`);
        results.push({ accountId, accountName, action: 'error', reason: err.message });
        errorCount++;
      }
    }

    console.log(`[ZeroImpressions] ✅ Done.`);
    const body = { success: true, results, timestamp: new Date().toISOString() };
    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary: body,
      accountsChecked: accounts.length,
      issuesFound: postedCount,
      errorsCount: errorCount,
    });
    return res.status(200).json(body);
  } catch (error: any) {
    console.error('[ZeroImpressions] ❌ Fatal error:', error);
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
