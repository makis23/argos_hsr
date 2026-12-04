// apps/server/src/modules/sem/pivot-tables/services/DimensionUtils.ts
/**
 * Utility class for dimension-related operations
 * Modified to match the old system's classification approach
 */

import { enums } from 'google-ads-api';
import { log } from '../../../../utils/log';

export class DimensionUtils {

  /**
   * Derive a Bing Ads campaign's type from its name.
   * The live Bing Ads reporting API has no campaign-type column, so this is the
   * only signal available (matches the same heuristic used by shared/data/MicrosoftAdsService.ts).
   */
  public determineCampaignType(campaignName: string): string {
    if (campaignName && campaignName.toLowerCase().includes('shopping')) {
      return 'SHOPPING';
    }
    return 'TEXT/OTHER';
  }

  private parseCsvRow(rowString: string): string[] {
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
    values.push(currentVal);
    return values;
  }

  /**
   * Parse the CSV report returned by BingAdsApiService (getCampaignPerformance /
   * getCampaignPerformanceWithLabels) into an array of row objects keyed by header name.
   */
  public parseBingAdsCsv(csvData: string): any[] {
    try {
      const lines = csvData.split(/\r?\n/);
      let headerIndex = -1;

      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.trim().startsWith('"TimePeriod"')) {
          headerIndex = i;
          break;
        }
      }

      if (headerIndex === -1) {
        log.error('DimensionUtils', 'Could not find header row in Bing Ads CSV data');
        return [];
      }

      const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
      const rows: any[] = [];

      for (let i = headerIndex + 1; i < lines.length; i++) {
        const trimmedLine = lines[i]!.trim();
        if (trimmedLine.startsWith('"@') || trimmedLine.startsWith('©') || trimmedLine === '') continue;

        const values = this.parseCsvRow(trimmedLine);
        if (values.length === headers.length) {
          const row = headers.reduce((obj: any, header: string, index: number) => {
            obj[header] = values[index];
            return obj;
          }, {});
          rows.push(row);
        }
      }

