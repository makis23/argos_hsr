// apps/server/src/jobs/handlers/daily_cos_v3.ts
import { Request, Response } from 'express';
import { GoogleAdsApi } from 'google-ads-api';
import axios from 'axios';
import path from 'path';
import env from '../../config/env';
import { logJobExecution } from '../utils/jobLogger';
import { getJobs, isJobEnabled } from '../utils/jobUtils';
import { 
  getMasterConfiguration,
  getAllReportingTargetsFromDB,
  processAccountWithDiscoveredLabels,
  ProcessResult,
  AccountConfig,
  PerformanceData
} from '../utils/dailyCosV3Utils';
import { decodeRollback } from '../../utils/rollBackDaysConvertor';

// Configuration  
export const CONFIG = {
  // Script behavior
  isLive: true, // true in production
  testAccounts: ['630-175-4826','763-037-4439','834-902-1709'], // Test account IDs (MonkeySports or other test accounts)
  scriptName: 'Rolling COS Alerts NEW CPS',

  // COS threshold configurations
  lowLimit: 0.9, // Lower threshold for green status (90% of target)
  highLimit: 1, // Upper bound before COS becomes "orange" (risky) (100% of target)
  redLimit: 1.2, // Upper bound before COS becomes "red" (critical) (120% of target)

  // Lookback period configuration
  // lookbackDays: 30, // Number of days to look back for performance data

  // Testing configuration
  pretendToBeLive: false, // Test mode flag - when true, uses live URLs but test accounts

  // Google Ads API credentials (from environment)
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''), // Remove hyphens
  },

  // Slack configuration
  slackTestUrl: env.SLACK_JOBS_TEST_WEBHOOK_URL,

};

/**
 * Main job handler function.
 */
