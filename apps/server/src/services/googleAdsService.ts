// apps/server/src/services/googleAdsService.ts

import { GoogleAdsApi, Customer } from 'google-ads-api';
import { 
  AdPlatformFilters, 
  AdMetrics,
  ChartData
} from '@argos/types';
import { argosPool } from '../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../config/env';
import { log } from '../utils/log';


/**
 * Service for interacting with the Google Ads API
 */
class GoogleAdsApiService {
  private client: GoogleAdsApi;

  private managerCustomerId: string;
  private refreshToken: string;

  constructor() {
    // Initialize Google Ads API client
    this.client = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });

    // Store manager account ID and refresh token
    this.managerCustomerId = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '';
    this.refreshToken = env.GOOGLE_ADS_REFRESH_TOKEN || '';

  }

/**
 * Initialize the API client connection on server startup
 * This helps avoid the connection delay on first request
 */
public async initializeConnection(): Promise<void> {
  try {
    log.info('googleAdsService', 'Pre-initializing Google Ads API connection...');
    
    // Simply create a client instance to establish connection
    this.client = new GoogleAdsApi({
      client_id: env.GOOGLE_ADS_CLIENT_ID,
      client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
      developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    });
    
    // Create a manager customer instance
    const customer = this.client.Customer({
      customer_id: this.managerCustomerId,
      refresh_token: this.refreshToken
    });
    
    // Start the periodic ping to keep connection alive
    this.startConnectionPing();
    
    log.info('googleAdsService', 'Google Ads API connection pre-initialized successfully');
  } catch (error) {
    log.error('googleAdsService', 'Error pre-initializing Google Ads API connection:', error);
    // Don't rethrow - we don't want to crash the server startup
  }
}

/**
 * Start a periodic ping to keep the connection alive
 * This reduces the latency on real user requests
 */
private startConnectionPing(): void {
  // Ping every 10 minutes to keep connection warm
  const PING_INTERVAL = 10 * 60 * 1000; // 10 minutes in milliseconds
  
 
  // Set up interval for periodic pings
  setInterval(async () => {
    try {
      await this.pingConnection();
    } catch (error) {
      log.error('googleAdsService', 'Error during Google Ads API ping:', error);
    }
  }, PING_INTERVAL);
}

/**
 * Ping the Google Ads API to keep connection alive
 */