      return rows;
    } catch (error) {
      log.error('DimensionUtils', 'Error parsing Bing Ads CSV data:', error);
      return [];
    }
  }

  public getAdvertisingChannelType(channelType: any): string {
    if (!channelType && channelType !== 0) return 'Unknown';
    // Reverse-lookup from the library's enum so values stay in sync with the installed API version.
    // Proto reference: https://github.com/googleapis/googleapis/blob/master/google/ads/googleads/v23/enums/advertising_channel_type.proto
    const name = enums.AdvertisingChannelType[channelType as number];
    return name ?? String(channelType);
  }

  /**
   * Extract tier information from campaign name
   * MODIFIED: Default tier is now "COS Tier B" to match R code
   */
  public extractTierFromCampaignName(campaignName: string, clientId?: string): string {
    if (!campaignName) return 'COS Tier B'; // CHANGED: Default tier is now "COS Tier B"
    
    // Apply tier extraction logic
    if (campaignName.includes('Tier Brand:') || campaignName.includes('Brand:')) {
      return 'Brand';
    } else if (campaignName.includes('Tier A:')) {
      return 'COS Tier A';
    } else if (campaignName.includes('Tier B:')) {
      return 'COS Tier B';
    } else if (campaignName.includes('Tier C:')) {
      return 'COS Tier C';
    } else if (
      campaignName.includes('Tier ExCOS:') || 
      campaignName.includes('Tier Test:') || 
      campaignName.includes('Tier NoCOS:')
    ) {
      return 'ExCOS';
    }
    // ADDED: Client-specific logic for specific client IDs
    else if (!campaignName.includes('[SB]')) {
      // CHANGED: Special handling for specific clients
      if (clientId && ['1327', '1426'].includes(clientId)) {
        return 'COS Tier B'; // Keep as COS Tier B for these clients
      } else {
        return 'Non StatBid';
      }
    } else {
      return 'COS Tier B'; // CHANGED: Default is "COS Tier B" instead of "Other"
    }
  }

  // Other methods remain unchanged
  
  public buildTierConditions(tiers: string[] = [], fieldPrefix: string = 'bc'): string | null {
    if (!tiers || tiers.length === 0) {
      return null;
    }

    const tierConditions = tiers.map(tier => {
      if (tier === 'Brand') {
        return `${fieldPrefix}.name LIKE '%Tier Brand:%' OR ${fieldPrefix}.name LIKE '%Brand:%'`;
      } else if (tier === 'COS Tier A') {
        return `${fieldPrefix}.name LIKE '%Tier A:%'`;
      } else if (tier === 'COS Tier B') {
        return `${fieldPrefix}.name LIKE '%Tier B:%'`;
      } else if (tier === 'COS Tier C') {
        return `${fieldPrefix}.name LIKE '%Tier C:%'`;
      } else if (tier === 'ExCOS') {
        return `(${fieldPrefix}.name LIKE '%Tier ExCOS:%' OR ${fieldPrefix}.name LIKE '%Tier Test:%' OR ${fieldPrefix}.name LIKE '%Tier NoCOS:%')`;
      } else if (tier === 'Non StatBid') {
        return `${fieldPrefix}.name NOT LIKE '%[SB]%'`;
      }
      return null;
    }).filter(Boolean);

    return tierConditions.length > 0 ? tierConditions.join(' OR ') : null;
  }

  public buildAdFormatConditions(adFormats: string[] = [], fieldPrefix: string = 'bc'): string | null {
    if (!adFormats || adFormats.length === 0) {
      return null;
    }

    const formatConditions = adFormats.map(format => {
      return `${fieldPrefix}.type = '${format}'`;
    }).filter(Boolean);

    return formatConditions.length > 0 ? formatConditions.join(' OR ') : null;
  }

  public calculateDerivedMetrics(baseMetrics: {
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    conversionValue: number;
  }): {
    ctr: number;
    cpc: number;
    cpm: number;
    convRate: number;
    aov: number;
    vpc: number;
    cpa: number;
    cos: number;
    roas: number;
  } {
    const { impressions, clicks, cost, conversions, conversionValue } = baseMetrics;
    
    // Calculate derived metrics with proper null handling
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const cpc = clicks > 0 ? cost / clicks : 0;
    const cpm = impressions > 0 ? (cost / impressions) * 1000 : 0;
    const convRate = clicks > 0 ? conversions / clicks : 0;
    const aov = conversions > 0 ? conversionValue / conversions : 0;
    const vpc = clicks > 0 ? conversionValue / clicks : 0;
    const cpa = conversions > 0 ? cost / conversions : 0;
    const cos = conversionValue > 0 ? cost / conversionValue : 0;
    const roas = cost > 0 ? conversionValue / cost : 0;
    
    return {
      ctr,
      cpc,
      cpm,
      convRate,
      aov,
      vpc,
      cpa,
      cos,
      roas
    };
  }

  public formatDate(date: Date | string): string {
    if (date instanceof Date) {
      return date.toISOString().split('T')[0]!;
    }
    
    // For string dates from database, ensure consistent format
    if (typeof date === 'string') {
      // If it already has the right format (YYYY-MM-DD), return as is
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return date;
      }
      
      // Otherwise, try to convert to Date and format
      try {
        const dateObj = new Date(date);
        return dateObj.toISOString().split('T')[0]!;
      } catch (e) {
        log.error('pivot-tables', `Error formatting date: ${date}`, e);
        return date; // Return original if conversion fails
      }
    }
    
    // Default return for unexpected input
    return String(date);
  }

  /**
   * Get dimension value from data item with proper fallbacks
   * Returns the raw advertising channel type value
   */
  public getDimensionValue(item: any, dimensionId: string): string {
    if (dimensionId === 'adNetworkType') {
      if (item.adNetworkType) return String(item.adNetworkType);
      return item.platform === 'google' ? 'Unknown' : 'N/A (Microsoft)';
    }

    // Handle direct property access first for better performance
    if (dimensionId === 'advertisingChannelType') {
      return this.getAdvertisingChannelType(item.advertisingChannelType || item.campaignType);
    }

    if (item[dimensionId] !== undefined) {
      return String(item[dimensionId]);
    }

    // Handle special cases with simpler approach matching old system
    switch (dimensionId) {
      case 'date':
        return this.formatDate(item.date || new Date());
        
      case 'campaign':
        return item.campaignName || 'Unknown Campaign';
        
      case 'adGroup':
        return item.adGroupName || 'Unknown Ad Group';
        
      case 'client':
        return item.clientName || 'Unknown Client';
        
      case 'website':
        return item.websiteName || 'Unknown Website';
        
      case 'channel':
        return item.channel || item.platform || 'Unknown Channel';
        
      case 'tier':
        // If tier isn't already calculated, try to extract from campaign name
        if (item.campaignName && !item.tier) {
          return this.extractTierFromCampaignName(item.campaignName, item.clientId);
        }
        return item.tier || 'COS Tier B'; // Default to COS Tier B
        
      case 'device':
        return item.device || 'All Devices';
        
      default:
        return 'Unknown';
    }
  }
}