export async function dailyCosV3Handler(req: Request, res: Response): Promise<Response> {
  console.log(`🚀 Starting ${CONFIG.scriptName} job...`);

  // Extract start_date and end_date from jobs table (job id 7)
  const {roll_back_days} = await getJobs(7);
  const {startDate, endDate} = decodeRollback(roll_back_days);

  if (!startDate || !endDate) {
    return res.status(400).json({ success: false, error: 'Start date or end date not set for job 7' });
  }

  // Calculate lookbackDays as the number of days between startDate and endDate (inclusive)
  const start = new Date(startDate);
  const end = new Date(endDate);
  const lookbackDays = Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;

  const status = await isJobEnabled(7);

  if (!status) {
    return res.status(200).json({ message: 'Job is disabled' });
  }

  const startTime = Date.now();

  // Log job execution
  const jobLogId = await logJobExecution('daily_cos_v3');

  try {
    // Validate Google Ads configuration
    if (!CONFIG.googleAds.developer_token || !CONFIG.googleAds.client_id || !CONFIG.googleAds.client_secret) {
      throw new Error('Missing required Google Ads API credentials');
    }

    // Build master configuration from database
    const masterConfig = await getMasterConfiguration();

    // Get all reporting targets from database
    const allDbTargets = await getAllReportingTargetsFromDB();
    console.log(`📊 Found ${allDbTargets.length} total reporting targets in database`);

    // Initialize Google Ads client
    const adsClient = new GoogleAdsApi({
      client_id: CONFIG.googleAds.client_id!,
      client_secret: CONFIG.googleAds.client_secret!,
      developer_token: CONFIG.googleAds.developer_token!,
    });

    // Determine which accounts to process
    let accountIdsToProcess: string[];
    if (!CONFIG.isLive || CONFIG.pretendToBeLive) {
      accountIdsToProcess = CONFIG.testAccounts.map(id => id.replace(/-/g, ''));
      console.log(`🧪 ${CONFIG.pretendToBeLive ? 'PretendToBeLive' : 'Test'} mode - Using test accounts`);
    } else {
      accountIdsToProcess = Object.keys(masterConfig);
      console.log('🚀 Live mode - Processing all configured accounts');
    }

    console.log(`Found ${accountIdsToProcess.length} accounts to process.`);

    if (accountIdsToProcess.length === 0) {
      const message = 'No accounts found to process';
      console.log(message);
      return res.json({
        success: true,
        message,
        accounts_processed: 0,
        execution_time_ms: Date.now() - startTime,
        timestamp: new Date().toISOString()
      });
    }

    // Filter accounts to only those that have configuration
    const configuredAccountIds = accountIdsToProcess.filter(id => masterConfig[id]);
    // const configuredAccountIds = ["4247630085", "9744442392", "5482352429"]; // For testing specific accounts

    // The Slack webhook and the Microsoft account belong to the website, but this loop runs
    // once per Google Ads account. A site holding several Google accounts therefore sent the
    // same Microsoft figures once per account. One account per site owns that report.
    const isGoogleExpired = (config: AccountConfig): boolean =>
      !!config.google_end_date && new Date(config.google_end_date) < new Date();

    const bingOwnerBySite = new Map<string, string>();
    for (const accountId of [...configuredAccountIds].sort()) {
      const config = masterConfig[accountId]!;
      const siteId = String(config.site_id);
      const incumbent = bingOwnerBySite.get(siteId);
      // Prefer an account that is still running. A site whose Google work has ended can still
      // have a live Microsoft account, so an ended account owns the report only as a fallback.
      if (!incumbent || (isGoogleExpired(masterConfig[incumbent]!) && !isGoogleExpired(config))) {
        bingOwnerBySite.set(siteId, accountId);
      }
    }

    // An account whose Google end date has passed has no Google section left to report, so the
    // only thing it still contributes is its site's Microsoft report. Unless it owns that one,
    // it has nothing to send and processing it only repeats another account's message.
    const validAccountIds = configuredAccountIds.filter(accountId => {
      const config = masterConfig[accountId]!;
      if (!isGoogleExpired(config)) return true;
      if (bingOwnerBySite.get(String(config.site_id)) === accountId) return true;
      console.log(
        `⏭️ Skipping account ${accountId} (${config.master_client_name}) — Google ended ${config.google_end_date} and another account reports this site's Microsoft data`,
      );
      return false;
    });

    if (validAccountIds.length === 0) {
      const message = 'No configured accounts found to process';
      console.log(message);
      return res.json({
        success: true,
        message,
        accounts_processed: 0,
        execution_time_ms: Date.now() - startTime,
        timestamp: new Date().toISOString()
      });
    }

    // Process all accounts with label discovery
    const allPromises: Promise<ProcessResult>[] = [];

    // Create promises for each account (no more per-label processing)
    for (const accountId of validAccountIds) {
      const accountConfig = masterConfig[accountId];
      if (!accountConfig) {
        throw new Error(`No configuration found for account ${accountId}`);
      }
      const ownsBing = bingOwnerBySite.get(String(accountConfig.site_id)) === accountId;
      allPromises.push(
        processAccountWithDiscoveredLabels(adsClient, accountId, accountConfig, startDate, endDate, lookbackDays, allDbTargets, CONFIG, ownsBing)
      );
    }

    const results = await Promise.allSettled(allPromises);

    // Aggregate results
    const processResults: ProcessResult[] = [];
    let successCount = 0;
    let failureCount = 0;
    let totalAlertsSent = 0;

    for (const result of results) {
      if (result.status === 'fulfilled') {
        processResults.push(result.value);
        if (result.value.status === 'OK') {
          successCount++;
          totalAlertsSent += result.value.alertsSent || 0;
        } else {
          failureCount++;
        }
      } else {
        failureCount++;
        processResults.push({
          accountId: 'unknown',
          status: 'FAILED',
          error: result.reason?.message || 'Unknown error'
        });
      }
    }

    // Log results
    processResults.forEach(result => {
      if (result.status === 'FAILED') {
        console.error(`❌ Account ${result.accountId} (Label: ${result.label}) failed: ${result.error}`);
      } else {
        console.log(`✅ Account ${result.accountId} (Label: ${result.label}) processed successfully (${result.alertsSent} alerts sent)`);
      }
    });

    // Accounts that reported without Microsoft data. Tracked separately from failures:
    // the account still reported successfully, it just did so with one platform missing,
    // and that needs to be visible rather than inferred from the absent section.
    const bingUnavailableAccounts = processResults
      .filter(result => result.bingUnavailable)
      .map(result => result.accountId);

    const executionTime = Date.now() - startTime;
    const summary = {
      success: true,
      lookbackDays: lookbackDays,
      db_targets_found: allDbTargets.length,
      accounts_processed: validAccountIds.length,
      total_reports_generated: processResults.length,
      accounts_success: successCount,
      accounts_failed: failureCount,
      accounts_bing_unavailable: bingUnavailableAccounts.length,
      bing_unavailable_accounts: bingUnavailableAccounts,
      total_alerts_sent: totalAlertsSent,
      execution_time_ms: executionTime,
      results: processResults,
      timestamp: new Date().toISOString()
    };

    console.log(`✅ ${CONFIG.scriptName} job completed successfully`);
    console.log(`Summary: ${successCount} succeeded, ${failureCount} failed, ${totalAlertsSent} alerts sent`);
    if (bingUnavailableAccounts.length > 0) {
      console.error(
        `⚠️ Microsoft data unavailable for ${bingUnavailableAccounts.length} of ${validAccountIds.length} accounts: ${bingUnavailableAccounts.join(', ')}`,
      );
    }
    console.log(`Processed ${validAccountIds.length} accounts with ${allDbTargets.length} total DB targets (${processResults.length} total reports)`);

    return res.json(summary);

  } catch (error) {
    console.error(`❌ ${CONFIG.scriptName} job failed:`, error);

    const errorSummary = {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      execution_time_ms: Date.now() - startTime,
      timestamp: new Date().toISOString()
    };

    // Send error notification to Slack in live mode
    if (CONFIG.isLive && CONFIG.slackTestUrl) {
      try {
        const errorAlert = {
          text: `🚨 *${CONFIG.scriptName} Job Failed*\n\nError: ${errorSummary.error}\nTime: ${errorSummary.timestamp}`
        };
        await axios.post(CONFIG.slackTestUrl, errorAlert);
      } catch (slackError) {
        console.error('Failed to send error alert to Slack:', slackError);
      }
    }

    return res.status(500).json(errorSummary);
  }
}