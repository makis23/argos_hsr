// apps/server/src/modules/sem/pivot-tables/services/GoogleAdsDimensionalService.ts
/**
 * Service for fetching Google Ads dimensional data
 * Modified to better match the old R system's PMax approach
 */
import { AdPlatformFilters } from '@argos/types';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';

import env from '../../../../config/env';
import { DimensionUtils } from './DimensionUtils';
import { conversionLagService } from './ConversionLagService';
import { log } from '../../../../utils/log';

// Define a simple interface for the PMax data
interface PMaxDataItem {
  all_date: string | undefined;
  all_campaign_id: string | number | undefined;
  all_campaign_name: string | undefined;
  all_advertising_channel_type: string | undefined;
  all_metrics_cost_micros: string | number | undefined;
  all_metrics_impressions: string | number | undefined;
  all_metrics_clicks: string | number | undefined;
  all_metrics_conversions: string | number | undefined;
  all_metrics_conversions_value: string | number | undefined;
  campaign?: any;
  segments?: any;
  metrics?: any;
  processed: boolean;
  [key: string]: any;
}

export class GoogleAdsDimensionalService {
  private readonly dimensionUtils: DimensionUtils;

  constructor() {
    this.dimensionUtils = new DimensionUtils();
  }

  /**
   * Fetch Google Ads dimensional data with modified approach for PMax
   */
  public async fetchDimensionalData(filter: AdPlatformFilters): Promise<any[]> {
    try {
      // Get Google Ads accounts for the specified website or client
      const accounts = await this.getGoogleAdsAccounts(filter.websiteId, filter.clientId);
  
      if (accounts.length === 0) {
        log.info('pivot-tables', `No Google Ads accounts found for ${filter.websiteId === 'ALL' ? `client ${filter.clientId}` : `website ${filter.websiteId}`}`);
        return [];
      }
  
      log.info('pivot-tables', `Found ${accounts.length} Google Ads accounts for ${filter.websiteId === 'ALL' ? `client ${filter.clientId}` : `website ${filter.websiteId}`}`);
  
      // Fetch data for each account
      const allData: any[] = [];
  
      for (const account of accounts) {
        try {
          // Fetch regular campaign data (excluding PMax) - NO BUFFER
          const regularCampaignData = await this.fetchRegularCampaignDataNoBuff(
            account,
            filter
          );
          
          // Fetch PMax data - NO BUFFER
          const pmaxData = await this.fetchPmaxData(
            account,
            filter
          );
  
          allData.push(...regularCampaignData, ...pmaxData);
        } catch (error) {
          log.error('pivot-tables', `Error fetching data for account ${account.googleAccountId}:`, error);
          // Continue with other accounts
        }
      }
  
      const accountIds = [...new Set(allData.map(row => row.accountId))];
      const lagData = await conversionLagService.getGoogleAdsLagData(accountIds);
      log.info('pivot-tables', `Retrieved conversion lag data for ${lagData.length} Google Ads accounts`);
  
      // Apply lag adjustments to all data
      const adjustedData = conversionLagService.applyLagAdjustments(allData, lagData);
  
      return adjustedData;
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Google Ads dimensional data:', error);
      return [];
    }
  }




  /**
   * Fetch data for regular campaigns (excluding Performance Max)
   */
  private async fetchRegularCampaignDataNoBuff(
    account: any,
    filter: AdPlatformFilters
  ): Promise<any[]> {
    try {
      // Use exact date range only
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
  
      log.info('pivot-tables', `Executing regular campaign query for account ${account.googleAccountId}`);
  
      const googleAdsAuthInstance = await this.getGoogleAdsClient();
      const customer = googleAdsAuthInstance.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });
  
      const results = await customer.query(query).catch(error => {
        log.error('pivot-tables', `Error executing regular campaign query: ${error.message}`);
        return [];
      });
  
      log.info('pivot-tables', `Retrieved ${results?.length || 0} regular campaign records for account ${account.googleAccountId}`);
      return this.processResults(results, account);
    } catch (error) {
      log.error('pivot-tables', 'Error fetching regular campaign data:', error);
      return [];
    }
  }


 /**
 * Fetch Performance Max data using exact R system logic
 * FIXED: Match R system rbind behavior exactly
 */
