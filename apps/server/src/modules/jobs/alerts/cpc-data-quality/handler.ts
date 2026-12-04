// apps/server/src/modules/jobs/alerts/cpc-data-quality/handler.ts
import { Request, Response } from 'express';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { muteService } from '../../services/mute';
import { getSlackClient } from '../../services/slack';
import { googleAdsDataQualityService } from './services/google-ads';
import { getDataQualityFlags } from './services/detection';
import { buildDataQualityBlocks } from './services/slack-formatting';
import { getSlackRouting } from '../../services/slack/routing';
import { alertRunLogger } from '../../services/alertRunLogger';
import type { SynthesisAlertResultRow } from '@argos/types';

const ALERT_RULE_ID = 'weekly_cpc_data_quality_v1';

// #test-channel is for manual test fires only — an alert lands here solely when someone
// runs it with ALERT_FORCE_TEST_CHANNEL=1, and nobody is tagged there.
const TEST_CHANNEL_ID = 'C081R7ZJ00Z';
// #_alerts_uat — where this alert's weekly scheduled run belongs while under validation,
// alongside the other UAT alerts, with the assigned analyst tagged.
const UAT_CHANNEL_ID = 'C0AS8GT28C8';

const fmt = (d: Date) => d.toISOString().split('T')[0]!;

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

interface AccountConfig {
  google_account_id: string;
  master_client_name: string;
  site_id: string;
}

async function getActiveAccounts(): Promise<AccountConfig[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(`
      SELECT ga.id AS google_account_id, w.name AS master_client_name, ga.site_id
      FROM google_accounts ga
      JOIN websites w ON w.id = ga.site_id
      WHERE ga.start_date IS NOT NULL
        AND ga.end_date IS NULL
      ORDER BY w.name
    `);
    return rows.map((row) => ({
      google_account_id: String(row.google_account_id),
      master_client_name: row.master_client_name || 'Unknown Client',
      site_id: String(row.site_id),
    }));
  } finally {
    connection.release();
  }
}

