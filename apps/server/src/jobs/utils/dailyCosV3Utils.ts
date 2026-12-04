// apps/server/src/jobs/utils/dailyCosV3Utils.ts
import { GoogleAdsApi } from 'google-ads-api';
import { google } from 'googleapis';
import axios from 'axios';
import argosPool from '../../config/database';
import { BingAdsApiService } from '../../modules/dev-tools/bing-ads-api/service';
import { platform } from 'os';
import type { UnmatchedLabelPerformance } from '@argos/types';

// Interfaces
export interface CampaignData {
  name: string;
  cost: number;
  revenue: number;
}

export interface PerformanceData {
  spend: number;
  revenue: number;
  campaigns: CampaignData[];
}

export interface CampaignCategories extends Record<string, CampaignData[]> {
  // Dynamic tier names will be added as keys
  // e.g., "Nonbrand CA Tier B": CampaignData[]
  // e.g., "Brand Adjacent USA/CA Tier C": CampaignData[]
  other: CampaignData[]; // For campaigns that don't match any tier
}

export interface AccountConfig {
  master_client_name: string; 
  client_name: string; 
  include_in_alerts: boolean;
  google_ads: string; // Changed from account_id_google_ads
  bing_ads?: string; // Changed from account_id_bing_ads
  google_budget?: number;
  google_end_date?: string;
  bing_budget?: number;
  bing_end_date?: string;
  helper_bot_url?: string;
  site_id: string;
  // Dynamic reporting targets
  reporting_targets: Array<{
    tier_name: string;
    target: number | null;
  }>;
}

export interface ProcessResult {
  accountId: string;
  status: string;
  error?: string;
  alertsSent?: number;
  label?: string;
  /** Set when Microsoft data could not be fetched, so the run summary can report it. */
  bingUnavailable?: boolean;
}

/**
 * Thrown when the Microsoft campaign report could not be fetched after retries.
 *
 * Distinct from "the account has no Bing campaigns": callers must be able to tell a
 * failed fetch apart from a genuinely empty one, because the first has to be reported
 * and the second is normal.
 */
export class BingReportUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BingReportUnavailableError';
  }
}

// Helper functions
export const numericalize = (val: any): number =>
  parseFloat(String(val || '0').replace(/,/g, '')) || 0;

export const dollar = (val: number): string =>
  '$' + Math.round(numericalize(val)).toLocaleString('en-US');

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolves a raw reporting_targets.target value into a usable COS target.
 *
 * The column is varchar(255), so mysql2 hands us strings — and the string '0' is
 * TRUTHY in JS, which is why raw truthiness checks on this value are always a bug.
 *
 * NULL, '', '0' and any non-numeric value all mean the same thing: the segment is
 * exCOS (excluded from COS targeting). It gets reported and counted in account
 * totals, it just has no target to compare against.
 */
