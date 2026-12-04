// apps/server/src/modules/sem/pivot-tables/services/PivotDimensionalDataService.ts
/**
 * Main service for fetching dimensional data for pivot tables
 * Supports advertising channel type dimension and labels
 */
import { AdPlatformFilters } from '@argos/types';
import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';
/**
 * Service that coordinates fetching dimensional data from multiple platforms
 */
export class PivotDimensionalDataService {
  private readonly googleAdsService: SharedGoogleAdsService;
  private readonly microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

/**
 * Filter out invalid data points but keep all valid records (no metric filtering)
 */
private filterValidData(data: any[]): any[] {
  if (!data || data.length === 0) return [];
  
  const filtered = data.filter(item => {
    // Only filter out records with missing essential client/website info
    const hasValidClient = item.clientName && 
                          item.clientName !== "Unknown Client" && 
                          item.clientName !== "Uncategorized Client";
    
    const hasValidWebsite = item.websiteName && 
                          item.websiteName !== "Unknown Website" &&
                          item.websiteName !== "Uncategorized Website";
    
    return hasValidClient && hasValidWebsite;
  });
  
  log.info('DimensionalData', `Filtered data: ${data.length} -> ${filtered.length} records (only removed invalid client/website data)`);
  
  // Log sample totals for debugging
  if (filtered.length > 0) {
    const totalCost = filtered.reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
    const totalClicks = filtered.reduce((sum, item) => sum + (Number(item.clicks) || 0), 0);
    const totalConversions = filtered.reduce((sum, item) => sum + (Number(item.conversions) || 0), 0);
    const totalRevenue = filtered.reduce((sum, item) => sum + (Number(item.conversionValue) || 0), 0);
    
    log.info('DimensionalData', `Totals after filtering: Cost=${totalCost.toFixed(2)}, Clicks=${totalClicks}, Conversions=${totalConversions.toFixed(2)}, Revenue=${totalRevenue.toFixed(2)}`);
  }
  
  return filtered;
}


  
 
/**
 * Pre-process dimensional data to ensure all required dimensions are available
 * Sets advertisingChannelType from raw campaignType value
 */
private preprocessDimensionalData(data: any[]): any[] {
  return data.map(item => {
    // Ensure all standard dimensions are available
    const processed = { ...item };
    
    // Add dimension mappings for standard dimensions if missing
    
    // Date dimension
    if (!processed.date) {
      processed.date = 'Unknown';
    }
    
    // Client dimension
    processed.client = processed.clientName || 'Unknown Client';
    
    // Website dimension
    processed.website = processed.websiteName || 'Unknown Website';
    
    // Channel dimension (platform)
    processed.channel = processed.channel || processed.platform || 'Unknown Channel';
    
    // Campaign dimension
    processed.campaign = processed.campaignName || 'Unknown Campaign';
    
    processed.advertisingChannelType = processed.advertisingChannelType || processed.campaignType || 'Unknown';

    // Tier dimension - ensure it's always populated with COS Tier B as default
    if (!processed.tier) {
      if (processed.campaignName) {
        // Extract tier from campaign name if not already set
        if (processed.campaignName.includes('Tier Brand:') ||
            processed.campaignName.includes('Brand:')) {
          processed.tier = 'Brand';
        } else if (processed.campaignName.includes('Tier A:')) {
          processed.tier = 'COS Tier A';
        } else if (processed.campaignName.includes('Tier C:')) {
          processed.tier = 'COS Tier C';
        } else {
          processed.tier = 'COS Tier B';
        }
      } else {
        processed.tier = 'COS Tier B';
      }
    }

    // Brand dimension - add based on tier classification
    processed.brand = processed.tier && processed.tier.toLowerCase().includes('brand') ? 'Brand' : 'Non-Brand';

    // Device dimension - ensure it's populated
    if (!processed.device) {
      processed.device = processed.deviceCategory || 'Unknown Device';
    }

    // Network dimension - ensure it's populated
    if (!processed.network) {
      processed.network = processed.adNetworkType || 'Unknown Network';
    }

    return processed;
  });
}