private async pingConnection(): Promise<void> {
  try {
    // Ping with a lightweight query that applies to all accounts
    log.info('googleAdsService', 'Pinging Google Ads API to keep connection alive...');
 
    // Create a simple customer object
    const customer = this.client.Customer({
      customer_id: this.managerCustomerId,
      refresh_token: this.refreshToken
    });
    
    // Simplest possible query just to test connectivity
    const query = `
      SELECT customer.id 
      FROM customer 
      LIMIT 1
    `;
    
    await customer.query(query);
    log.info('googleAdsService', 'Google Ads API ping successful');
  } catch (error) {
    log.error('googleAdsService', 'Google Ads API ping failed:', error);
    
 
  }
}





  /**
   * Get Google Ads campaign data for charts
   */
  public async getGoogleAdsCampaignData(filters: AdPlatformFilters): Promise<AdMetrics[]> {
    try {
      // First, get the Google Ads account IDs associated with the selected website/client
      const accountIds = await this.getAccountIdsForWebsite(filters.websiteId, filters.clientId);
      
      // If no accounts found, return empty result
      if (!accountIds || accountIds.length === 0) {
        log.info('googleAdsService', 'No Google Ads accounts found for the selected filters');
        return [];
      }

      // Fetch metrics data for current period
      const currentPeriodData = await this.fetchGoogleAdsMetrics(
        accountIds,
        filters.startDate,
        filters.endDate,
        filters.labels,
        filters.adFormats
      );

      return currentPeriodData;
    } catch (error) {
      log.error('googleAdsService', 'Error getting Google Ads campaign data:', error);
      throw error;
    }
  }

  /**
   * Get Google Ads account IDs associated with a website or client
   */
  private async getAccountIdsForWebsite(websiteId?: string, clientId?: string): Promise<{accountId: string, siteId: string}[]> {
    try {
      // Remove any date comparison from the query
    
      let query = `
        SELECT g.id as accountId, g.site_id as siteId, g.start_date
        FROM google_accounts g
        JOIN websites s ON g.site_id = s.id
      `;
      
      const whereConditions = [];
      const params: any[] = [];
      
      if (websiteId && websiteId !== 'ALL') {
        whereConditions.push('s.id = ?');
        params.push(websiteId);
      } else if (clientId) {
        whereConditions.push('s.client_id = ?');
        params.push(clientId);
      }
      
      if (whereConditions.length > 0) {
        query += ' WHERE ' + whereConditions.join(' AND ');
      }
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
      
  
      return rows
        .filter(row => row.start_date && row.start_date !== '<NA>')
        .map(row => ({
          accountId: row.accountId.toString(),
          siteId: row.siteId.toString()
        }));
    } catch (error) {
      log.error('googleAdsService', 'Error getting Google Ads account IDs:', error);
      throw error;
    }
  }

  /**
   * Fetch metrics data from Google Ads API for multiple accounts
   */
  private async fetchGoogleAdsMetrics(
    accountIds: {accountId: string, siteId: string}[],
    startDate: string,
    endDate: string,
    tiers: string[] = [],
    adFormats: string[] = []
  ): Promise<AdMetrics[]> {
    log.info('googleAdsService', `Fetching metrics for ${accountIds.length} accounts, date range: ${startDate} to ${endDate}`);
    
    // Initialize results array
    const allResults: AdMetrics[] = [];
    
    // Use date mapping to consolidate metrics by date
    const metricsByDate = new Map<string, AdMetrics>();
    
    // Process each account in parallel
    const promises = accountIds.map(async ({ accountId, siteId }) => {
      try {

        // GAQL query to get campaign metrics
        const query = this.buildGaqlQuery(startDate, endDate, tiers, adFormats);
        
        log.info('googleAdsService', `Using manager ID ${this.managerCustomerId} for account ${accountId}`);
        
        // Get customer for this account with proper hierarchy
        const customer = this.client.Customer({
          customer_id: accountId,
          login_customer_id: this.managerCustomerId, // Set manager account ID as login-customer-id
          refresh_token: this.refreshToken
        });
        
        // Execute query
        log.info('googleAdsService', `Executing query for account ${accountId}...`);
        const results = await customer.query(query);
        log.info('googleAdsService', `Got ${results ? results.length : 0} results for account ${accountId}`);
        
        // Process results for this account
        if (results && results.length > 0) {
          // Log the first result to see its structure
          log.info('googleAdsService', `First result for account ${accountId}:`, JSON.stringify(results[0], null, 2));
          
          // Filter the results by tier and ad format in JavaScript instead of GAQL
          const filteredResults = this.filterResultsByTierAndFormat(results, tiers, adFormats);
          log.info('googleAdsService', `After filtering, ${filteredResults.length} results remain for account ${accountId}`);
          
          return this.processGaqlResults(filteredResults);
        }
        
        return [];
      } catch (error) {
        log.error('googleAdsService', `Error fetching GAQL data for account ${accountId}:`, error);
        // For permission errors, we'll skip this account but continue with others
        return [];
      }
    });
    
    // Wait for all promises to resolve
    const resultsArrays = await Promise.all(promises);
    
    // Combine and aggregate results by date
    for (const results of resultsArrays) {
      log.info('googleAdsService', `Processing result set with ${results.length} metrics`);
      
      for (const metric of results) {
        const dateStr = metric.date;
        
        if (metricsByDate.has(dateStr)) {
          // Aggregate metrics for same date
          const existing = metricsByDate.get(dateStr)!;
          existing.impressions += metric.impressions;
          existing.clicks += metric.clicks;
          existing.cost += metric.cost;
          existing.conversions += metric.conversions;
          existing.conversionValue += metric.conversionValue;
          
          // Recalculate derived metrics after aggregation
          if (existing.impressions > 0) {
            existing.ctr = existing.clicks / existing.impressions;
            existing.cpm = (existing.cost / existing.impressions) * 1000;
          }
          
          if (existing.clicks > 0) {
            existing.cpc = existing.cost / existing.clicks;
            existing.convRate = existing.conversions / existing.clicks;
            existing.vpc = existing.conversionValue / existing.clicks;
          }
          
          if (existing.conversions > 0) {
            existing.cpa = existing.cost / existing.conversions;
            existing.aov = existing.conversionValue / existing.conversions;
          }
          
          if (existing.conversionValue > 0) {
            existing.cos = existing.cost / existing.conversionValue;
            existing.roas = existing.conversionValue / existing.cost;
          }
        } else {
          // Add new date entry
          metricsByDate.set(dateStr, { ...metric });
        }
      }
    }
    
    // Convert map to array and sort by date
    const finalResults = Array.from(metricsByDate.values())
      .sort((a, b) => a.date.localeCompare(b.date));
    
    log.info('googleAdsService', `Returning ${finalResults.length} aggregated metrics`);
    return finalResults;
  }
  
 
