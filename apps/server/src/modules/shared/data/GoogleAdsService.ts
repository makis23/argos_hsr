// apps/server/src/modules/shared/data/GoogleAdsService.ts
import { AdPlatformFilters, AdMetrics } from '@argos/types';
import { GoogleAdsAuth } from '../../../config/googleAdsAuth';
import argosPool from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../config/env';
import { enums } from 'google-ads-api';
import { log } from '../../../utils/log';

interface GoogleAdsDataOptions {
  includeDetail?: boolean;
  aggregateByDate?: boolean;
  enableCosTrendlineMode?: boolean;
  enableSemSummaryMode?: boolean;
}

export class SharedGoogleAdsService {
  private static instance: SharedGoogleAdsService;

  private constructor() {}

  public static getInstance(): SharedGoogleAdsService {
    if (!SharedGoogleAdsService.instance) {
      SharedGoogleAdsService.instance = new SharedGoogleAdsService();
    }
    return SharedGoogleAdsService.instance;
  }

  /**
   * Main method to fetch Google Ads data 
   */
  public async fetchGoogleAdsData(
    filter: AdPlatformFilters, 
    options: GoogleAdsDataOptions = {}
  ): Promise<any[]> {
    try {
      log.info('GoogleAds', `Fetching data for website: ${filter.websiteId}, client: ${filter.clientId}`);
      
      const accounts = await this.getGoogleAdsAccounts(filter.websiteId, filter.clientId);
      
      if (accounts.length === 0) {
        log.info('GoogleAds', `No Google Ads accounts found for ${filter.websiteId === 'ALL' ? 'all websites' : `website ${filter.websiteId}`}`);
        return [];
      }

      log.info('GoogleAds', `Found ${accounts.length} account(s)`);

      log.info('GoogleAds', `Found ${accounts.length} account(s)`);

      // Combine all data from regular campaigns and PMax
      let allData: any[] = [];
      
      for (const account of accounts) {
        // Fetch regular campaign data
        const regularData = await this.fetchRegularCampaignData(account, filter);
        allData = allData.concat(regularData);
        
        // Fetch PMax data
        const pmaxData = await this.fetchPmaxData(account, filter);
        allData = allData.concat(pmaxData);
      }

      // Apply aggregation if needed
      let data: any[] = [];
      if (options.aggregateByDate) {
        data = this.aggregateByDate(allData);
      } else {
        data = allData;
      }

      log.info('GoogleAds', `Retrieved ${data.length} data points`);

  

      log.info('GoogleAds', `After client processing: ${data.length} data points`);

      return data;
    } catch (error) {
      log.error('GoogleAds', 'Error fetching data:', error);
      return [];
    }
  }