export const normalizeTarget = (raw: unknown): number | null => {
  if (raw === null || raw === undefined) return null;
  const n = parseFloat(String(raw).trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};

function isBingCampaignActive(_campaign: any): boolean {
  return true;
}

/**
 * Header-only CSV standing in for a report that ran and returned no rows. Matches the
 * placeholder pollAndDownloadReport already emits for empty accounts, so the parser
 * downstream sees one shape for "no rows" regardless of which branch produced it.
 */
const EMPTY_BING_REPORT_CSV =
  'Time period,Campaign name,Campaign Labels,Impressions,Clicks,Spend,Conversions,Revenue\n';

/**
 * Fetches the Microsoft campaign-with-labels report CSV for an account.
 *
 * Retries live in BingAdsApiService, which is where the transport concern belongs — this
 * function's job is to turn the two failure shapes into what the report needs:
 *
 *   - an account with no rows in the window → an empty report, reported normally
 *   - anything else → BingReportUnavailableError, so callers can state that Microsoft
 *     data was unavailable rather than rendering a report that silently omits it
 */
async function fetchBingCampaignReport(
  config: AccountConfig,
  startDate: string,
  endDate: string,
): Promise<string> {
  const bingAdsService = new BingAdsApiService();
  const result = await bingAdsService.getCampaignPerformanceWithLabels(
    config.bing_ads!,
    startDate,
    endDate,
  );

  if (result.success && result.data !== undefined) {
    return result.data;
  }

  const error = result.error || 'no data returned';

  // Bing answers Success with no download URL for an account that has no rows in the
  // window. That is not an outage, and calling it one would put a false "data
  // unavailable" warning in a live client channel.
  if (error.includes('no download URL')) {
    console.log(
      `- ℹ️ Bing report for ${config.master_client_name} contains no rows; treating as empty.`,
    );
    return EMPTY_BING_REPORT_CSV;
  }

  throw new BingReportUnavailableError(
    `Microsoft report unavailable for ${config.master_client_name} (account ${config.bing_ads}): ${error}`,
  );
}

/**
 * Fetches all reporting targets from database for all sites
 */
export async function getAllReportingTargetsFromDB(): Promise<
  Array<{ site_id: number; tier_name: string; target: number | null }>
> {
  console.log('--- Fetching All Reporting Targets from Database ---');

  try {
    const query = `
      SELECT
        site_id,
        tier_name,
        target
      FROM reporting_targets
      WHERE tier_name IS NOT NULL
      ORDER BY site_id, tier_name
    `;

    const [rows] = await argosPool.query(query);
    const targets = (rows as any[]).map((row) => ({
      site_id: parseInt(row.site_id),
      tier_name: `reporting_${row.tier_name}`, // Add reporting_ prefix to match ads labels
      target: normalizeTarget(row.target), // null === exCOS, no target set
    }));

    console.log(`📊 Found ${targets.length} reporting targets in database`);
    return targets;
  } catch (error) {
    console.error('Error fetching reporting targets from database:', error);
    throw error;
  }
}

/**
 * Fetches and merges all necessary configuration from the main CPS spreadsheet.
 */
export async function getMasterConfiguration(): Promise<Record<string, AccountConfig>> {
  console.log('--- Building Master Configuration from Database ---');

  try {
    // Fetch all account data with joins including dynamic reporting targets
    const query = `
           SELECT
        ga.id as google_ads_id,
        c.include_in_alerts,
        c.name as client_name,
        ga.site_id,
        ga.am_name,
        ga.gmc_id,
        w.name as master_client_name,
        ct.google_budget,
        ga.end_date as google_end_date,
        ct.bing_budget,
        ba.end_date as bing_end_date, 
        rt.tier_name,
        rt.target,
        gmc.slack_am_tag,
        w.slack_webhook as helper_bot_url,
        ba.id as bing_ads_id
      FROM google_accounts ga
      LEFT JOIN websites w ON ga.site_id = w.id
      LEFT JOIN clients c on w.client_id = c.id
      LEFT JOIN cos_targets ct ON ga.site_id = ct.site_id
      LEFT JOIN reporting_targets rt ON ga.site_id = rt.site_id
      LEFT JOIN gmc_accounts gmc ON ga.gmc_id = gmc.merchant_id
      LEFT JOIN bing_accounts ba ON ga.site_id = ba.site_id
      WHERE ga.id IS NOT NULL
        AND rt.tier_name IS NOT NULL
        and c.status = 'active'
      ORDER BY ga.site_id, rt.tier_name;
    `;

    const [rows] = await argosPool.query(query);
    console.log(
      `Found ${Array.isArray(rows) ? rows.length : 0} rows with configuration and reporting targets`,
    );

    const finalConfig: Record<string, AccountConfig> = {};

    // Group rows by google_ads_id since we now have multiple rows per account
    const groupedRows = new Map<string, any[]>();
    for (const row of rows as any[]) {
      if (!groupedRows.has(row.google_ads_id)) {
        groupedRows.set(row.google_ads_id, []);
      }
      groupedRows.get(row.google_ads_id)!.push(row);
    }

    for (const [googleAdsId, accountRows] of groupedRows) {
      if (accountRows.length > 0) {
        const firstRow = accountRows[0]; // Get basic account info from first row

        // Collect all reporting targets for this account. A null target means exCOS —
        // the segment is still reported, it just has no target to compare against.
        const reportingTargets = accountRows
          .filter((row) => row.tier_name)
          .map((row) => ({
            tier_name: `reporting_${row.tier_name}`,
            target: normalizeTarget(row.target),
          }));

        const accountConfig: AccountConfig = {
          master_client_name: firstRow.master_client_name || 'Unknown Client',
          client_name: firstRow.client_name ,
          include_in_alerts: firstRow.include_in_alerts ,
          google_ads: googleAdsId,
          bing_ads: firstRow.bing_ads_id,
          google_budget: firstRow.google_budget ? parseFloat(firstRow.google_budget) : undefined,
          google_end_date: firstRow.google_end_date,
          bing_budget: firstRow.bing_budget ? parseFloat(firstRow.bing_budget) : undefined,
          bing_end_date: firstRow.bing_end_date,
          helper_bot_url: firstRow.helper_bot_url,
          site_id: firstRow.site_id,
          reporting_targets: reportingTargets,
        };

        finalConfig[googleAdsId] = accountConfig;
        console.log(
          `✅ Added config for account ${googleAdsId} (${firstRow.master_client_name}) with ${reportingTargets.length} reporting targets`,
        );
        // console.log(
        //   `   Targets: ${reportingTargets.map((t) => `${t.tier_name}=${t.target}`).join(', ')}`,
        // );
      }
    }

    console.log(`Master configuration loaded for ${Object.keys(finalConfig).length} accounts.`);
    return finalConfig;
  } catch (error) {
    console.error('Error building master configuration from database:', error);
    throw error;
  }
}

/**
 * Fetches time lag coefficient for an account from the Time Lag spreadsheet.
 */
export async function getTimeLagCoefficient(
  accountId: string,
  lookbackDays: number,
): Promise<number> {
  let timeLagCoef = 1.0;

  try {
    const query = `
      SELECT search_lag 
      FROM conversion_lag_automation 
      WHERE account_id = ? 
      ORDER BY created_at DESC 
      LIMIT ?
    `;

    // const [rows] = await argosPool.query(query, [accountId, lookbackDays]);
    const [rows] = await argosPool.query(query, [accountId, 30]);

    if (Array.isArray(rows) && rows.length > 0) {
      const lagValues = (rows as any[]).map((row: any) => numericalize(row.search_lag));
      const sumAdj = lagValues.reduce((sum, val) => sum + val, 0);
      timeLagCoef = sumAdj / lagValues.length;
      console.log(
        `- Time lag coefficient for ${accountId}: ${timeLagCoef} (from ${lagValues.length} records)`,
      );
    } else {
      console.log(`- No time lag data found for ${accountId}. Using coefficient of 1.0.`);
    }
  } catch (e) {
    console.log(`- Error fetching time lag data for ${accountId}: ${e}. Using coefficient of 1.0.`);
  }

  return timeLagCoef;
}

/**
 * Fetches all labels from Google Ads account (both reporting_ and others)
 */
export async function getAllLabelsFromGoogleAds(
  adsClient: GoogleAdsApi,
  accountId: string,
  CONFIG: any,
): Promise<{ reportingLabels: string[]; otherLabels: string[] }> {
  console.log(`- Fetching all labels from Google Ads account: ${accountId}`);

  const customer = adsClient.Customer({
    customer_id: accountId,
    login_customer_id: CONFIG.googleAds.login_customer_id!,
    refresh_token: CONFIG.googleAds.refresh_token!,
  });

  try {
    // Query to get ALL labels (not just reporting_)
    const labelQuery = `SELECT label.name FROM label`;
    const labelResults = await customer.query(labelQuery);

    const allLabels = labelResults
      .map((result: any) => result.label?.name)
      .filter((name: string) => name && name.trim() !== '');

    // Separate reporting and non-reporting labels
    const reportingLabels = allLabels.filter((name) => name.startsWith('reporting_'));
    const otherLabels = allLabels.filter((name) => !name.startsWith('reporting_'));

    console.log(
      `📊 Found ${reportingLabels.length} reporting labels in Google Ads account ${accountId}:`,
      reportingLabels,
    );
    console.log(
      `📊 Found ${otherLabels.length} other labels in Google Ads account ${accountId}:`,
      otherLabels,
    );

    return { reportingLabels, otherLabels };
  } catch (error) {
    console.error(`❌ Error fetching labels from Google Ads account ${accountId}:`, error);
    return { reportingLabels: [], otherLabels: [] };
  }
}

/**
 * Fetches and categorizes Google Ads campaigns by dynamic tier names for a specific label.
 */
export async function getGoogleAdsCampaignsForLabel(
  adsClient: GoogleAdsApi,
  accountId: string,
  startDate: string,
  endDate: string,
  targetLabel: string,
  reportingTargets: Array<{ tier_name: string; target: number | null }>,
  CONFIG: any,
): Promise<CampaignCategories> {
  console.log(`- Reporting targets:`, reportingTargets);
  console.log(`- Fetching Google Ads data for ${accountId} - Label: ${targetLabel}`);

  const customer = adsClient.Customer({
    customer_id: accountId,
    login_customer_id: CONFIG.googleAds.login_customer_id!,
    refresh_token: CONFIG.googleAds.refresh_token!,
  });

  // Get the specific label information
  const labelQuery = `SELECT label.id, label.name, label.resource_name FROM label WHERE label.name = '${targetLabel.replace(/'/g, "\\'")}'`;
  const labelResults = await customer.query(labelQuery);
  console.log(`🚀 Label results for ${targetLabel}:`, labelResults);

  if (labelResults.length === 0) {
    console.log(`⚠️ No label found with name: ${targetLabel} in account ${accountId}`);
    return { other: [] };
  }

  const labelInfo = labelResults[0];
  if (!labelInfo || !labelInfo.label?.resource_name) {
    console.log(
      `⚠️ Label resource name not found for label: ${targetLabel} in account ${accountId}`,
    );
    return { other: [] };
  }
  const labelResourceName = `'${labelInfo.label.resource_name}'`;

  const gaqlQuery = `
    SELECT campaign.name, metrics.cost_micros, campaign.labels, metrics.conversions_value 
    FROM campaign 
    WHERE metrics.impressions > 0 
      AND segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND campaign.labels CONTAINS ANY (${labelResourceName})
  `;

  console.log(`🔍 Executing query for ${targetLabel}:`, gaqlQuery);
  const report = await customer.query(gaqlQuery);
  console.log(
    `📊 Found ${report.length} campaigns with label ${targetLabel} in account ${accountId}`,
  );

  // Initialize campaigns object with the target label as the key (since all campaigns have this label)
  const campaigns: CampaignCategories = { [targetLabel]: [], other: [] };

  for (const row of report) {
    // Add null checks for campaign and metrics
    if (!row.campaign?.name || !row.metrics) continue;

    const name = row.campaign.name;
    const data: CampaignData = {
      name,
      cost: (row.metrics.cost_micros || 0) / 1e6,
      revenue: row.metrics.conversions_value || 0,
    };

    console.log(`📈 Campaign: ${name}, Cost: ${data.cost}, Revenue: ${data.revenue}`);

    const hasText = (text: string) => new RegExp(text, 'i').test(name);
    const isStatBid = hasText('\\[SB\\]') && !hasText('Non-StatBid') && !hasText('NonStatBid');

    if (!isStatBid) {
      console.log(`⚠️ Skipping non-StatBid campaign: ${name}`);
      continue;
    }

    // All campaigns with the reporting label go to the targetLabel category
    // since they all have the same reporting label
    campaigns[targetLabel]?.push(data);
    console.log(`✅ Added to ${targetLabel}: ${name}`);
  }

  // Log categorization summary
  const totalCampaigns = Object.values(campaigns).reduce(
    (sum, tierCampaigns) => sum + tierCampaigns.length,
    0,
  );
  console.log(
    `📋 Campaign categorization for ${targetLabel}: ${targetLabel}:${campaigns[targetLabel]?.length || 0}, Other:${campaigns.other.length} (Total: ${totalCampaigns})`,
  );

  return campaigns;
}

/**
 * Fetches campaigns that have NO reporting labels (truly uncategorized)
 */
export async function getGoogleAdsUncategorizedCampaigns(
  adsClient: GoogleAdsApi,
  accountId: string,
  startDate: string,
  endDate: string,
  reportingLabels: string[],
  CONFIG: any,
): Promise<{ uncategorized: CampaignData[]; nonStatBid: CampaignData[] }> {
  console.log(`- Fetching uncategorized Google Ads campaigns for ${accountId}`);

  const customer = adsClient.Customer({
    customer_id: accountId,
    login_customer_id: CONFIG.googleAds.login_customer_id!,
    refresh_token: CONFIG.googleAds.refresh_token!,
  });

  try {
    // First, get all campaigns with any performance data
    const allCampaignsQuery = `
      SELECT campaign.name, metrics.cost_micros, campaign.labels, metrics.conversions_value 
      FROM campaign 
      WHERE metrics.impressions > 0 
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;

    console.log(`🔍 Executing query to get all campaigns for uncategorized check`);
    const allCampaigns = await customer.query(allCampaignsQuery);
    console.log(`📊 Found ${allCampaigns.length} total campaigns in account ${accountId}`);

    // Get reporting label resource names for filtering
    const reportingLabelResourceNames: string[] = [];
    for (const labelName of reportingLabels) {
      try {
        const labelQuery = `SELECT label.resource_name FROM label WHERE label.name = '${labelName.replace(/'/g, "\\'")}'`;
        const labelResults = await customer.query(labelQuery);
        if (labelResults.length > 0 && labelResults[0]?.label?.resource_name) {
          reportingLabelResourceNames.push(labelResults[0].label.resource_name);
        }
      } catch (error) {
        console.log(`⚠️ Could not find reporting label: ${labelName}`);
      }
    }

    const uncategorizedCampaigns: CampaignData[] = [];
    const nonStatBidCampaigns: CampaignData[] = [];

    for (const row of allCampaigns) {
      if (!row.campaign?.name || !row.metrics) continue;

      const name = row.campaign.name;
      const data: CampaignData = {
        name,
        cost: (row.metrics.cost_micros || 0) / 1e6,
        revenue: row.metrics.conversions_value || 0,
      };

      // Check if this is a StatBid campaign
      const hasText = (text: string) => new RegExp(text, 'i').test(name);
      const isStatBid = hasText('\\[SB\\]') && !hasText('Non-StatBid') && !hasText('NonStatBid');

      if (!isStatBid) {
        nonStatBidCampaigns.push(data);
        continue; // non-StatBid campaigns reported on their own line
      }

      // Check if campaign has any reporting labels
      let hasReportingLabel = false;
      if (row.campaign.labels && reportingLabelResourceNames.length > 0) {
        const campaignLabels = row.campaign.labels || [];
        hasReportingLabel = campaignLabels.some((labelResourceName: string) =>
          reportingLabelResourceNames.includes(labelResourceName),
        );
      }

      // Only include campaigns that have NO reporting labels
      if (!hasReportingLabel) {
        uncategorizedCampaigns.push(data);
        console.log(
          `✅ Added uncategorized campaign: ${name} (Cost: ${data.cost}, Revenue: ${data.revenue})`,
        );
      } else {
        console.log(`- Skipping campaign with reporting label: ${name}`);
      }
    }

    console.log(
      `📋 Found ${uncategorizedCampaigns.length} truly uncategorized campaigns, ${nonStatBidCampaigns.length} non-StatBid campaigns`,
    );
    return { uncategorized: uncategorizedCampaigns, nonStatBid: nonStatBidCampaigns };
  } catch (error) {
    console.error(`❌ Error fetching uncategorized campaigns for ${accountId}:`, error);
    return { uncategorized: [], nonStatBid: [] };
  }
}