export const cpcDataQualityHandler = async (req: Request, res: Response) => {
  const { runId, startTime: logStart } = await alertRunLogger.start(
    ALERT_RULE_ID,
    '/weekly-cpc-data-quality-v1',
    'live',
  );
  console.log('🚀 Starting CPC Data Quality Alert job...');
  const startTime = Date.now();

  try {
    const slackClient = getSlackClient();
    const accounts = await getActiveAccounts();

    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 1);

    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 36);

    console.log(`📋 Checking ${accounts.length} accounts for data quality issues...`);

    let accountsChecked = 0;
    let accountsWithIssues = 0;
    let totalIssues = 0;
    const errors: Array<{ accountId: string; error: string }> = [];
    const accountResults: Array<{
      accountId: string;
      client: string;
      status: string;
      campaignsChecked: number;
      issuesFound: number;
    }> = [];
    const results: SynthesisAlertResultRow[] = [];

    const seenAccountIds = new Set<string>();
    for (const account of accounts) {
      if (!account.google_account_id) continue;
      if (seenAccountIds.has(account.google_account_id)) continue;
      seenAccountIds.add(account.google_account_id);

      try {
        // getSlackRouting supplies the assigned analyst tag; it returns none when the run is
        // forced to #test-channel, so a manual test fire tags nobody.
        const { slackTags } = await getSlackRouting(account.site_id);
        const slackChannelId =
          process.env.ALERT_FORCE_TEST_CHANNEL === '1' ? TEST_CHANNEL_ID : UAT_CHANNEL_ID;

        if (!slackChannelId) {
          console.warn(
            `[CpcDataQuality] No Slack channel configured for ${account.master_client_name} (site_id=${account.site_id}), skipping`,
          );
          accountsChecked++;
          continue;
        }

        console.log(
          `🔍 Checking data quality for ${account.master_client_name} (${account.google_account_id})...`,
        );

        const campaignMap = await googleAdsDataQualityService.getCampaignDailyData(
          account.google_account_id,
          fmt(startDate),
          fmt(endDate),
        );

        if (campaignMap.size === 0) {
          console.log(`ℹ️ No eligible campaigns found for ${account.master_client_name}`);
          accountResults.push({
            accountId: account.google_account_id,
            client: account.master_client_name,
            status: 'no_campaigns',
            campaignsChecked: 0,
            issuesFound: 0,
          });
          accountsChecked++;
          continue;
        }

        const flags = getDataQualityFlags(campaignMap);

        console.log(
          `📊 ${account.master_client_name}: ${campaignMap.size} campaigns checked, ${flags.length} data quality flags`,
        );

        accountResults.push({
          accountId: account.google_account_id,
          client: account.master_client_name,
          status: flags.length > 0 ? 'issues_found' : 'ok',
          campaignsChecked: campaignMap.size,
          issuesFound: flags.length,
        });

        if (flags.length > 0) {
          const entityId = `site_${account.site_id}_cpc_data_quality`;
          const entityName = `${account.master_client_name} — CPC data quality flags`;

          const muteResult = await muteService.checkAndProcessMute(ALERT_RULE_ID, entityId);

          results.push({
            site_id: Number(account.site_id),
            website_name: account.master_client_name,
            entity_id: entityId,
            severity: 'warning',
            muted: !muteResult.shouldPost,
            extra: {
              flag_count: flags.length,
              flags: flags.join(' | ').slice(0, 2000),
            },
          });

          if (muteResult.shouldPost) {
            const blocks = buildDataQualityBlocks(account.master_client_name, flags, slackTags);

            const postResult = await slackClient.chat.postMessage({
              channel: slackChannelId,
              text: `CPC Data Quality — ${account.master_client_name}`,
              blocks,
            });

            if (postResult.ok && postResult.ts) {
              await muteService.upsertAlertRecord(
                ALERT_RULE_ID,
                entityId,
                entityName,
                slackChannelId,
                postResult.ts,
              );
            } else {
              console.error(`[CpcDataQuality] ❌ Failed to post alert for ${entityName}`);
            }
          } else {
            console.log(`[CpcDataQuality] Skipped (muted): ${entityId} — ${muteResult.reason}`);
          }

          accountsWithIssues++;
          totalIssues += flags.length;
        }

        accountsChecked++;
      } catch (e: unknown) {
        console.error(
          `❌ CPC data quality check failed for ${account.master_client_name}:`,
          errorMessage(e),
        );
        errors.push({
          accountId: account.google_account_id,
          error: errorMessage(e),
        });
        accountResults.push({
          accountId: account.google_account_id,
          client: account.master_client_name,
          status: 'error',
          campaignsChecked: 0,
          issuesFound: 0,
        });
        accountsChecked++;
      }
    }

    const summary = {
      success: true,
      accounts_checked: accountsChecked,
      accounts_with_issues: accountsWithIssues,
      total_issues_found: totalIssues,
      accounts: accountResults,
      results,
      data_window: `${fmt(startDate)} → ${fmt(endDate)} (37 days)`,
      execution_time_ms: Date.now() - startTime,
      errors: errors.length > 0 ? errors : undefined,
      timestamp: new Date().toISOString(),
    };

    await alertRunLogger.complete(runId, logStart, {
      success: true,
      summary,
      accountsChecked,
      issuesFound: totalIssues,
      errorsCount: errors.length,
    });

    console.log(
      `✅ CPC Data Quality job done: ${accountsChecked} checked, ${accountsWithIssues} with flags, ${totalIssues} total`,
    );
    return res.json(summary);
  } catch (error: unknown) {
    console.error('❌ CPC Data Quality Alert job failed:', error);
    await alertRunLogger.complete(runId, logStart, {
      success: false,
      errorMessage: errorMessage(error),
      errorsCount: 1,
    });
    return res.status(500).json({
      success: false,
      error: errorMessage(error),
      execution_time_ms: Date.now() - startTime,
      timestamp: new Date().toISOString(),
    });
  }
};