  /**
   * Fetch regular campaign data (non-PMax)
   */
  private async fetchRegularCampaignData(account: any, filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('GoogleAds', `Fetching regular campaign data for account ${account.googleAccountId}`);
      
      const query = `
        SELECT
          campaign.id,
          campaign.name,
          campaign.status,
          campaign.advertising_channel_type,
          segments.date,
          metrics.impressions,
          metrics.clicks,
          metrics.cost_micros,
          metrics.conversions,
          metrics.conversions_value
        FROM campaign
        WHERE segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
        AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'
      `;

      log.info('GoogleAds', 'Executing regular campaign query:', query);

      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const results = await customer.query(query).catch(error => {
        log.error('GoogleAds', `Error executing regular campaign query for account ${account.googleAccountId}:`, error);
        log.error('GoogleAds', 'Error type:', typeof error);
        log.error('GoogleAds', 'Error message:', error?.message || 'No message');
        log.error('GoogleAds', 'Error details:', error?.details || 'No details');
        log.error('GoogleAds', 'Full error object:', JSON.stringify(error, null, 2));
        return [];
      });

      log.info('GoogleAds', `Regular campaign query returned ${results?.length || 0} results`);
      return this.processResults(results, account);
    } catch (error) {
      log.error('GoogleAds', `Error in fetchRegularCampaignData for account ${account.googleAccountId}:`, error);
      return [];
    }
  }

  /**
   * Fetch Performance Max data 
   */
  private async fetchPmaxData(account: any, filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('GoogleAds', `Fetching PMax data for account ${account.googleAccountId}`);
      
      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      // Query PMax campaign data
      const pmaxQuery = `
        SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date, 
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value 
        FROM campaign 
        WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
      `;
      
      log.info('GoogleAds', 'Executing PMax campaign query:', pmaxQuery);
      
      const pmaxData = await customer.query(pmaxQuery).catch(error => {
        log.error('GoogleAds', `Error executing PMax campaign query for account ${account.googleAccountId}:`, error);
        log.error('GoogleAds', 'PMax Error type:', typeof error);
        log.error('GoogleAds', 'PMax Error message:', error?.message || 'No message');
        log.error('GoogleAds', 'PMax Error details:', error?.details || 'No details');
        log.error('GoogleAds', 'PMax Full error object:', JSON.stringify(error, null, 2));
        return [];
      });
      
      log.info('GoogleAds', `PMax campaign query returned ${pmaxData?.length || 0} results`);
      
      if (pmaxData.length === 0) {
        return [];
      }
      
      // Query shopping data
      const shoppingQuery = `
        SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date, 
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value
        FROM shopping_performance_view
        WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
      `;
      
      log.info('GoogleAds', 'Executing shopping performance query:', shoppingQuery);
      
      const shoppingData = await customer.query(shoppingQuery).catch(error => {
        log.error('GoogleAds', `Error executing shopping view query for account ${account.googleAccountId}:`, error);
        log.error('GoogleAds', 'Shopping Error type:', typeof error);
        log.error('GoogleAds', 'Shopping Error message:', error?.message || 'No message');
        log.error('GoogleAds', 'Shopping Error details:', error?.details || 'No details');
        log.error('GoogleAds', 'Shopping Full error object:', JSON.stringify(error, null, 2));
        return [];
      });
      
      log.info('GoogleAds', `Shopping performance query returned ${shoppingData?.length || 0} results`);
      
      const filteredShoppingData = shoppingData.filter(row => 
        row.metrics && row.metrics.cost_micros && Number(row.metrics.cost_micros) > 0
      );
      
      log.info('GoogleAds', `Filtered shopping data: ${filteredShoppingData.length} records with cost > 0`);
      
      if (filteredShoppingData.length === 0) {
        // No shopping data - return all PMax as PMAX_NoPLA
        log.info('GoogleAds', 'No shopping data found, returning all PMax as PMAX_NoPLA');
        return pmaxData.map(row => this.createProcessedRow(row, account, 'PMAX_NoPLA', 'PERFORMANCE_MAX'));
      }
      
      // Process with R system logic (split PMax into shopping and non-shopping components)
      const googdat1WithPrefix = new Map<string, any>();
      pmaxData.forEach(row => {
        const date = row.segments?.date;
        const campaignId = row.campaign?.id;
        if (date && campaignId) {
          const key = `${date}_${campaignId}`;
          const prefixedRow = {
            'all.date': date,
            'all.campaign.id': campaignId,
            'all.campaign.name': row.campaign?.name,
            'all.campaign.advertisingChannelType': row.campaign?.advertising_channel_type,
            'all.metrics.costMicros': row.metrics?.cost_micros || 0,
            'all.metrics.impressions': row.metrics?.impressions || 0,
            'all.metrics.clicks': row.metrics?.clicks || 0,
            'all.metrics.conversions': row.metrics?.conversions || 0,
            'all.metrics.conversionsValue': row.metrics?.conversions_value || 0
          };
          googdat1WithPrefix.set(key, prefixedRow);
        }
      });
      
      const finalResults: any[] = [];
      
      // Process each shopping row
      for (const shopRow of filteredShoppingData) {
        const date = shopRow.segments?.date;
        const campaignId = shopRow.campaign?.id;
        if (!date || !campaignId) continue;
        
        const key = `${date}_${campaignId}`;
        const allDataRow = googdat1WithPrefix.get(key);
        if (!allDataRow) continue;
        
        const shopMetrics = {
          costMicros: Number(shopRow.metrics?.cost_micros || 0),
          impressions: Number(shopRow.metrics?.impressions || 0),
          clicks: Number(shopRow.metrics?.clicks || 0),
          conversions: Number(shopRow.metrics?.conversions || 0),
          conversionsValue: Number(shopRow.metrics?.conversions_value || 0)
        };
        
        // Calculate impressions like R system
        const allClicks = Number(allDataRow['all.metrics.clicks']);
        const allImpressions = Number(allDataRow['all.metrics.impressions']);
        
        if (allClicks > 0) {
          shopMetrics.impressions = Math.ceil((shopMetrics.clicks / allClicks) * allImpressions);
        }
        
        // Calculate PMax metrics (subtract shopping from total)
        const pmaxMetrics = {
          cost: Number(allDataRow['all.metrics.costMicros']) - shopMetrics.costMicros,
          impressions: allImpressions - shopMetrics.impressions,
          clicks: allClicks - shopMetrics.clicks,
          conversions: Number(allDataRow['all.metrics.conversions']) - shopMetrics.conversions,
          conversion_value: Number(allDataRow['all.metrics.conversionsValue']) - shopMetrics.conversionsValue
        };
        
        // Create shopping component
        const shoppingResult = this.createProcessedRowFromMetrics(
          date, String(campaignId), String(allDataRow['all.campaign.name'] || ''),
          shopMetrics, account, 'SHOPPING', 'SHOPPING'
        );
        
        // Create non-shopping component
        const pmaxResult = this.createProcessedRowFromMetrics(
          date, String(campaignId), String(allDataRow['all.campaign.name'] || ''),
          {
            costMicros: pmaxMetrics.cost,
            impressions: pmaxMetrics.impressions,
            clicks: pmaxMetrics.clicks,
            conversions: pmaxMetrics.conversions,
            conversionsValue: pmaxMetrics.conversion_value
          }, account, 'PMAX_NoPLA', 'PERFORMANCE_MAX'
        );
        
        finalResults.push(shoppingResult, pmaxResult);
        googdat1WithPrefix.delete(key);
      }
      
      // Add remaining unprocessed PMax campaigns
      for (const [key, allDataRow] of googdat1WithPrefix.entries()) {
        const remainingResult = this.createProcessedRowFromMetrics(
          allDataRow['all.date'], String(allDataRow['all.campaign.id']),
          String(allDataRow['all.campaign.name'] || ''),
          {
            costMicros: Number(allDataRow['all.metrics.costMicros']),
            impressions: Number(allDataRow['all.metrics.impressions']),
            clicks: Number(allDataRow['all.metrics.clicks']),
            conversions: Number(allDataRow['all.metrics.conversions']),
            conversionsValue: Number(allDataRow['all.metrics.conversionsValue'])
          }, account, 'PMAX_NoPLA', 'PERFORMANCE_MAX'
        );
        finalResults.push(remainingResult);
      }
      
      log.info('GoogleAds', `PMax processing complete: ${finalResults.length} total records`);
      return finalResults;
    } catch (error) {
      log.error('GoogleAds', `Error in fetchPmaxData for account ${account.googleAccountId}:`, error);
      return [];
    }
  }

  /**
   * Process query results into standardized format
   */
  private processResults(results: any[], account: any): any[] {
    if (!results || results.length === 0) {
      log.info('GoogleAds', `No results to process for account ${account.googleAccountId}`);
      return [];
    }

    log.info('GoogleAds', `Processing ${results.length} results for account ${account.googleAccountId}`);
    return results.map(row => this.createProcessedRow(row, account));
  }


  /**
   * Aggregate data by date 
   */
  private aggregateByDate(data: any[]): AdMetrics[] {
    const dateMap = new Map<string, AdMetrics>();

    data.forEach(item => {
      const date = item.date;
      if (!dateMap.has(date)) {
        dateMap.set(date, {
          date,
          impressions: 0,
          clicks: 0,
          cost: 0,
          conversions: 0,
          conversionValue: 0,
          accountId: undefined
        });
      }

      const existing = dateMap.get(date)!;
      existing.impressions += item.impressions || 0;
      existing.clicks += item.clicks || 0;
      existing.cost += item.cost || 0;
      existing.conversions += item.conversions || 0;
      existing.conversionValue += item.conversionValue || 0;
    });

    // Calculate derived metrics for each date
    const results = Array.from(dateMap.values());
    results.forEach(metric => {
      const derivedMetrics = this.calculateDerivedMetrics(metric);
      Object.assign(metric, derivedMetrics);
    });

    return results.sort((a, b) => a.date.localeCompare(b.date));
  }

  /**
   * Get Google Ads accounts
   */
  async getGoogleAdsAccounts(websiteId?: string, clientId?: string): Promise<any[]> {
    try {
      log.info('GoogleAds', `Getting accounts for websiteId: ${websiteId}, clientId: ${clientId}`);
      
      let query = `
        SELECT
          g.id as googleAccountId,
          g.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName,
          g.start_date
        FROM google_accounts g
        JOIN websites s ON g.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE g.start_date IS NOT NULL AND g.end_date IS NULL
      `;
  
      const params: any[] = [];
  
      if (websiteId && websiteId !== 'ALL') {
        // Specific website - filter by websiteId
        query += ' AND s.id = ?';
        params.push(websiteId);
      } else if (clientId) {
        // 'ALL' websites - filter by clientId
        query += ' AND c.id = ?';
        params.push(clientId);
      }
  
      log.info('GoogleAds', 'Executing account query:', query.replace(/\s+/g, ' '));
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
  
      // Filter out accounts with '<NA>' string as start_date
      const validRows = rows.filter(row => {
        if (typeof row.start_date === 'string') {
          return row.start_date !== '<NA>';
        }
        return true;
      });
  
      // IMPORTANT: When websiteId='ALL', deduplicate by googleAccountId
      // Multiple websites may share the same Google Ads account
      if (websiteId === 'ALL' && clientId) {
        const uniqueAccounts = new Map<string, any>();
        
        validRows.forEach(row => {
          const accountId = row.googleAccountId;
          if (!uniqueAccounts.has(accountId)) {
            uniqueAccounts.set(accountId, row);
          }
        });
        
        const dedupedAccounts = Array.from(uniqueAccounts.values());
        log.info('GoogleAds', `Found ${validRows.length} account-website combinations, deduplicated to ${dedupedAccounts.length} unique accounts`);
        
        return dedupedAccounts;
      }
  
      log.info('GoogleAds', `Found ${validRows.length} accounts`);
      return validRows;
    } catch (error) {
      log.error('GoogleAds', 'Error fetching Google Ads accounts:', error);
      throw error;
    }
  }


  /**
   * Calculate derived metrics
   */
  private calculateDerivedMetrics(baseMetrics: {
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    conversionValue: number;
  }): any {
    const { impressions, clicks, cost, conversions, conversionValue } = baseMetrics;
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const cpc = clicks > 0 ? cost / clicks : 0;
    const cpm = impressions > 0 ? (cost / impressions) * 1000 : 0;
    const convRate = clicks > 0 ? conversions / clicks : 0;
    const aov = conversions > 0 ? conversionValue / conversions : 0;
    const vpc = clicks > 0 ? conversionValue / clicks : 0;
    const cpa = conversions > 0 ? cost / conversions : 0;
    const cos = conversionValue > 0 ? cost / conversionValue : 0;
    const roas = cost > 0 ? conversionValue / cost : 0;
    
    return { ctr, cpc, cpm, convRate, aov, vpc, cpa, cos, roas };
  }

  /**
   * Get Google Ads client instance
   */
  private async getGoogleAdsClient(): Promise<GoogleAdsAuth> {
    try {
      log.info('GoogleAds', 'Getting Google Ads client instance');
      const googleAdsAuth = GoogleAdsAuth.getInstance();
      await googleAdsAuth.refreshClient();
      log.info('GoogleAds', 'Successfully got Google Ads client instance');
      return googleAdsAuth;
    } catch (error) {
      log.error('GoogleAds', 'Error getting Google Ads client:', error);
      throw error;
    }
  }