/**
 * Fetches all labels from Bing Ads using campaign labels column (both reporting_ and others)
 */
export async function getAllLabelsFromBingAds(
  config: AccountConfig,
  startDate: string,
  endDate: string,
): Promise<{ reportingLabels: string[]; otherLabels: string[] }> {
  console.log(`- Fetching all labels from Bing Ads account: ${config.bing_ads}`);

  if (!config.bing_ads) {
    console.log(`- No Bing Ads account configured for ${config.master_client_name}`);
    return { reportingLabels: [], otherLabels: [] };
  }

  // A failed fetch must not be swallowed here: it propagates as
  // BingReportUnavailableError so the caller can report Microsoft as unavailable
  // instead of rendering a report that silently omits the platform.
  const reportCsv = await fetchBingCampaignReport(config, startDate, endDate);

  try {
    // Parse the CSV data from Bing Ads API
    const campaignData = parseBingCampaignData(reportCsv);
    console.log(
      `- ✅Parsed ${campaignData.length} Bing campaigns with labels for ${config.master_client_name}`,
    );

    // Extract all labels from CampaignLabels column
    const allLabelsSet = new Set<string>();

    console.log(
      `🔍 Sample Bing campaign data for ${config.master_client_name}:`,
      campaignData.slice(0, 3).map((c) => ({ name: c.CampaignName, labels: c.CampaignLabels })),
    );

    for (const campaign of campaignData) {
      // Check if the campaign has labels
      if (campaign.CampaignLabels && campaign.CampaignLabels.trim() !== '') {
        console.log(
          `🔍 Campaign "${campaign.CampaignName}" has labels: ${campaign.CampaignLabels}`,
        );

        // Split labels by semicolon or comma (Bing uses semicolon to separate multiple labels)
        const labels = campaign.CampaignLabels.split(/[;]/).map((label: string) => label.trim());

        for (const label of labels) {
          if (label && label.trim() !== '') {
            allLabelsSet.add(label);
          }
        }
      }

      // Fallback: Also check campaign names for reporting labels (backup method)
      if (/\[SB\]/i.test(campaign.CampaignName)) {
        const reportingMatch = campaign.CampaignName.match(/reporting_[a-zA-Z0-9_\s\(\)\-\.]+/gi);
        if (reportingMatch) {
          console.log(
            `🔍 Found reporting matches in campaign name "${campaign.CampaignName}":`,
            reportingMatch,
          );
          reportingMatch.forEach((label: string) => {
            // const cleanLabel = label.trim().replace(/[,\s]*$/, '');
            const cleanLabel = label.trim();
            allLabelsSet.add(cleanLabel);
          });
        }
      }
    }

    // Separate reporting and non-reporting labels
    const allLabels = Array.from(allLabelsSet);
    const reportingLabels = allLabels.filter((label) => label.startsWith('reporting_'));
    const otherLabels = allLabels.filter((label) => !label.startsWith('reporting_'));

    console.log(
      `📊 Found ${reportingLabels.length} reporting labels in Bing Ads for ${config.master_client_name}:`,
      reportingLabels,
    );
    console.log(
      `📊 Found ${otherLabels.length} other labels in Bing Ads for ${config.master_client_name}:`,
      otherLabels,
    );

    return { reportingLabels, otherLabels };
  } catch (e) {
    console.error(`- Could not fetch Bing labels for ${config.master_client_name}: ${e}`);
    return { reportingLabels: [], otherLabels: [] };
  }
}