/**
 * Filter results by tier and ad format in JavaScript
 * Enhanced with detailed diagnostic logging
 */
private filterResultsByTierAndFormat(results: any[], tiers: string[] = [], adFormats: string[] = []): any[] {
  if (!results || results.length === 0) {
    return [];
  }
  
  log.info('googleAdsService', `Filtering ${results.length} results by tiers and formats`);
  log.info('googleAdsService', 'Requested tiers:', tiers);
  log.info('googleAdsService', 'Requested formats:', adFormats);
  
  // Collect statistics for diagnostic purposes
  const stats = {
    totalRows: results.length,
    channelTypes: new Map<number | string, number>(),
    filterReasons: {
      tierFiltered: 0,
      formatFiltered: 0,
      passedBoth: 0
    },
    tierCounts: new Map<string, number>(),
    formatCounts: new Map<string, number>()
  };
  
  // Count what channel types exist in the raw data
  results.forEach(row => {
    const channelType = row.campaign?.advertising_channel_type;
    if (channelType !== undefined) {
      stats.channelTypes.set(
        channelType, 
        (stats.channelTypes.get(channelType) || 0) + 1
      );
    }
  });
  
  log.info('googleAdsService', 'Channel types distribution in raw data:');
  stats.channelTypes.forEach((count, type) => {
    log.info('googleAdsService', `  Type ${type}: ${count} rows`);
  });
  
  // Enhanced mapping for advertising_channel_type
  // Google Ads API uses numeric values in their API responses
  // https://developers.google.com/google-ads/api/reference/rpc/v14/AdvertisingChannelTypeEnum.AdvertisingChannelType
  const channelTypeMap: Record<string | number, string> = {
    'UNSPECIFIED': 'UNKNOWN',
    'UNKNOWN': 'UNKNOWN',
    '0': 'UNKNOWN',
    'SEARCH': 'SEARCH',
    '1': 'SEARCH',
    '2': 'SEARCH', // Also SEARCH
    'DISPLAY': 'DISPLAY',
    '3': 'DISPLAY',
    'SHOPPING': 'SHOPPING', 
    '4': 'SHOPPING',
    'HOTEL': 'HOTEL',
    '5': 'HOTEL',
    'VIDEO': 'VIDEO',
    '6': 'VIDEO',
    'MULTI_CHANNEL': 'MULTI_CHANNEL',
    '7': 'MULTI_CHANNEL',
    'LOCAL': 'LOCAL',
    '8': 'LOCAL',
    'SMART': 'SMART',
    '9': 'SMART',
    'PERFORMANCE_MAX': 'PERFORMANCE_MAX',
    '10': 'PERFORMANCE_MAX',
    'LOCAL_SERVICES': 'LOCAL_SERVICES',
    '11': 'LOCAL_SERVICES',
    'DISCOVERY': 'DISCOVERY',
    '12': 'DISCOVERY',
    'TRAVEL': 'TRAVEL',
    '13': 'TRAVEL'
  };
  
  const campaignNamePatterns = {
    'Brand': [/\bTier Brand:/, /\bBrand:/i],
    'COS Tier A': [/\bTier A:/],
    'COS Tier B': [/\bTier B:/],
    'COS Tier C': [/\bTier C:/],
    'ExCOS': [/\bTier ExCOS:/, /\bTier Test:/, /\bTier NoCOS:/],
    'Non StatBid': [/^((?!\[SB\]).)*$/] // Matches anything that doesn't contain [SB]
  };
  
  // Perform filtering but with detailed logging
  const filtered = results.filter(row => {
    const campaignName = row.campaign?.name || '';
    const channelTypeRaw = row.campaign?.advertising_channel_type;
    const channelType = channelTypeMap[channelTypeRaw] || 'UNKNOWN';
    
    // For statistics, determine which tier this would match
    for (const [tier, patterns] of Object.entries(campaignNamePatterns)) {
      for (const pattern of patterns) {
        if (pattern.test(campaignName)) {
          stats.tierCounts.set(
            tier, 
            (stats.tierCounts.get(tier) || 0) + 1
          );
          break;
        }
      }
    }
    
    // Count by format
    stats.formatCounts.set(
      channelType, 
      (stats.formatCounts.get(channelType) || 0) + 1
    );
    
    // Perform tier matching
    let tierMatch = tiers.length === 0; // If no tiers specified, all pass
    
    if (!tierMatch) {
      // Check each requested tier
      for (const tier of tiers) {
        let matches = false;
        const patterns = campaignNamePatterns[tier as keyof typeof campaignNamePatterns] || [];
        
        for (const pattern of patterns) {
          if (pattern.test(campaignName)) {
            matches = true;
            break;
          }
        }
        
        if (matches) {
          tierMatch = true;
          break;
        }
      }
    }
    
    // Check ad format match
    let formatMatch = adFormats.length === 0; // If no formats specified, all pass
    
    if (!formatMatch) {
      formatMatch = adFormats.includes(channelType);
    }
    
    // Track filter results for diagnostics
    if (!tierMatch) {
      stats.filterReasons.tierFiltered++;
    }
    
    if (!formatMatch) {
      stats.filterReasons.formatFiltered++;
    }
    
    if (tierMatch && formatMatch) {
      stats.filterReasons.passedBoth++;
      return true;
    }
    
    return false;
  });
  
  // Log detailed statistics to understand filtering
  log.info('googleAdsService', 'Filtering statistics:');
  log.info('googleAdsService', `  Total rows: ${stats.totalRows}`);
  log.info('googleAdsService', `  Rows filtered by tier: ${stats.filterReasons.tierFiltered}`);
  log.info('googleAdsService', `  Rows filtered by format: ${stats.filterReasons.formatFiltered}`);
  log.info('googleAdsService', `  Rows passing both filters: ${stats.filterReasons.passedBoth}`);
  
  log.info('googleAdsService', 'Campaign distribution by tier:');
  stats.tierCounts.forEach((count, tier) => {
    log.info('googleAdsService', `  ${tier}: ${count} campaigns`);
  });
  
  log.info('googleAdsService', 'Campaign distribution by format:');
  stats.formatCounts.forEach((count, format) => {
    log.info('googleAdsService', `  ${format}: ${count} campaigns`);
  });
  
  // Diagnostic check: are we missing any ad formats that exist in the data?
  if (adFormats.length > 0) {
    stats.formatCounts.forEach((count, format) => {
      if (!adFormats.includes(format) && count > 0) {
        log.info('googleAdsService', `⚠️ WARNING: Format "${format}" exists in the data (${count} rows) but is not in the requested formats!`);
      }
    });
  }
  
  return filtered;
}



  /**
   * Build GAQL query with filters
   */
  private buildGaqlQuery(
    startDate: string,
    endDate: string,
    tiers: string[] = [],
    adFormats: string[] = []
  ): string {
    // Base query - add campaign.name to the select to filter by tier names later
    let query = `
      SELECT
        campaign.id,
        campaign.name,
        segments.date,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        campaign.advertising_channel_type
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;
    
    // Add condition that metrics should exist to avoid empty rows
    query += " AND metrics.impressions > 0";

    
    log.info('googleAdsService', 'Built GAQL query:', query);
    return query;
  }
  

/**
 * Process GAQL results into AdMetrics format with enhanced logging
 */
private processGaqlResults(results: any[]): AdMetrics[] {
  if (!results || results.length === 0) {
    return [];
  }

  log.info('googleAdsService', `Processing ${results.length} GAQL results into AdMetrics format`);
  
  // First, group by date to aggregate metrics
  const metricsByDate = new Map<string, AdMetrics>();
  
  results.forEach(row => {
    const date = row.segments?.date || new Date().toISOString().split('T')[0];
    
    if (!metricsByDate.has(date)) {
      metricsByDate.set(date, {
        date,
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionValue: 0,
        accountId: undefined
      });
    }
    
    const metrics = metricsByDate.get(date)!;
    metrics.impressions += Number(row.metrics?.impressions || 0);
    metrics.clicks += Number(row.metrics?.clicks || 0);
    metrics.cost += Number(row.metrics?.cost_micros || 0) / 1000000; // Convert micros to dollars
    metrics.conversions += Number(row.metrics?.conversions || 0);
    metrics.conversionValue += Number(row.metrics?.conversions_value || 0);
  });
  
  // Convert map to array and calculate derived metrics
  const processedMetrics = Array.from(metricsByDate.values()).map(metric => {
    // Calculate derived metrics
    if (metric.impressions > 0) {
      metric.ctr = metric.clicks / metric.impressions;
      metric.cpm = (metric.cost / metric.impressions) * 1000;
    }
    
    if (metric.clicks > 0) {
      metric.cpc = metric.cost / metric.clicks;
      metric.convRate = metric.conversions / metric.clicks;
      metric.vpc = metric.conversionValue / metric.clicks;
    }
    
    if (metric.conversions > 0) {
      metric.cpa = metric.cost / metric.conversions;
      metric.aov = metric.conversionValue / metric.conversions;
    }
    
    if (metric.conversionValue > 0) {
      metric.cos = metric.cost / metric.conversionValue;
      metric.roas = metric.conversionValue / metric.cost;
    }
    
    return metric;
  });
  
  // Log summary statistics for the processed metrics
  if (processedMetrics.length > 0) {
    let totalClicks = 0;
    let totalImpressions = 0;
    let totalCost = 0;
    
    processedMetrics.forEach(metric => {
      totalClicks += metric.clicks;
      totalImpressions += metric.impressions;
      totalCost += metric.cost;
    });
    
    log.info('googleAdsService', 'Processed metrics summary:');
    log.info('googleAdsService', `  Date range: ${processedMetrics[0]!.date} to ${processedMetrics[processedMetrics.length-1]!.date}`);
    log.info('googleAdsService', `  Total days: ${processedMetrics.length}`);
    log.info('googleAdsService', `  Total clicks: ${totalClicks}`);
    log.info('googleAdsService', `  Total impressions: ${totalImpressions}`);
    log.info('googleAdsService', `  Total cost: $${totalCost.toFixed(2)}`);
    log.info('googleAdsService', `  Average daily clicks: ${(totalClicks / processedMetrics.length).toFixed(2)}`);
  }
  
  // Sort by date and return
  return processedMetrics.sort((a, b) => a.date.localeCompare(b.date));
}


}

export const googleAdsApiService = new GoogleAdsApiService();