  /**
   * Fetch Google Ads dimensional data
   * MODIFIED: Always fetches with labels to support site_ filtering edge cases, mirroring SEM Summary logic.
   */
  private async fetchGoogleAdsData(filter: AdPlatformFilters, includeAdNetworkType: boolean = false): Promise<any[]> {
    try {
      log.info('DimensionalData', 'Fetching Google Ads data with labels (standard for pivot)');

      // ALWAYS Use the labels-aware method to ensure site_ filtering is applied
      return await this.googleAdsService.fetchGoogleAdsDataWithLabels(filter, {
        includeDetail: true,
        aggregateByDate: false,
        includeAdNetworkType
      });
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Google Ads dimensional data:', error);
      return [];
    }
  }




/**
 * Fetch Microsoft Ads dimensional data
 * MODIFIED: Always fetches with labels to support site_ filtering edge cases, mirroring SEM Summary logic.
 */
private async fetchMicrosoftAdsData(filter: AdPlatformFilters): Promise<any[]> {
  try {
    log.info('DimensionalData', 'Fetching Microsoft Ads data with labels (standard for pivot)');
    
    // ALWAYS Use the labels-aware method to ensure site_ filtering is applied
    return await this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(filter, {
      includeDetail: true,
      aggregateByDate: false
    });
  } catch (error) {
    log.error('pivot-tables', 'Error fetching Microsoft Ads dimensional data:', error);
    return [];
  }
}













/**
 * Fetch dimensional data using modified approach to match old system
 * Enhanced to support labels when requested
 */
public async fetchDimensionalData(filter: AdPlatformFilters, dimensionIds?: string[]): Promise<any[]> {
  try {
    log.info('pivot-tables', `Fetching dimensional data for website ${filter.websiteId}`);
    log.info('pivot-tables', `Using client ID: ${filter.clientId}`);
    log.info('pivot-tables', `Date range: ${filter.startDate} to ${filter.endDate}`);
    log.info('pivot-tables', `Requested dimensions:`, dimensionIds);
    
    // Check if labels dimension is requested (still needed for processing step)
    const needsLabels = dimensionIds ? dimensionIds.includes('labels') : false;

    const needsAdNetworkType = dimensionIds ? dimensionIds.includes('adNetworkType') : false;

    // MODIFIED: Removed conditional logic for forceLabels, requiresSiteFiltering
    log.info('PivotDimensional', 'Always fetching data with labels to support site_ filtering edge cases.');

    // Fetch both Google Ads and Microsoft Ads data in parallel
    // MODIFIED: Always call the internal methods that use the ...WithLabels shared services
    // The services themselves handle site label filtering internally for edge case clients
    const [googleAdsData, microsoftAdsData] = await Promise.all([
      this.fetchGoogleAdsData({...filter}, needsAdNetworkType),
      this.fetchMicrosoftAdsData({...filter})
    ]);

    log.info('pivot-tables', `Retrieved ${googleAdsData.length} Google Ads records and ${microsoftAdsData.length} Microsoft Ads records`);

    // Combine the data - site filtering already done by the services
    const combinedData = [...googleAdsData, ...microsoftAdsData];
    
    // Process and standardize the data
    // We still pass needsLabels so the processor knows whether to preserve the label data
    const processedData = this.processDimensionalData(combinedData, needsLabels);
    
    // Log totals for debugging
    if (processedData.length > 0) {
      const totalCost = processedData.reduce((sum, item) => sum + (Number(item.cost) || 0), 0);
      const totalClicks = processedData.reduce((sum, item) => sum + (Number(item.clicks) || 0), 0);
      const totalConversions = processedData.reduce((sum, item) => sum + (Number(item.conversions) || 0), 0);
      const totalRevenue = processedData.reduce((sum, item) => sum + (Number(item.conversionValue) || 0), 0);
      
      log.info('pivot-tables', `Total metrics across all platforms: Cost=${totalCost.toFixed(2)}, Clicks=${totalClicks}, Conversions=${totalConversions.toFixed(2)}, Revenue=${totalRevenue.toFixed(2)}`);
    }
    
    return processedData;
  } catch (error) {
    log.error('pivot-tables', 'Error fetching dimensional data:', error);
    return [];
  }
}










private async applySiteLabelFilter(data: any[], websiteId?: string, clientId?: string): Promise<any[]> {
  log.info('PivotDimensional', `Applying site label filter for client ${clientId}, websiteId: ${websiteId}`);
  log.info('PivotDimensional', `Input data count: ${data.length}`);
  
  // Log sample of input data to debug
  if (data.length > 0) {
    const sample = data.slice(0, 3).map(item => ({
      campaignName: item.campaignName,
      siteLabel: item.siteLabel,
      processedLabel: item.processedLabel
    }));
    log.info('PivotDimensional', 'Sample data:', sample);
  }

  // Handle "ALL" websites case - for these clients, ALL means show all their sites combined
  // NO filtering needed, just return all data
  if (!websiteId || websiteId === 'ALL') {
    log.info('PivotDimensional', `WebsiteId is ALL - returning all campaigns for client ${clientId}`);
    log.info('PivotDimensional', `No filtering applied: ${data.length} campaigns`);
    return data;
  }

  // Handle specific website - NOW we filter by siteLabel
  log.info('PivotDimensional', `Applying site label filter for specific websiteId: ${websiteId}`);
  
  const campaignsWithSiteLabel = data.filter(item => item.siteLabel).length;
  const campaignsWithoutSiteLabel = data.length - campaignsWithSiteLabel;
  
  log.info('PivotDimensional', `Campaigns with site_ label: ${campaignsWithSiteLabel}`);
  log.info('PivotDimensional', `Campaigns without site_ label: ${campaignsWithoutSiteLabel}`);
  
  const filtered = data.filter(item => {
    const siteLabel = item.siteLabel;
    
    if (!siteLabel) {
      return false;
    }
    return siteLabel === websiteId;
  });

  log.info('PivotDimensional', `Site filtering: ${data.length} -> ${filtered.length} campaigns`);
  
  return filtered;
}











/**
 * Process and standardize the fetched dimensional data
 * Enhanced to support labels dimension when requested
 */
private processDimensionalData(data: any[], needsLabels: boolean): any[] {
  log.info('pivot-tables', `Processing dimensional data: ${data.length} records, needsLabels: ${needsLabels}`);
  
  return data.map(processed => {
    // Ensure basic dimensions are always present
    processed.client = processed.clientName || 'Unknown Client';
    processed.website = processed.websiteName || 'Unknown Website';
    
    // Channel dimension - Fixed to use proper channel names
    processed.channel = processed.channel || 'Unknown Channel';
    
    // Campaign dimension
    processed.campaign = processed.campaignName || 'Unknown Campaign';
    
    processed.advertisingChannelType = processed.advertisingChannelType || processed.campaignType || 'Unknown';
    
    // Tier dimension - ensure it's always populated with COS Tier B as default
    if (!processed.tier) {
      if (processed.campaignName) {
        // Extract tier from campaign name if not already set
        if (processed.campaignName.includes('Tier Brand:') || 
            processed.campaignName.includes('Brand:')) {
          processed.tier = 'Brand';
        } else if (processed.campaignName.includes('Tier A:')) {
          processed.tier = 'COS Tier A';
        } else if (processed.campaignName.includes('Tier C:')) {
          processed.tier = 'COS Tier C';
        } else {
          processed.tier = 'COS Tier B';
        }
      } else {
        processed.tier = 'COS Tier B';
      }
    }
    
    // Brand dimension - add based on tier classification
    processed.brand = processed.tier && processed.tier.toLowerCase().includes('brand') ? 'Brand' : 'Non-Brand';
    
    // Device dimension - ensure it's populated
    if (!processed.device) {
      processed.device = processed.deviceCategory || 'Unknown Device';
    }
    
    // Network dimension - ensure it's populated  
    if (!processed.network) {
      processed.network = processed.adNetworkType || 'Unknown Network';
    }
    
    // Labels handling - ensure labels are preserved when needed
    // If needsLabels is true, we assume the label data exists from the fetch step
    // If it's false, the data might not be present, which is fine
    if (needsLabels && !processed.labels) {
      processed.labels = [];
    }
    
    return processed;
  });
}




}