export async function getBingPerformance(
  config: AccountConfig,
  startDate: string,
  endDate: string,
  labelName: string,
): Promise<Record<string, PerformanceData>> {
  // Initialize with the specific label name
  const bingCampaigns: Record<string, CampaignData[]> = { [labelName]: [], other: [] };

  if (!config.bing_ads) {
    console.log(`- No Bing Ads account configured for ${config.master_client_name}`);
    return {};
  }

  console.log(
    `- Fetching Bing data for ${config.master_client_name} (Account: ${config.bing_ads}) with label: ${labelName}`,
  );

  // Outside the try: a failed fetch must reach the caller, not be logged and dropped.
  const reportCsv = await fetchBingCampaignReport(config, startDate, endDate);

  try {
    // Parse the CSV data from Bing Ads API
    const campaignData = parseBingCampaignData(reportCsv);
    console.log(
      `- ✅Parsed ${campaignData.length} Bing campaigns with labels for ${config.master_client_name}`,
    );

    // Categorize campaigns based on whether they have the specific label
    for (const campaign of campaignData) {
      // Only process enabled/active campaigns (tolerant of different column names)
      if (!isBingCampaignActive(campaign)) {
        continue;
      }

      const data: CampaignData = {
        name: campaign.CampaignName,
        cost: Number(campaign.Spend?.replace(/,/g, '') || 0),
        revenue: Number(campaign.Revenue?.replace(/,/g, '') || 0),
      };

      let hasTargetLabel = false;

      // Check if campaign has the target label
      if (campaign.CampaignLabels && campaign.CampaignLabels.trim() !== '') {
        const labels = campaign.CampaignLabels.split(/[;]/).map((label: string) => label.trim());
        hasTargetLabel = labels.includes(labelName);
      }

      // Fallback: Also check campaign names for reporting labels (backup method)
      if (!hasTargetLabel && /\[SB\]/i.test(campaign.CampaignName)) {
        const reportingMatch = campaign.CampaignName.match(/reporting_[a-zA-Z0-9_\s\(\)\-\.]+/gi);
        if (reportingMatch) {
          hasTargetLabel = reportingMatch.some((label: string) => {
            const cleanLabel = label.trim();
            return cleanLabel === labelName;
          });
        }
      }

      // Add to appropriate category
      if (hasTargetLabel) {
        bingCampaigns[labelName]?.push(data);
        console.log(`- Added campaign "${campaign.CampaignName}" to label "${labelName}"`);
      } else if (/\[SB\]/i.test(campaign.CampaignName)) {
        bingCampaigns.other?.push(data);
      }
    }

    console.log(
      `- Bing campaign categorization for ${config.master_client_name}: ${labelName}:${bingCampaigns[labelName]?.length || 0}, Other:${bingCampaigns.other?.length || 0}`,
    );
  } catch (e) {
    console.error(`- Could not fetch Bing data for ${config.master_client_name}: ${e}`);
  }

  return aggregatePerformance(bingCampaigns);
}

/**
 * Fetches Bing campaigns that have NO reporting labels (truly uncategorized)
 */
export async function getBingUncategorizedCampaigns(
  config: AccountConfig,
  startDate: string,
  endDate: string,
  reportingLabels: string[],
): Promise<{ uncategorized: CampaignData[]; nonStatBid: CampaignData[] }> {
  console.log(`- Fetching uncategorized Bing campaigns for ${config.master_client_name}`);

  if (!config.bing_ads) {
    console.log(`- No Bing Ads account configured for ${config.master_client_name}`);
    return { uncategorized: [], nonStatBid: [] };
  }

  // Outside the try: a failed fetch must reach the caller, not be logged and dropped.
  const reportCsv = await fetchBingCampaignReport(config, startDate, endDate);

  try {
    // Parse the CSV data from Bing Ads API
    const campaignData = parseBingCampaignData(reportCsv);
    console.log(
      `- ✅Parsed ${campaignData.length} Bing campaigns for uncategorized check for ${config.master_client_name}`,
    );

    const uncategorizedCampaigns: CampaignData[] = [];
    const nonStatBidCampaigns: CampaignData[] = [];

    // Check each campaign for reporting labels
    for (const campaign of campaignData) {
      // Only process enabled/active campaigns (tolerant of different column names)
      if (!isBingCampaignActive(campaign)) {
        continue;
      }

      const data: CampaignData = {
        name: campaign.CampaignName,
        cost: Number(campaign.Spend?.replace(/,/g, '') || 0),
        revenue: Number(campaign.Revenue?.replace(/,/g, '') || 0),
      };

      // Check if this is a StatBid campaign
      const hasText = (text: string) => new RegExp(text, 'i').test(campaign.CampaignName);
      const isStatBid = hasText('\\[SB\\]') && !hasText('Non-StatBid') && !hasText('NonStatBid');

      if (!isStatBid) {
        nonStatBidCampaigns.push(data);
        continue; // non-StatBid campaigns reported on their own line
      }

      let hasReportingLabel = false;

      // Check if campaign has any reporting labels in CampaignLabels column
      if (campaign.CampaignLabels && campaign.CampaignLabels.trim() !== '') {
        const labels = campaign.CampaignLabels.split(/[;]/).map((label: string) => label.trim());
        hasReportingLabel = labels.some((label: string) => reportingLabels.includes(label));
      }

      // Fallback: Also check campaign names for reporting labels (backup method)
      if (!hasReportingLabel && /\[SB\]/i.test(campaign.CampaignName)) {
        const reportingMatch = campaign.CampaignName.match(/reporting_[a-zA-Z0-9_\s\(\)\-\.]+/gi);
        if (reportingMatch) {
          hasReportingLabel = reportingMatch.some((label: string) => {
            const cleanLabel = label.trim();
            return reportingLabels.includes(cleanLabel);
          });
        }
      }

      // Only include campaigns that have NO reporting labels
      if (!hasReportingLabel) {
        uncategorizedCampaigns.push(data);
        console.log(
          `✅ Added uncategorized Bing campaign: ${campaign.CampaignName} (Cost: ${data.cost}, Revenue: ${data.revenue})`,
        );
      } else {
        console.log(`- Skipping Bing campaign with reporting label: ${campaign.CampaignName}`);
      }
    }

    console.log(
      `📋 Found ${uncategorizedCampaigns.length} truly uncategorized Bing campaigns, ${nonStatBidCampaigns.length} non-StatBid Bing campaigns for ${config.master_client_name}`,
    );
    return { uncategorized: uncategorizedCampaigns, nonStatBid: nonStatBidCampaigns };
  } catch (e) {
    console.error(
      `- Could not fetch uncategorized Bing campaigns for ${config.master_client_name}: ${e}`,
    );
    return { uncategorized: [], nonStatBid: [] };
  }
}

/**
 * Parse CSV campaign performance data from Bing Ads API
 */
export function parseBingCampaignData(csvData: string): any[] {
  try {
    const lines = csvData.split(/\r?\n/);
    let headerIndex = -1;

    // Find the header row
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.trim().startsWith('"TimePeriod"')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      console.error('[Bing] Could not find header row in CSV data');
      return [];
    }

    const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
    const rows: any[] = [];

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const trimmedLine = lines[i]!.trim();
      if (trimmedLine.startsWith('"@') || trimmedLine.startsWith('©') || trimmedLine === '')
        continue;

      const values = parseCsvRow(trimmedLine);

      if (values.length === headers.length) {
        const row = headers.reduce((obj: any, header: string, index: number) => {
          obj[header] = values[index];
          return obj;
        }, {});
        rows.push(row);
      } else if (trimmedLine) {
        console.warn(
          `[Bing] Skipping row with mismatched column count. Expected ${headers.length}, got ${values.length}. Row: ${trimmedLine}`,
        );
      }
    }

    console.log(`[Bing] Parsed ${rows.length} rows from CSV data`);
    return rows;
  } catch (error) {
    console.error('[Bing] Error parsing CSV data:', error);
    return [];
  }
}

/**
 * Robustly parse a single row of a CSV file, handling commas inside quotes.
 */
export function parseCsvRow(rowString: string): string[] {
  const values: string[] = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < rowString.length; i++) {
    const char = rowString[i];

    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      values.push(currentVal);
      currentVal = '';
    } else {
      currentVal += char;
    }
  }
  values.push(currentVal); // Add the last value

  return values;
}