/**
 * Filter and categorize campaigns based on labels
 * - Campaigns with exclude: completely excluded
 * - Campaigns with reporting_: included with prefix stripped
 * - Campaigns without either: categorized as "Uncategorized"
 * - Extracts site_ labels for site-based filtering
 * - Detects campaigns with multiple reporting_ labels (data duplication risk)
 */
private filterAndCategorizeCampaignsByLabels(data: any[], forLabelManagement: boolean = false): { data: any[], multiLabelWarnings: any[] } {
  log.info('GoogleAds', `Filtering ${data.length} campaigns by labels (forLabelManagement: ${forLabelManagement})`);
  
  const result: any[] = [];
  const multiLabelWarnings: any[] = [];
  let excludedCount = 0;
  let reportingCount = 0;
  let uncategorizedCount = 0;
  let multiLabelCount = 0;

  // Track which campaigns have multiple labels to build warnings
  const multiLabelCampaignsSeen = new Set<string>();

  data.forEach(item => {
    const campaignLabels = item.labels || [];
    
    // Check for exclude labels
    const hasExcludeLabel = campaignLabels.some((label: string) => 
      label.startsWith('exclude')
    );
    
    // For label management, DO NOT skip excluded campaigns
    if (hasExcludeLabel && !forLabelManagement) {
      excludedCount++;
      return; // Skip this campaign only for reporting, not for label management
    }

    // Extract reporting_ labels
    const reportingLabels = campaignLabels
      .filter((label: string) => label.startsWith('reporting_'))
      .map((label: string) => label.replace('reporting_', ''));

    // Extract site_ labels
    const siteLabels = campaignLabels
      .filter((label: string) => label.startsWith('site_'))
      .map((label: string) => label.replace('site_', ''));

    // Determine the primary site label (take first one if multiple)
    const siteLabel = siteLabels.length > 0 ? siteLabels[0] : null;

    if (reportingLabels.length > 0) {
      // Detect multi-label campaigns (data duplication risk)
      const hasMultipleLabels = reportingLabels.length > 1;
      
      if (hasMultipleLabels) {
        multiLabelCount++;
        const campaignKey = `${item.campaignId}-${item.date}`;
        
        // Only add one warning entry per unique campaign (not per date row)
        if (!multiLabelCampaignsSeen.has(String(item.campaignId))) {
          multiLabelCampaignsSeen.add(String(item.campaignId));
          multiLabelWarnings.push({
            campaignId: item.campaignId,
            campaignName: item.campaignName,
            accountId: item.accountId,
            labels: reportingLabels,
            message: `Campaign "${item.campaignName}" has ${reportingLabels.length} reporting labels (${reportingLabels.join(', ')}). Its metrics are being counted under each label, which inflates totals.`
          });
        }
      }
      
      // Campaign has reporting labels - create entry for each label
      reportingLabels.forEach((processedLabel: string) => {
        reportingCount++;
        result.push({
          ...item,
          processedLabel: processedLabel,
          siteLabel: siteLabel,
          isUncategorized: false,
          _hasMultipleReportingLabels: hasMultipleLabels,
          _reportingLabelCount: reportingLabels.length,
          _allReportingLabels: reportingLabels
        });
      });
    } else {
      // Campaign has no reporting labels - categorize as Uncategorized
      uncategorizedCount++;
      result.push({
        ...item,
        processedLabel: 'Uncategorized',
        siteLabel: siteLabel,
        isUncategorized: true,
        _hasMultipleReportingLabels: false,
        _reportingLabelCount: 0,
        _allReportingLabels: []
      });
    }
  });

  log.info('GoogleAds', 'Label filtering complete:');
  log.info('data', `  - Excluded (exclude): ${excludedCount}`);
  log.info('data', `  - Reporting campaigns: ${reportingCount}`);
  log.info('data', `  - Uncategorized campaigns: ${uncategorizedCount}`);
  log.info('data', `  - Multi-label campaigns (duplication risk): ${multiLabelCount} data rows from ${multiLabelCampaignsSeen.size} unique campaigns`);
  log.info('data', `  - Total output records: ${result.length}`);

  if (multiLabelWarnings.length > 0) {
    log.warn('GoogleAds', `⚠️ DATA QUALITY WARNING: ${multiLabelWarnings.length} campaign(s) have multiple reporting_ labels. This causes their metrics to be double-counted across labels:`);
    multiLabelWarnings.forEach(w => {
      log.warn('data', `  - Campaign "${w.campaignName}" (ID: ${w.campaignId}): labels [${w.labels.join(', ')}]`);
    });
  }

  return { data: result, multiLabelWarnings };
}