private async fetchPmaxData(
  account: any,
  filter: AdPlatformFilters
): Promise<any[]> {
  try {
    const googleAdsAuthInstance = await this.getGoogleAdsClient();
    const googleAccountId = account.googleAccountId;
    
    const customer = googleAdsAuthInstance.getClient().Customer({
      customer_id: googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
    });

    // 1. Query PMax campaign data (like R: googdat1.raw)
    const pmaxQuery = `
      SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date, 
      metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value 
      FROM campaign 
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
    `;
    
    const pmaxData = await customer.query(pmaxQuery).catch(error => {
      log.error('pivot-tables', `Error executing PMax campaign query: ${error.message}`);
      return [];
    });
    
    if (pmaxData.length === 0) {
      return [];
    }
    
    // 2. Query shopping data (like R: shopdat1.raw)
    const shoppingQuery = `
      SELECT campaign.id, campaign.name, campaign.advertising_channel_type, segments.date, 
      metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value
      FROM shopping_performance_view
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND segments.date BETWEEN '${filter.startDate}' AND '${filter.endDate}'
    `;
    
    const shoppingData = await customer.query(shoppingQuery).catch(error => {
      log.error('pivot-tables', `Error executing shopping view query: ${error.message}`);
      return [];
    });
    
    // Filter shopping data (cost > 0)
    const filteredShoppingData = shoppingData.filter(row => 
      row.metrics && row.metrics.cost_micros && Number(row.metrics.cost_micros) > 0
    );
    
    if (filteredShoppingData.length === 0) {
      // No shopping data - return all PMax as PERFORMANCE_MAX (direct processing)
      const processedData: any[] = [];
      
      pmaxData.forEach(row => {
        const processedRow = {
          date: row.segments?.date,
          campaignId: String(row.campaign?.id || ''),
          campaignName: row.campaign?.name || '',
          advertisingChannelType: 'PERFORMANCE_MAX',
          campaignType: 'PERFORMANCE_MAX',
          tier: this.dimensionUtils.extractTierFromCampaignName(row.campaign?.name || '', account.clientId),
          clientId: account.clientId,
          clientName: account.clientName,
          websiteId: account.websiteId,
          websiteName: account.websiteName,
          accountId: account.googleAccountId,
          impressions: Number(row.metrics?.impressions || 0),
          clicks: Number(row.metrics?.clicks || 0),
          cost: Number(row.metrics?.cost_micros || 0) / 1000000,
          conversions: Number(row.metrics?.conversions || 0),
          conversionValue: Number(row.metrics?.conversions_value || 0),
          ...this.dimensionUtils.calculateDerivedMetrics({
            impressions: Number(row.metrics?.impressions || 0),
            clicks: Number(row.metrics?.clicks || 0),
            cost: Number(row.metrics?.cost_micros || 0) / 1000000,
            conversions: Number(row.metrics?.conversions || 0),
            conversionValue: Number(row.metrics?.conversions_value || 0)
          })
        };
        processedData.push(processedRow);
      });
      
      return processedData;
    }
    
    // 3. R System Processing: Merge and split exactly like R
    // Create lookup map with prefix like R (all.*)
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
    
    // Process each shopping row exactly like R system
    for (const shopRow of filteredShoppingData) {
      const date = shopRow.segments?.date;
      const campaignId = shopRow.campaign?.id;
      if (!date || !campaignId) continue;
      
      const key = `${date}_${campaignId}`;
      const allDataRow = googdat1WithPrefix.get(key);
      if (!allDataRow) continue;
      
      // Create merged row like R: alldat1 <- merge(shopdat1.raw, googdat1.raw, ...)
      const shopMetrics = {
        costMicros: Number(shopRow.metrics?.cost_micros || 0),
        impressions: Number(shopRow.metrics?.impressions || 0),
        clicks: Number(shopRow.metrics?.clicks || 0),
        conversions: Number(shopRow.metrics?.conversions || 0),
        conversionsValue: Number(shopRow.metrics?.conversions_value || 0)
      };
      
      // Calculate impressions like R: ceiling((clicks/all_clicks)*all_impressions)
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
      
      // Create shopping component (shopdat1.raw equivalent)
      const shoppingResult = {
        date: date,
        campaignId: String(campaignId),
        campaignName: String(allDataRow['all.campaign.name'] || ''),
        advertisingChannelType: 'SHOPPING',
        campaignType: 'SHOPPING', 
        tier: this.dimensionUtils.extractTierFromCampaignName(String(allDataRow['all.campaign.name'] || ''), account.clientId),
        clientId: account.clientId,
        clientName: account.clientName,
        websiteId: account.websiteId,
        websiteName: account.websiteName,
        accountId: account.googleAccountId,
        impressions: shopMetrics.impressions,
        clicks: shopMetrics.clicks,
        cost: shopMetrics.costMicros / 1000000,
        conversions: shopMetrics.conversions,
        conversionValue: shopMetrics.conversionsValue,
        ...this.dimensionUtils.calculateDerivedMetrics({
          impressions: shopMetrics.impressions,
          clicks: shopMetrics.clicks,
          cost: shopMetrics.costMicros / 1000000,
          conversions: shopMetrics.conversions,
          conversionValue: shopMetrics.conversionsValue
        })
      };
      
      // Create non-shopping component (alldat1 equivalent after subtraction)
      const pmaxResult = {
        date: date,
        campaignId: String(campaignId),
        campaignName: String(allDataRow['all.campaign.name'] || ''),
        advertisingChannelType: 'PERFORMANCE_MAX',
        campaignType: 'PERFORMANCE_MAX',
        tier: this.dimensionUtils.extractTierFromCampaignName(String(allDataRow['all.campaign.name'] || ''), account.clientId),
        clientId: account.clientId,
        clientName: account.clientName,
        websiteId: account.websiteId,
        websiteName: account.websiteName,
        accountId: account.googleAccountId,
        impressions: pmaxMetrics.impressions,
        clicks: pmaxMetrics.clicks,
        cost: pmaxMetrics.cost / 1000000,
        conversions: pmaxMetrics.conversions,
        conversionValue: pmaxMetrics.conversion_value,
        ...this.dimensionUtils.calculateDerivedMetrics({
          impressions: pmaxMetrics.impressions,
          clicks: pmaxMetrics.clicks,
          cost: pmaxMetrics.cost / 1000000,
          conversions: pmaxMetrics.conversions,
          conversionValue: pmaxMetrics.conversion_value
        })
      };
      
      // Add both components (like R: rbind(shopdat1.raw, alldat1))
      finalResults.push(shoppingResult);
      finalResults.push(pmaxResult);
      
      // Remove processed campaign from map
      googdat1WithPrefix.delete(key);
    }
    
    // Add any remaining unprocessed PMax campaigns as PERFORMANCE_MAX
    for (const [key, allDataRow] of googdat1WithPrefix.entries()) {
      const remainingResult = {
        date: allDataRow['all.date'],
        campaignId: String(allDataRow['all.campaign.id']),
        campaignName: String(allDataRow['all.campaign.name'] || ''),
        advertisingChannelType: 'PERFORMANCE_MAX',
        campaignType: 'PERFORMANCE_MAX',
        tier: this.dimensionUtils.extractTierFromCampaignName(String(allDataRow['all.campaign.name'] || ''), account.clientId),
        clientId: account.clientId,
        clientName: account.clientName,
        websiteId: account.websiteId,
        websiteName: account.websiteName,
        accountId: account.googleAccountId,
        impressions: Number(allDataRow['all.metrics.impressions']),
        clicks: Number(allDataRow['all.metrics.clicks']),
        cost: Number(allDataRow['all.metrics.costMicros']) / 1000000,
        conversions: Number(allDataRow['all.metrics.conversions']),
        conversionValue: Number(allDataRow['all.metrics.conversionsValue']),
        ...this.dimensionUtils.calculateDerivedMetrics({
          impressions: Number(allDataRow['all.metrics.impressions']),
          clicks: Number(allDataRow['all.metrics.clicks']),
          cost: Number(allDataRow['all.metrics.costMicros']) / 1000000,
          conversions: Number(allDataRow['all.metrics.conversions']),
          conversionValue: Number(allDataRow['all.metrics.conversionsValue'])
        })
      };
      finalResults.push(remainingResult);
    }
    
    return finalResults;
  } catch (error) {
    log.error('pivot-tables', 'Error fetching PMax data with R system logic:', error);
    return [];
  }
}

  /**
   * Process results specifically for PMax campaigns
   * ADDED: New method to handle PMax campaigns differently to match R code
   */
  private processResultsForPmax(results: any[], account: any): any[] {
    if (!results || results.length === 0) {
      return [];
    }

    return results.map(row => {
      // Extract all dimension values
      const date = row.segments?.date;
      const campaignId = row.campaign?.id;
      const campaignName = row.campaign?.name || '';

      const campaignType = 'PERFORMANCE_MAX';

      // Extract tier from campaign name with client ID
      const tier = this.dimensionUtils.extractTierFromCampaignName(campaignName, account.clientId);
      
      // Extract metric values
      const impressions = Number(row.metrics?.impressions || 0);
      const clicks = Number(row.metrics?.clicks || 0);
      const cost = Number(row.metrics?.cost_micros || 0) / 1000000; // Convert micros to dollars
      const conversions = Number(row.metrics?.conversions || 0);
      const conversionValue = Number(row.metrics?.conversions_value || 0);

      // Calculate derived metrics
      const derivedMetrics = this.dimensionUtils.calculateDerivedMetrics({
        impressions,
        clicks,
        cost,
        conversions,
        conversionValue
      });

      // Return standardized data object
      return {
        date,
        campaignId,
        campaignName,
        advertisingChannelType: campaignType,
        campaignType,
        tier,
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
    });
  }

  /**
   * Process query results into standardized format
   * Modified to handle ad types to match the R code
   */
  private processResults(results: any[], account: any): any[] {
    if (!results || results.length === 0) {
      return [];
    }

    return results.map(row => {
      // Extract all dimension values
      const date = row.segments?.date;
      const campaignId = row.campaign?.id;
      const campaignName = row.campaign?.name || '';

      const campaignType = this.dimensionUtils.getAdvertisingChannelType(row.campaign?.advertising_channel_type);

      // Extract tier from campaign name with client ID
      const tier = this.dimensionUtils.extractTierFromCampaignName(campaignName, account.clientId);
      
      // Extract metric values
      const impressions = Number(row.metrics?.impressions || 0);
      const clicks = Number(row.metrics?.clicks || 0);
      const cost = Number(row.metrics?.cost_micros || 0) / 1000000; // Convert micros to dollars
      const conversions = Number(row.metrics?.conversions || 0);
      const conversionValue = Number(row.metrics?.conversions_value || 0);

      // Calculate derived metrics
      const derivedMetrics = this.dimensionUtils.calculateDerivedMetrics({
        impressions,
        clicks,
        cost,
        conversions,
        conversionValue
      });

      // Return standardized data object
      return {
        date,
        campaignId,
        campaignName,
        advertisingChannelType: campaignType,
        campaignType,
        tier,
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
    });
  }

  /**
   * Get Google Ads accounts for a website
   */
  private async getGoogleAdsAccounts(websiteId?: string, clientId?: string): Promise<any[]> {
    try {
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
        WHERE g.start_date IS NOT NULL
      `;

      const params: any[] = [];

      // When using 'ALL' websites, filter by clientId instead
      if (websiteId && websiteId !== 'ALL') {
        // Specific website - filter by websiteId
        query += ' AND s.id = ?';
        params.push(websiteId);
      } else if (clientId) {
        // 'ALL' websites or no website ID - filter by clientId
        query += ' AND c.id = ?';
        params.push(clientId);
      }

      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);

      // Filter out accounts with '<NA>' string as start_date
      return rows.filter(row => {
        if (typeof row.start_date === 'string') {
          return row.start_date !== '<NA>';
        }
        return true;
      });
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Google Ads accounts:', error);
      throw error;
    }
  }

  /**
   * Get Google Ads accounts for a website or client (V2 method for compatibility)
   */
  public async getGoogleAdsAccountsV2(websiteId?: string, clientId?: string): Promise<any[]> {
    try {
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
        WHERE g.start_date IS NOT NULL
      `;

      const params: any[] = [];

      if (websiteId && websiteId !== 'ALL') {
        query += ' AND s.id = ?';
        params.push(websiteId);
      } else if (clientId) {
        query += ' AND c.id = ?';
        params.push(clientId);
      }

      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);

      return rows.filter(row => {
        if (typeof row.start_date === 'string') {
          return row.start_date !== '<NA>';
        }
        return true;
      });
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Google Ads accounts V2:', error);
      throw error;
    }
  }

  
  /**
   * Get Google Ads client
   */
  private async getGoogleAdsClient(): Promise<GoogleAdsAuth> {
    const googleAdsAuth = GoogleAdsAuth.getInstance();
    await googleAdsAuth.refreshClient();
    return googleAdsAuth;
  }
}