/**
 * Aggregates raw campaign data into spend/revenue totals per tier.
 */
export function aggregatePerformance(
  campaigns: Record<string, CampaignData[]>,
): Record<string, PerformanceData> {
  const performance: Record<string, PerformanceData> = {};

  for (const tier in campaigns) {
    const tierCampaigns = campaigns[tier];
    if (tierCampaigns && tierCampaigns.length > 0) {
      const totalCost = tierCampaigns.reduce((sum, d) => sum + d.cost, 0);
      const totalRevenue = tierCampaigns.reduce((sum, d) => sum + d.revenue, 0);
      performance[tier] = {
        spend: totalCost,
        revenue: totalRevenue,
        campaigns: tierCampaigns,
      };
    }
  }

  return performance;
}

export async function buildReport(
  config: AccountConfig,
  platform: string,
  allPerformanceData: Record<string, PerformanceData>,
  timeLagCoef: number,
  CONFIG: any,
): Promise<string[]> {
  console.log(`📊 Building  Slack report for ${config.client_name} - ${platform}`);

  let cosMessages: string[] = [];

  // Account-wide money: every segment except Non-StatBid.
  // Targeted, exCOS and Uncategorized all count here.
  let accountSpend = 0;
  let accountRevenue = 0;

  // Target-comparison scope: only segments that have a real target AND revenue.
  let targetedSpend = 0;
  let targetedRevenue = 0;
  let targetedTargetSpend = 0; // sum of (adjustedRevenue * targetCOS)

  // exCOS reporting-label segments. Uncategorized has its own line and is not counted.
  let noTargetLabelCount = 0;

  const hasNonStatBid = Object.prototype.hasOwnProperty.call(allPerformanceData, 'Non-StatBid');

  for (const [labelName, performanceData] of Object.entries(allPerformanceData)) {
    const { spend, revenue } = performanceData;
    const adjustedRevenue = revenue * timeLagCoef;
    const cos = adjustedRevenue > 0 ? spend / adjustedRevenue : 0;

    // Non-StatBid renders on its own line and stays out of every total.
    if (labelName === 'Non-StatBid') {
      cosMessages.push(
        `🚫 *Non-StatBid*\nSpend: *${dollar(spend)}* | Revenue: *${dollar(adjustedRevenue)}*`,
      );
      continue;
    }

    accountSpend += spend || 0;
    accountRevenue += adjustedRevenue || 0;

    // null target === exCOS. Uncategorized never matches a reporting target, so it
    // resolves to null too, which is correct — it has no target either.
    const reportingTarget = config.reporting_targets.find((t) => t.tier_name === labelName);
    const target = reportingTarget ? normalizeTarget(reportingTarget.target) : null;
    let cleanLabelName = labelName.replace('reporting_', '');

    if (target !== null && adjustedRevenue > 0) {
      targetedSpend += spend || 0;
      targetedRevenue += adjustedRevenue;
      targetedTargetSpend += adjustedRevenue * target;
    }

    if (target === null && labelName !== 'Uncategorized') {
      noTargetLabelCount++;
    }

    console.log(
      `📊 ${labelName} - Spend: ${spend}, Revenue: ${adjustedRevenue}, COS: ${cos}, Target: ${target}`,
    );

    let emoji = '';
    if (target !== null && adjustedRevenue > 0) {
      const cosRatio = cos / target;
      if (cosRatio <= CONFIG.lowLimit) {
        emoji = '🟢'; // Well under target
      } else if (cosRatio <= CONFIG.highLimit) {
        emoji = '🟡'; // Approaching target but still safe
      } else if (cosRatio <= CONFIG.redLimit) {
        emoji = '🟠'; // Over target but manageable
      } else {
        emoji = '🔴'; // Significantly over target
      }
    }

    if (labelName === 'Uncategorized') {
      emoji = '🔍';
      cleanLabelName = 'Unlabeled';
    }

    const targetText = target === null ? '' : `${(target * 100).toFixed(1)}%`;

    const cosMessage =
      `${emoji} *${cleanLabelName}*\n` +
      `${target === null ? '❌ No Target COS defined\n' : ''}` +
      `${adjustedRevenue === 0 ? '❌ No revenue recorded — COS not available\n' : ''}\n` +
      `${
        adjustedRevenue === 0
          ? ''
          : `Current COS: *${(cos * 100).toFixed(1)}%*${target === null ? '' : ` | Target COS: *${targetText}*`}\n`
      }` +
      `Spend: *${dollar(spend)}* | Revenue: *${adjustedRevenue === 0 ? 'N/A' : dollar(adjustedRevenue)}*`;

    cosMessages.push(cosMessage);
  }

  if (cosMessages.length === 0) {
    console.log(`⚠️ No COS messages to send for ${config.master_client_name} - ${platform}`);
    return [];
  }

  // Block 1 — account-wide money across every segment (exCOS and Uncategorized included).
  if (accountSpend > 0 || accountRevenue > 0) {
    const blendedCOS =
      accountRevenue > 0 ? `${((accountSpend / accountRevenue) * 100).toFixed(1)}%` : 'N/A';
    const roas = accountSpend > 0 ? `${(accountRevenue / accountSpend).toFixed(1)}x` : 'inf.';

    cosMessages.push(
      `\n📊 *Account Summary${hasNonStatBid ? ' (StatBid campaigns only)' : ''}*\n` +
        `Total Spend: *${dollar(accountSpend)}* | Total Revenue: *${dollar(accountRevenue)}*\n` +
        `Blended COS: *${blendedCOS}* | ROAS: *${roas}*`,
    );
  }

  // Block 2 — comparison, scoped to segments that actually have a target. Kept separate
  // so an account-wide COS is never shown beside a targeted-only target COS.
  if (targetedRevenue > 0) {
    const blendedCurrentCOS = (targetedSpend / targetedRevenue) * 100;
    const blendedTargetCOS = (targetedTargetSpend / targetedRevenue) * 100;

    let targetMsg =
      `🎯 *Target Comparison* (segments with a COS target)\n` +
      `Blended Current COS: *${blendedCurrentCOS.toFixed(1)}%* | Blended Target COS: *${blendedTargetCOS.toFixed(1)}%*`;

    if (noTargetLabelCount > 0 && accountRevenue > 0) {
      const coverage = (targetedRevenue / accountRevenue) * 100;
      const segmentWord = noTargetLabelCount === 1 ? 'segment has' : 'segments have';
      targetMsg +=
        `\n_Covers ${coverage.toFixed(0)}% of revenue — ` +
        `${noTargetLabelCount} label ${segmentWord} no COS target_`;
    }

    cosMessages.push(targetMsg + '\n');
  }

  console.log(`📤 COS Messages:\n${cosMessages.join('\n')}`);
  return cosMessages;
}

/**
 * Reporting labels present in the ads account that match no saved COS target.
 *
 * Campaigns under these labels are excluded from their own segment (no target row) AND from
 * Uncategorized (they do carry a reporting_ label), so their spend silently disappears from
 * the report. Detecting them is the point of the notice.
 *
 * Input is already restricted to reporting_-prefixed labels by the platform label fetchers,
 * so ordinary labels such as "Brand" or "site_4590" never appear here.
 */
export function findUnmatchedLabels(
  platformReportingLabels: string[],
  siteDbTargets: Array<{ tier_name: string }>,
): string[] {
  return platformReportingLabels.filter(
    (label) => !siteDbTargets.some((target) => target.tier_name === label),
  );
}

/**
 * Renders the unmatched-label notice, or null when there is nothing to report.
 *
 * This spend is deliberately NOT added to Account Summary — the notice says so, rather than
 * quietly changing totals that people track over time.
 */