/**
 * Apply site label filtering based on selected website
 * Filters campaigns to match the selected website's ID via site_ labels
 * ONLY applies to specific clients: 1389 (Weaver)
 */
private async applySiteLabelFilter(data: any[], websiteId?: string, clientId?: string, mode: 'strict' | 'inclusive' = 'strict'): Promise<any[]> {
  // Check if this client requires site label filtering
  const requiresSiteFiltering = clientId === '1389';
  
  if (!requiresSiteFiltering) {
    log.info('GoogleAds', `Client ${clientId} does not require site label filtering, returning all data`);
    return data;
  }

  log.info('GoogleAds', `Client ${clientId} requires site label filtering`);

  // Handle "ALL" websites case
  if (!websiteId || websiteId === 'ALL') {
    log.info('GoogleAds', `Filtering for ALL websites of client ${clientId}`);
    
    // Get all website IDs for this client
    const query = `
      SELECT id FROM websites WHERE client_id = ?
    `;
    const [rows] = await argosPool.query<RowDataPacket[]>(query, [clientId]);
    const clientWebsiteIds = rows.map(row => String(row.id));
    
    log.info('GoogleAds', `Found ${clientWebsiteIds.length} websites for client ${clientId}:`, clientWebsiteIds);
    
    // Filter campaigns that have site_ labels matching any of the client's websites
    const filtered = data.filter(item => {
      const siteLabel = item.siteLabel;
      
      if (!siteLabel) {
        return false; // Exclude campaigns without site labels
      }
      
      return clientWebsiteIds.includes(siteLabel);
    });
    
    log.info('GoogleAds', `Site filtering for ALL websites: ${data.length} -> ${filtered.length} campaigns`);
    return filtered;
  }

  // Handle specific website
  log.info('GoogleAds', `Applying site label filter for websiteId: ${websiteId} in '${mode}' mode`);
  
  const campaignsWithSiteLabel = data.filter(item => item.siteLabel).length;
  const campaignsWithoutSiteLabel = data.length - campaignsWithSiteLabel;
  
  log.info('GoogleAds', `Campaigns with site_ label: ${campaignsWithSiteLabel}`);
  log.info('GoogleAds', `Campaigns without site_ label: ${campaignsWithoutSiteLabel}`);
  
  const filtered = data.filter(item => {
    const siteLabel = item.siteLabel;
    
    if (mode === 'inclusive') {
      // For label management: include if it has no site label OR the label matches
      return !siteLabel || siteLabel === websiteId;
    } else {
      // Strict mode for reporting: must have a site label AND it must match
      if (!siteLabel) {
        return false;
      }
      return siteLabel === websiteId;
    }
  });

  log.info('GoogleAds', `Site filtering: ${data.length} -> ${filtered.length} campaigns`);
  
  return filtered;
}