export function buildUnmatchedLabelNotice(
  entries: UnmatchedLabelPerformance[],
): string | null {
  if (entries.length === 0) return null;

  const lines = [...entries]
    .sort((a, b) => b.spend - a.spend)
    .map(
      (entry) =>
        `• ${entry.label.replace('reporting_', '')} — Spend: *${dollar(entry.spend)}* | ` +
        `Revenue: *${dollar(entry.revenue)}*`,
    );

  return (
    `⚠️ *Reporting labels with no saved COS target*\n` +
    `On campaigns in this account but matching no saved target, so this spend is not ` +
    `included in the totals above:\n` +
    `${lines.join('\n')}\n` +
    `Add them in Client Management → Budgets & Targets.`
  );
}

export async function sendSlackAlert(
  combinedAlerts: { [key: string]: any },
  bingStatus?: {
    unavailable: boolean;
    config: AccountConfig;
    slackUrl: string;
    lookbackDays: number;
  },
) {
  console.log('🚨 send combined alert function called');

  // Either platform may be absent — a Bing-only account has no Google entry at all.
  const anyAlert = combinedAlerts['Google'] || combinedAlerts['Bing'];
  if (!anyAlert && !bingStatus?.unavailable) {
    console.log('ℹ️ No platform data in combined alerts; nothing to send.');
    return;
  }

  // bingStatus carries its own context so an unavailable-Microsoft notice can still be
  // sent when neither platform produced report data.
  const config = anyAlert?.config ?? bingStatus!.config;
  const lookbackDays = anyAlert?.lookbackDays ?? bingStatus!.lookbackDays;
  const slackUrl = anyAlert?.slackUrl ?? bingStatus!.slackUrl;

  let GoogleCOS: string[] = [];
  if (combinedAlerts['Google']) {
    GoogleCOS = await buildReport(
      combinedAlerts['Google'].config,
      combinedAlerts['Google'].platform,
      combinedAlerts['Google'].allPerformanceData,
      combinedAlerts['Google'].timeLagCoef,
      combinedAlerts['Google'].CONFIG,
    );
  }
  console.log('🚀', GoogleCOS.length);

  let BingCOS: string[] = [];
  if (
    combinedAlerts['Bing'] &&
    combinedAlerts['Bing'].allPerformanceData &&
    Object.keys(combinedAlerts['Bing'].allPerformanceData).length > 0
  ) {
    try {
      BingCOS = await buildReport(
        combinedAlerts['Bing'].config,
        combinedAlerts['Bing'].platform,
        combinedAlerts['Bing'].allPerformanceData,
        combinedAlerts['Bing'].timeLagCoef,
        combinedAlerts['Bing'].CONFIG,
      );
      console.log('BingCOS count:', BingCOS.length);
    } catch (e) {
      console.error('❌ Failed to build Bing report, continuing with Google only:', e);
    }
  } else {
    console.log('ℹ️ No Bing data present in combined alerts; skipping Bing section.');
  }

  const name = config.include_in_alerts ? config.client_name : config.master_client_name;

  let slackPayload: any = {
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '*🚨 Daily COS Report*',
        },
      },
    ],
  };

  // A platform section renders when it has report blocks OR an unmatched-label notice. The
  // notice alone is enough: an account whose labels have all drifted has no performance data
  // at all, and staying silent is exactly the failure this is meant to catch.
  const googleNotice = buildUnmatchedLabelNotice(combinedAlerts['Google']?.unmatchedLabels || []);
  const bingNotice = buildUnmatchedLabelNotice(combinedAlerts['Bing']?.unmatchedLabels || []);

  const googleBlocks = googleNotice ? [...GoogleCOS, googleNotice] : GoogleCOS;

  // An unavailable platform is stated outright. Omitting the section silently is
  // indistinguishable from "this client does not run Microsoft", which is how a
  // three-hour reporting outage went unnoticed until clients asked.
  const bingUnavailableNotice = bingStatus?.unavailable
    ? '⚠️ *Microsoft Ads data unavailable for this run*\n' +
      'The Microsoft reporting API did not return data for this account, so no Microsoft ' +
      'figures are included below. Google Ads figures are unaffected. If this repeats ' +
      'tomorrow, it needs investigating.'
    : null;

  const bingBlocks = [
    ...BingCOS,
    ...(bingNotice ? [bingNotice] : []),
    ...(bingUnavailableNotice ? [bingUnavailableNotice] : []),
  ];

  if (googleBlocks.length > 0) {
    slackPayload.blocks.push(
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Google Ads — (${name})*\nRolling ${lookbackDays} days (lag-adjusted)`,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `\n${googleBlocks.join('\n\n')}`,
        },
      },
      {
        type: 'divider',
      },
    );
  }

  if (bingBlocks.length > 0) {
    slackPayload.blocks.push(
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Bing Ads — (${name})*\nRolling ${lookbackDays} days (lag-adjusted)`,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `\n${bingBlocks.join('\n\n')}`,
        },
      },
      {
        type: 'divider',
      },
    );
  }

  try {
    const response = await axios.post(slackUrl, slackPayload, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
    });
    console.log(`✅ Consolidated Slack report sent successfully for ${name}`);
    console.log(`📤 Slack response status: ${response.status}`);
    console.log(`📤 Slack response data:`, response.data);
  } catch (error: any) {
    console.error(
      `❌ Failed to send consolidated Slack report for ${name}:`,
      error,
    );

    if (error.response) {
      console.error(`❌ Slack API Error Status: ${error.response.status}`);
      console.error(`❌ Slack API Error Headers:`, error.response.headers);
      console.error(`❌ Slack API Error Data:`, error.response.data);
    } else if (error.request) {
      console.error(`❌ No response received from Slack:`, error.request);
    } else {
      console.error(`❌ Error setting up Slack request:`, error.message);
    }

    console.error(`❌ Full error object:`, JSON.stringify(error, null, 2));

    // Don't throw the error - continue processing other platforms
    console.log(`⚠️ Continuing with other platforms despite Slack error...`);
  }

  await sleep(1000);
}

/**
 * Sends a specific alert for misconfigured campaigns.
 */
export async function sendMisfitCampaignAlert(
  slackUrl: string,
  campaigns: CampaignData[],
  title: string,
  labelName: string,
  CONFIG: any,
): Promise<void> {
  if (!campaigns || campaigns.length === 0) return;

  const tempPerformance = aggregatePerformance({ temp: campaigns }).temp;
  if (!tempPerformance) return;

  const { spend, revenue } = tempPerformance;
  let text = `There are ${campaigns.length} ${title} for label ${labelName}.\n`;
  text += `${dollar(spend)} spent, ${dollar(revenue)} in revenue.\n`;
  text += campaigns.map((c) => c.name).join('\n');

  const payload = {
    attachments: [
      {
        title: 'This spend is NOT included in the alerts above.',
        title_link:
          'http://ads.google.com Google Ads – Get customers and sell more with online advertising Google Ads – Get customers and sell more with online advertising   ',
        text: text,
        color: '#198e8e',
      },
    ],
  };

  await axios.post(CONFIG.slackTestUrl, payload, {
    headers: { 'Content-Type': 'application/json' },
    timeout: 10000,
  });

  await sleep(1000);
}

/**
 * Core logic to process a single account by discovering labels and matching with DB targets
 */
export async function processAccountWithDiscoveredLabels(
  adsClient: GoogleAdsApi,
  accountId: string,
  config: AccountConfig,
  startDate: string,
  endDate: string,
  lookbackDays: number,
  allDbTargets: Array<{ site_id: number; tier_name: string; target: number | null }>,
  CONFIG: any,
  // The Microsoft account hangs off the website, so every Google Ads account on that site
  // would otherwise report it. Exactly one account per site is given the report.
  ownsBing: boolean,
): Promise<ProcessResult> {
  try {
    console.log(
      `*** STARTING ${config.master_client_name} (${accountId}) - Discovering Labels ***`,
    );

    // 1. Check if website has Slack webhook configured - REQUIRED for all alerts
    if (!config.helper_bot_url) {
      console.log(
        `⚠️ No Slack webhook (helper_bot_url) configured for website ${config.master_client_name} (site_id: ${config.site_id}) - skipping this website's alerts (other websites will still be processed)`,
      );
      return { accountId, status: 'OK', alertsSent: 0, label: 'no_webhook' };
    }

    // 2. Check if website has ads account IDs (only skip if no accounts at all)
    if (!config.google_ads && !config.bing_ads) {
      console.log(
        `⚠️ No Google Ads or Bing Ads account configured for website ${config.master_client_name} (site_id: ${config.site_id}) - skipping this website's alerts (other websites will still be processed)`,
      );
      return { accountId, status: 'OK', alertsSent: 0, label: 'no_ads_accounts' };
    }

    // Set Slack URL to the client's webhook (or test URL for debugging)
    let slackUrl: string = config.helper_bot_url;

    // DEBUG: Force use of test URL for debugging - remove this after testing
    // slackUrl = CONFIG.slackTestUrl;
    // console.log(`🔧 DEBUG: Using test Slack URL for debugging: ${slackUrl}`);

    // 3. Check if Google Ads account end date is past
    const today = new Date();
    let isGoogleExpired = false;
    if (config.google_end_date) {
      const googleEndDate = new Date(config.google_end_date);
      if (googleEndDate < today) {
        console.log(
          `⚠️ Google Ads account end date (${config.google_end_date}) is past for ${config.master_client_name} - will skip Google alerts`,
        );
        isGoogleExpired = true;
      }
    }

    // 4. Check if Bing Ads account end date is past
    let isBingExpired = false;
    if (config.bing_end_date) {
      const bingEndDate = new Date(config.bing_end_date);
      if (bingEndDate < today) {
        console.log(
          `⚠️ Bing Ads account end date (${config.bing_end_date}) is past for ${config.master_client_name} - will skip Bing alerts`,
        );
        isBingExpired = true;
      }
    }

    // If both platforms are expired, skip entirely
    if (isGoogleExpired && isBingExpired) {
      console.log(
        `⚠️ Both Google and Bing accounts are expired for ${config.master_client_name} - skipping all alerts`,
      );
      return { accountId, status: 'OK', alertsSent: 0, label: 'all_expired' };
    }
    let alertsSent = 0;
    let combinedAlerts: { [key: string]: any } = {}; //consist alert data for google and bing platform

    // 5. Fetch Time Lag Data
    const timeLagCoef = await getTimeLagCoefficient(accountId, lookbackDays);

    // 6. Get all labels from Google Ads (both reporting and others)
    const googleLabels = await getAllLabelsFromGoogleAds(adsClient, accountId, CONFIG);

    // 7. Get all labels from Bing Ads (both reporting and others).
    // A fetch failure here only rules Microsoft out — Google still reports, and the
    // Slack message says Microsoft was unavailable rather than quietly omitting it.
    let bingUnavailable = false;
    let bingUnavailableReason = '';
    let bingLabels: { reportingLabels: string[]; otherLabels: string[] } = {
      reportingLabels: [],
      otherLabels: [],
    };
    if (ownsBing) {
      try {
        bingLabels = await getAllLabelsFromBingAds(config, startDate, endDate);
      } catch (error) {
        if (error instanceof BingReportUnavailableError) {
          bingUnavailable = true;
          bingUnavailableReason = error.message;
          console.error(`❌ ${error.message}`);
        } else {
          throw error;
        }
      }
    }

    // 8. Combine all discovered labels (both types)
    const allDiscoveredLabels = Array.from(
      new Set([
        ...googleLabels.reportingLabels,
        ...googleLabels.otherLabels,
        ...bingLabels.reportingLabels,
        ...bingLabels.otherLabels,
      ]),
    );

    console.log(
      `📊 Total discovered labels for ${config.master_client_name}:`,
      allDiscoveredLabels,
    );

    // 9. Filter labels - process ALL discovered labels (with and without DB targets)
    console.log(
      `🔍 Looking for site_id: "${config.site_id}" (type: ${typeof config.site_id}) for ${config.master_client_name}`,
    );
    console.log(
      `🔍 Available site_ids in allDbTargets:`,
      [...new Set(allDbTargets.map((t) => `${t.site_id}(${typeof t.site_id})`))].slice(0, 10),
    );

    const siteDbTargets = allDbTargets.filter(
      (target) => target.site_id.toString() === config.site_id.toString(),
    );
    console.log(
      `🔍 Site ${config.site_id} DB targets for ${config.master_client_name}:`,
      siteDbTargets.map((t) => t.tier_name),
    );
    console.log(`🔍 Discovered labels for ${config.master_client_name}:`, allDiscoveredLabels);

    // Process ALL discovered labels (both with and without targets)
    const validLabels = allDiscoveredLabels;

    console.log(`📊 Labels to process for ${config.master_client_name}:`, validLabels);

    if (validLabels.length === 0) {
      console.log(`⚠️ No labels found in ads platforms for ${config.master_client_name}`);
      return { accountId, status: 'OK', alertsSent: 0, label: 'none' };
    }

    // 10. Separate labels into reporting and other categories
    const reportingLabels = validLabels.filter((label) =>
      siteDbTargets.some((target) => target.tier_name === label),
    );
    const otherLabels = validLabels.filter(
      (label) => !siteDbTargets.some((target) => target.tier_name === label),
    );

    console.log(`📊 Reporting labels for ${config.master_client_name}:`, reportingLabels);
    console.log(`📊 Other labels for ${config.master_client_name}:`, otherLabels);

    // 11. Process Google Ads - collect all labels and send one consolidated report
    if (!isGoogleExpired) {
      try {
        console.log(`📊 Processing Google Ads for ${config.master_client_name}`);

        let allGooglePerformanceData: Record<string, PerformanceData> = {};
        let allGoogleMisfitCampaigns: CampaignData[] = [];

        // Process all reporting labels for Google Ads
        for (const labelName of reportingLabels) {
          const existsInGoogle = [
            ...googleLabels.reportingLabels,
            ...googleLabels.otherLabels,
          ].includes(labelName);
          if (existsInGoogle) {
            const labelTarget = siteDbTargets.find((target) => target.tier_name === labelName);
            if (labelTarget) {
              const labelReportingTargets = [{ tier_name: labelName, target: labelTarget.target }];
              const googleCampaigns = await getGoogleAdsCampaignsForLabel(
                adsClient,
                accountId,
                startDate,
                endDate,
                labelName,
                labelReportingTargets,
                CONFIG,
              );

              if (googleCampaigns[labelName]) {
                const labelPerformance = aggregatePerformance({
                  [labelName]: googleCampaigns[labelName],
                });
                if (labelPerformance[labelName]) {
                  allGooglePerformanceData[labelName] = labelPerformance[labelName];
                }
              }

              // Collect misfit campaigns
              if (googleCampaigns.other.length > 0) {
                allGoogleMisfitCampaigns.push(...googleCampaigns.other);
              }
            }
          }
        }

        // Reporting labels in the account with no saved target. Their campaigns fall out of
        // both their own segment and Uncategorized, so without this they vanish silently.
        const unmatchedGoogleNames = findUnmatchedLabels(
          googleLabels.reportingLabels,
          siteDbTargets,
        );
        const unmatchedGoogle: UnmatchedLabelPerformance[] = [];

        for (const labelName of unmatchedGoogleNames) {
          try {
            const campaigns = await getGoogleAdsCampaignsForLabel(
              adsClient,
              accountId,
              startDate,
              endDate,
              labelName,
              [{ tier_name: labelName, target: null }],
              CONFIG,
            );
            const forLabel = campaigns[labelName];
            const performance = forLabel
              ? aggregatePerformance({ [labelName]: forLabel })[labelName]
              : undefined;
            unmatchedGoogle.push({
              label: labelName,
              spend: performance?.spend || 0,
              revenue: (performance?.revenue || 0) * timeLagCoef,
            });
          } catch (error) {
            console.error(
              `❌ Could not fetch performance for unmatched label ${labelName}:`,
              error,
            );
            unmatchedGoogle.push({ label: labelName, spend: 0, revenue: 0 });
          }
        }

        // Get truly uncategorized campaigns (campaigns with NO reporting labels)
        const { uncategorized: uncategorizedCampaigns, nonStatBid: nonStatBidGoogle } =
          await getGoogleAdsUncategorizedCampaigns(
            adsClient,
            accountId,
            startDate,
            endDate,
            googleLabels.reportingLabels,
            CONFIG,
          );

        // Add uncategorized campaigns if they exist
        if (uncategorizedCampaigns.length > 0) {
          const totalSpend = uncategorizedCampaigns.reduce(
            (sum, campaign) => sum + campaign.cost,
            0,
          );
          const totalRevenue = uncategorizedCampaigns.reduce(
            (sum, campaign) => sum + campaign.revenue,
            0,
          );

          allGooglePerformanceData['Uncategorized'] = {
            spend: totalSpend,
            revenue: totalRevenue,
            campaigns: uncategorizedCampaigns,
          };
          console.log(
            `📋 Added ${uncategorizedCampaigns.length} truly uncategorized Google campaigns with $${totalSpend.toFixed(2)} spend`,
          );
        }

        // Add non-StatBid campaigns as their own line if they exist
        if (nonStatBidGoogle.length > 0) {
          allGooglePerformanceData['Non-StatBid'] = {
            spend: nonStatBidGoogle.reduce((sum, campaign) => sum + campaign.cost, 0),
            revenue: nonStatBidGoogle.reduce((sum, campaign) => sum + campaign.revenue, 0),
            campaigns: nonStatBidGoogle,
          };
          console.log(
            `📋 Added ${nonStatBidGoogle.length} non-StatBid Google campaigns as their own line`,
          );
        }

        // Send single consolidated Google Ads report if there's any data, or if there are
        // unmatched labels worth flagging even when there is nothing else to report.
        if (Object.keys(allGooglePerformanceData).length > 0 || unmatchedGoogle.length > 0) {
          combinedAlerts['Google'] = {
            slackUrl,
            config,
            platform: 'Google Ads',
            allPerformanceData: allGooglePerformanceData,
            unmatchedLabels: unmatchedGoogle,
            timeLagCoef,
            lookbackDays,
            CONFIG,
          };
        }

        // Send misfit campaigns alert if any
        if (allGoogleMisfitCampaigns.length > 0) {
          await sendMisfitCampaignAlert(
            slackUrl,
            allGoogleMisfitCampaigns,
            'StatBid campaigns without proper tier naming',
            'Google Ads',
            CONFIG,
          );
          alertsSent++;
        }
      } catch (error) {
        console.error(`❌ Error processing Google Ads for ${config.master_client_name}:`, error);
      }
    }

    // 12. Process Bing Ads - collect all labels and send one consolidated report.
    // Skipped when label discovery already established Microsoft is unreachable: every
    // fetch below requests the same report, so retrying them would just multiply the
    // load against an API that is already failing.
    if (ownsBing && !isBingExpired && !bingUnavailable) {
      try {
        console.log(`📊 Processing Bing Ads for ${config.master_client_name}`);

        let allBingPerformanceData: Record<string, PerformanceData> = {};

        // Process all reporting labels for Bing Ads
        for (const labelName of reportingLabels) {
          const existsInBing = [...bingLabels.reportingLabels, ...bingLabels.otherLabels].includes(
            labelName,
          );
          if (existsInBing) {
            const bingPerformance = await getBingPerformance(config, startDate, endDate, labelName);

            if (bingPerformance[labelName]) {
              allBingPerformanceData[labelName] = bingPerformance[labelName];
            }
          }
        }

        const unmatchedBingNames = findUnmatchedLabels(bingLabels.reportingLabels, siteDbTargets);
        const unmatchedBing: UnmatchedLabelPerformance[] = [];

        for (const labelName of unmatchedBingNames) {
          try {
            const performance = (
              await getBingPerformance(config, startDate, endDate, labelName)
            )[labelName];
            unmatchedBing.push({
              label: labelName,
              spend: performance?.spend || 0,
              revenue: (performance?.revenue || 0) * timeLagCoef,
            });
          } catch (error) {
            // An unreachable API is not a $0 label — let it surface as unavailability.
            if (error instanceof BingReportUnavailableError) throw error;
            console.error(
              `❌ Could not fetch Bing performance for unmatched label ${labelName}:`,
              error,
            );
            unmatchedBing.push({ label: labelName, spend: 0, revenue: 0 });
          }
        }

        // Get truly uncategorized campaigns (campaigns with NO reporting labels)
        const { uncategorized: uncategorizedBingCampaigns, nonStatBid: nonStatBidBing } =
          await getBingUncategorizedCampaigns(
            config,
            startDate,
            endDate,
            bingLabels.reportingLabels,
          );

        // Add uncategorized campaigns if they exist
        if (uncategorizedBingCampaigns.length > 0) {
          const totalSpend = uncategorizedBingCampaigns.reduce(
            (sum, campaign) => sum + campaign.cost,
            0,
          );
          const totalRevenue = uncategorizedBingCampaigns.reduce(
            (sum, campaign) => sum + campaign.revenue,
            0,
          );

          allBingPerformanceData['Uncategorized'] = {
            spend: totalSpend,
            revenue: totalRevenue,
            campaigns: uncategorizedBingCampaigns,
          };
          console.log(
            `📋 Added ${uncategorizedBingCampaigns.length} truly uncategorized Bing campaigns with $${totalSpend.toFixed(2)} spend`,
          );
        }

        // Add non-StatBid campaigns as their own line if they exist
        if (nonStatBidBing.length > 0) {
          allBingPerformanceData['Non-StatBid'] = {
            spend: nonStatBidBing.reduce((sum, campaign) => sum + campaign.cost, 0),
            revenue: nonStatBidBing.reduce((sum, campaign) => sum + campaign.revenue, 0),
            campaigns: nonStatBidBing,
          };
          console.log(
            `📋 Added ${nonStatBidBing.length} non-StatBid Bing campaigns as their own line`,
          );
        }

        // Send single consolidated Bing Ads report if there's any data, or if there are
        // unmatched labels worth flagging even when there is nothing else to report.
        if (Object.keys(allBingPerformanceData).length > 0 || unmatchedBing.length > 0) {
          combinedAlerts['Bing'] = {
            slackUrl,
            config,
            platform: 'Bing Ads',
            allPerformanceData: allBingPerformanceData,
            unmatchedLabels: unmatchedBing,
            timeLagCoef,
            lookbackDays,
            CONFIG,
          };
        }
      } catch (error) {
        if (error instanceof BingReportUnavailableError) {
          bingUnavailable = true;
          bingUnavailableReason = error.message;
          console.error(`❌ ${error.message}`);
        } else {
          console.error(`❌ Error processing Bing Ads for ${config.master_client_name}:`, error);
        }
      }
    }

    // send combined report for google and bing
    if (Object.keys(combinedAlerts).length > 0 || bingUnavailable) {
      console.log(`📊 Sending combined report for ${config.master_client_name}`);
      await sendSlackAlert(combinedAlerts, {
        unavailable: bingUnavailable,
        config,
        slackUrl,
        lookbackDays,
      });
    }

    console.log(
      `*** FINISHED ${config.master_client_name} (${accountId}) - Processed ${validLabels.length} labels ***`,
    );
    if (bingUnavailable) {
      console.error(
        `⚠️ ${config.master_client_name}: reported without Microsoft data — ${bingUnavailableReason}`,
      );
    }
    return {
      accountId,
      status: 'OK',
      alertsSent,
      label: `${validLabels.length} labels`,
      bingUnavailable,
    };
  } catch (error) {
    console.error(`Failed to process account ${accountId}:`, error);
    return {
      accountId,
      status: 'FAILED',
      error: error instanceof Error ? error.message : 'Unknown error',
      label: 'discovery',
    };
  }
}