/**
 * Fetch Google Ads data with campaign labels included - UPDATED WITH SITE FILTERING
 * Returns { data, multiLabelWarnings } when options.returnWarnings is true,
 * otherwise returns data array for backward compatibility.
 */
async fetchGoogleAdsDataWithLabels(filter: AdPlatformFilters, options: any = {}): Promise<any> {
  try {
    log.info('GoogleAds', `Fetching Google Ads data with labels for clientId: ${filter.clientId}, websiteId: ${filter.websiteId}`);

    // Check if this client requires site label filtering
    const requiresSiteFiltering = filter.clientId === '1389';
    let websiteMap = new Map<string, string>();

    // PRE-FETCH WEBSITE MAP for site-filtered clients
    if (requiresSiteFiltering && filter.clientId) {
      log.info('GoogleAds', `Pre-fetching website map for client ${filter.clientId}`);
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT id, name FROM websites WHERE client_id = ?`,
        [filter.clientId]
      );
      const clientWebsites = rows.map(r => ({ id: String(r.id), name: r.name }));
      websiteMap = new Map<string, string>(clientWebsites.map(w => [w.id, w.name]));
      log.info('GoogleAds', `Website map created with ${websiteMap.size} entries.`);
    }
    
    const accounts = await this.getGoogleAdsAccounts(filter.websiteId, filter.clientId);
    log.info('GoogleAds', `Found ${accounts.length} Google Ads accounts`);

    const allResults: any[] = [];

    for (const account of accounts) {
      log.info('GoogleAds', `Processing account ${account.googleAccountId}`);
      
      // Fetch regular campaign data with labels
      const regularData = await this.fetchRegularCampaignDataWithLabels(account, filter, options.includeAdNetworkType === true);
      allResults.push(...regularData);
      
      // Fetch PMax data with labels
      const pmaxData = await this.fetchPmaxDataWithLabels(account, filter, options.includeAdNetworkType === true);
      allResults.push(...pmaxData);
    }

    log.info('GoogleAds', `Total results before filtering: ${allResults.length}`);
    
    // Apply label-based filtering and categorization
    const { data: filteredResults, multiLabelWarnings } = this.filterAndCategorizeCampaignsByLabels(
      allResults, 
      options.forLabelManagement || false
    );
    
    log.info('GoogleAds', `After label filtering: ${filteredResults.length}`);
    
    // Apply site label filtering with mode selection - PASS clientId
    const filterMode = options.forLabelManagement ? 'inclusive' : 'strict';
    const siteFilteredResults = await this.applySiteLabelFilter(
      filteredResults, 
      filter.websiteId, 
      filter.clientId,
      filterMode
    );
    
   
    // Use the pre-fetched map to correct websiteId and websiteName based on siteLabel
    if (requiresSiteFiltering && siteFilteredResults.length > 0) {
      log.info('GoogleAds', `Correcting websiteId and websiteName based on siteLabel for ${siteFilteredResults.length} rows...`);
      let correctedCount = 0;
      siteFilteredResults.forEach(row => {
        if (row.siteLabel) {
          const websiteName = websiteMap.get(row.siteLabel);
          if (websiteName) {
            row.websiteId = row.siteLabel; 
            row.websiteName = websiteName;
           
            row.website = websiteName; 
            correctedCount++;
          }
        }
      });
      log.info('GoogleAds', `Corrected ${correctedCount} rows.`);
    }
    
    log.info('GoogleAds', `Final results after site filtering: ${siteFilteredResults.length}`);
    
    // Return warnings alongside data when requested, otherwise return array for backward compat
    if (options.returnWarnings) {
      return { data: siteFilteredResults, multiLabelWarnings };
    }
    return siteFilteredResults;

  } catch (error) {
    log.error('GoogleAds', 'Error fetching Google Ads data with labels:', error);
    throw error;
  }
}







/**
 * Fetch regular campaign data with labels (non-PMax)
 */
private async fetchRegularCampaignDataWithLabels(account: any, filter: AdPlatformFilters, includeAdNetworkType: boolean = false): Promise<any[]> {
  try {
  //  console.log(`[GoogleAds] Fetching regular campaign data with labels for account ${account.googleAccountId}`);
    
    const googleAdsAuthInstance = await this.getGoogleAdsClient();
    const customer = googleAdsAuthInstance.getClient().Customer({
      customer_id: account.googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
    });

    // First, get all labels
    const labelsQuery = `SELECT label.id, label.name FROM label`;
    log.info('GoogleAds', 'Fetching all labels:', labelsQuery);
    
    const labelsResults = await customer.query(labelsQuery).catch(error => {
      log.error('GoogleAds', 'Error fetching labels:', error);
      return [];
    });
  //   console.log('labelsResults------>', labelsResults)
    // Create label mapping
    const labelMap = new Map<string, string>();
    labelsResults.forEach((row: any) => {
      if (row.label) {
   
        labelMap.set(String(row.label.id), row.label.name);
      }
    });

    
    // Then get campaign data with label resource names
    const campaignQuery = `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.advertising_channel_type,
        campaign.labels,
        segments.date,${includeAdNetworkType ? '\n        segments.ad_network_type,' : ''}
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
      AND campaign.advertising_channel_type != 'PERFORMANCE_MAX'
    `;

    log.info('GoogleAds', 'Executing regular campaign query:', campaignQuery);

    const campaignResults = await customer.query(campaignQuery).catch(error => {
      log.error('GoogleAds', `Error executing regular campaign query for account ${account.googleAccountId}:`, error);
      return [];
    });

    log.info('GoogleAds', `Regular campaign query returned ${campaignResults?.length || 0} results`);
    
    // Process results and map label IDs to names
   
    return this.processResultsWithLabels(campaignResults, account, labelMap);
  } catch (error) {
    log.error('GoogleAds', `Error in fetchRegularCampaignDataWithLabels for account ${account.googleAccountId}:`, error);
    return [];
  }
}

/**
 * Fetch Performance Max data with labels
 */
private async fetchPmaxDataWithLabels(account: any, filter: AdPlatformFilters, includeAdNetworkType: boolean = false): Promise<any[]> {
  try {
    log.info('GoogleAds', `Fetching PMax data with labels for account ${account.googleAccountId}`);
    
    const googleAdsAuthInstance = await this.getGoogleAdsClient();
    const customer = googleAdsAuthInstance.getClient().Customer({
      customer_id: account.googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
    });

    // Get labels first
    const labelsQuery = `SELECT label.id, label.name FROM label`;
    const labelsResults = await customer.query(labelsQuery).catch(error => {
      log.error('GoogleAds', 'Error fetching labels for PMax:', error);
      return [];
    });

    const labelMap = new Map<string, string>();
    labelsResults.forEach((row: any) => {
      if (row.label) {
    
        labelMap.set(String(row.label.id), row.label.name);
      }
    });

    // Query PMax campaign data
    const pmaxQuery = `
      SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.labels, segments.date, ${includeAdNetworkType ? 'segments.ad_network_type, ' : ''}
      metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value 
      FROM campaign 
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
    `;
    
    log.info('GoogleAds', 'Executing PMax campaign query:', pmaxQuery);
    
    const pmaxData = await customer.query(pmaxQuery).catch(error => {
      log.error('GoogleAds', 'Error executing PMax query:', error);
      return [];
    });

    log.info('GoogleAds', `PMax campaign query returned ${pmaxData?.length || 0} results`);

    // Process PMax results with label mapping
  
    return this.processResultsWithLabels(pmaxData, account, labelMap);
  } catch (error) {
    log.error('GoogleAds', `Error in fetchPmaxDataWithLabels for account ${account.googleAccountId}:`, error);
    return [];
  }
}


/**
 * Process query results with labels into standardized format
 */
private processResultsWithLabels(results: any[], account: any, labelMap: Map<string, string>): any[] {
  if (!results || results.length === 0) {
    log.info('GoogleAds', `No results with labels to process for account ${account.googleAccountId}`);
    return [];
  }

  log.info('GoogleAds', `Processing ${results.length} results with labels for account ${account.googleAccountId}`);
  return results.map(row => this.createProcessedRowWithLabels(row, account, labelMap));
}


/**
 * Create processed row with labels from API result
 */
private createProcessedRowWithLabels(
  row: any, 
  account: any, 
  labelMap: Map<string, string>,
  adType?: string, 
  campaignType?: string
): any {
  const date = row.segments?.date;
  const campaignId = row.campaign?.id;
  const campaignName = row.campaign?.name || '';
  const campaignLabelResources = row.campaign?.labels || [];

  // Translate label resource names to actual names using the map
  const processedLabels = campaignLabelResources.map((resource: string) => {
    const labelId = resource.split('/').pop()!;
    return labelMap.get(labelId) || resource; // Fallback to resource name if not found
  });

 // console.log(`[GoogleAds DEBUG] Campaign: ${campaignName}, Final Labels:`, processedLabels);

  let finalAdType = adType;
  let finalCampaignType = campaignType;
  
  if (!finalAdType) {
    finalCampaignType = row.campaign?.advertising_channel_type;
    if (finalCampaignType === 'SHOPPING') {
      finalAdType = 'SHOPPING';
    } else if (finalCampaignType === 'PERFORMANCE_MAX') {
      finalAdType = 'PMAX_NoPLA';
    } else {
      finalAdType = 'TEXT/OTHER';
    }
  }

  
  const impressions = Number(row.metrics?.impressions || 0);
  const clicks = Number(row.metrics?.clicks || 0);
  const cost = Number(row.metrics?.cost_micros || 0) / 1000000;
  const conversions = Number(row.metrics?.conversions || 0);
  const conversionValue = Number(row.metrics?.conversions_value || 0);

  const derivedMetrics = this.calculateDerivedMetrics({
    impressions, clicks, cost, conversions, conversionValue
  });

  return {
    date,
    platform: 'google',
    channel: 'Google Ads', 
    campaignId,
    campaignName,
    labels: processedLabels,
    adType: finalAdType,
    campaignType: finalCampaignType,
    tier: '',
    clientId: account.clientId,
    clientName: account.clientName,
    websiteId: account.websiteId,
    websiteName: account.websiteName,
    accountId: account.googleAccountId,
    impressions,
    clicks,
    cost,
    conversions,
    conversionValue,
    ...(row.segments?.ad_network_type !== undefined && row.segments?.ad_network_type !== null
      ? { adNetworkType: enums.AdNetworkType[row.segments.ad_network_type as number] ?? String(row.segments.ad_network_type) }
      : {}),
    ...derivedMetrics
  };
}

/**
 * Create processed row from API result
 */
private createProcessedRow(
  row: any, 
  account: any, 
  adType?: string, 
  campaignType?: string
): any {
  const date = row.segments?.date;
  const campaignId = row.campaign?.id;
  const campaignName = row.campaign?.name || '';

  let finalAdType = adType;
  let finalCampaignType = campaignType;
  
  if (!finalAdType) {
    finalCampaignType = row.campaign?.advertising_channel_type;
    if (finalCampaignType === 'SHOPPING') {
      finalAdType = 'SHOPPING';
    } else if (finalCampaignType === 'PERFORMANCE_MAX') {
      finalAdType = 'PMAX_NoPLA';
    } else {
      finalAdType = 'TEXT/OTHER';
    }
  }

  const impressions = Number(row.metrics?.impressions || 0);
  const clicks = Number(row.metrics?.clicks || 0);
  const cost = Number(row.metrics?.cost_micros || 0) / 1000000;
  const conversions = Number(row.metrics?.conversions || 0);
  const conversionValue = Number(row.metrics?.conversions_value || 0);

  const derivedMetrics = this.calculateDerivedMetrics({
    impressions, clicks, cost, conversions, conversionValue
  });

  return {
    date,
    platform: 'google',
    channel: 'Google Ads', 
    campaignId,
    campaignName,
    labels: [], 
    adType: finalAdType,
    campaignType: finalCampaignType,
    tier: '',
    clientId: account.clientId,
    clientName: account.clientName,
    websiteId: account.websiteId,
    websiteName: account.websiteName,
    accountId: account.googleAccountId,
    impressions,
    clicks,
    cost,
    conversions,
    conversionValue,
    ...derivedMetrics
  };
}

/**
 * Create processed row from metrics object
 */
private createProcessedRowFromMetrics(
  date: string,
  campaignId: string,
  campaignName: string,
  metrics: any,
  account: any,
  adType: string,
  campaignType: string
): any {
  const cost = metrics.costMicros / 1000000;
  const derivedMetrics = this.calculateDerivedMetrics({
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionsValue
  });

  return {
    date,
    platform: 'google',
    channel: 'Google Ads', 
    campaignId,
    campaignName,
    labels: [], 
    adType,
    campaignType,
    tier: '',
    clientId: account.clientId,
    clientName: account.clientName,
    websiteId: account.websiteId,
    websiteName: account.websiteName,
    accountId: account.googleAccountId,
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionsValue,
    ...derivedMetrics
  };
}
}