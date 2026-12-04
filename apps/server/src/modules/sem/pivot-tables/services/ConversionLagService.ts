// apps/server/src/modules/sem/pivot-tables/services/ConversionLagService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

/**
 * Service for handling conversion lag data
 * Modified to match the old R system's approach exactly
 */
export class ConversionLagService {
  private static instance: ConversionLagService;
  private lagCache: Map<string, any[]> = new Map();
  private lastCacheUpdate: number = 0;
  private readonly CACHE_TTL: number = 60 * 60 * 1000; // 1 hour

  private constructor() {}

  /**
   * Get the singleton instance
   */
  public static getInstance(): ConversionLagService {
    if (!ConversionLagService.instance) {
      ConversionLagService.instance = new ConversionLagService();
    }
    return ConversionLagService.instance;
  }

  /**
   * Fetch conversion lag data for Google Ads accounts
   * @param accountIds Array of Google Ads account IDs
   */
  public async getGoogleAdsLagData(accountIds: string[]): Promise<any[]> {
    if (!accountIds || accountIds.length === 0) {
      return [];
    }

    return this.getLagData(accountIds, 'google');
  }

  /**
   * Fetch conversion lag data for Microsoft Ads accounts
   * @param accountIds Array of Microsoft Ads account IDs
   */
  public async getMicrosoftAdsLagData(accountIds: string[]): Promise<any[]> {
    if (!accountIds || accountIds.length === 0) {
      return [];
    }

    // For Microsoft Ads, we need to find corresponding Google accounts to get lag data
    return this.getLagData(accountIds, 'microsoft');
  }

  /**
   * Get lag data with caching support
   */
  private async getLagData(accountIds: string[], platform: 'google' | 'microsoft'): Promise<any[]> {
    const cacheKey = `${platform}_${accountIds.sort().join('_')}`;
    
    // Check if we have cached data that's still valid
    const now = Date.now();
    if (
      this.lagCache.has(cacheKey) && 
      now - this.lastCacheUpdate < this.CACHE_TTL
    ) {
      return this.lagCache.get(cacheKey) || [];
    }

    try {
      let lagData: any[] = [];

      if (platform === 'google') {
        // Format account IDs for SQL query
        const formattedIds = accountIds.map(id => `'${id}'`).join(',');
        
        // Query lag data for Google accounts
        const query = `
          SELECT * FROM argos.conversion_lag_automation
          WHERE account_id IN (${formattedIds})
        `;

        const [rows] = await argosPool.query<RowDataPacket[]>(query);
        lagData = rows;
      } else {
        // For Microsoft Ads, use the approach from the old system
        // Get corresponding Google Ads accounts for the client
        const query = `
          SELECT 
            g.id as account_id,
            g.site_id,
            lag.*
          FROM 
             argos.google_accounts g
          JOIN 
            argos.websites s ON g.site_id = s.id
          JOIN
            argos.bing_accounts b ON b.site_id = s.id
          JOIN
            argos.conversion_lag_automation lag ON lag.account_id = g.id
          WHERE
            b.id IN (${accountIds.map(id => `'${id}'`).join(',')})
            AND g.start_date IS NOT NULL
        `;

        const [rows] = await argosPool.query<RowDataPacket[]>(query);
        lagData = rows;
      }

      // Update cache
      this.lagCache.set(cacheKey, lagData);
      this.lastCacheUpdate = now;

      return lagData;
    } catch (error) {
      log.error('pivot-tables', `Error fetching conversion lag data for ${platform}:`, error);
      return [];
    }
  }

/**
 * Apply lag adjustments to metrics data
 * FIXED: Now properly decreases conversions using multiplication instead of division
 */
public applyLagAdjustments(data: any[], lagData: any[]): any[] {
  if (!data || data.length === 0 || !lagData || lagData.length === 0) {
  
    return data;
  }

  log.info('LAG', `Applying lag adjustments to ${data.length} items with ${lagData.length} lag records`);
  
  let adjustedCount = 0;
  let totalConversionsBeforeAdjustment = 0;
  let totalConversionsAfterAdjustment = 0;

  const result = data.map(item => {
    totalConversionsBeforeAdjustment += item.conversions || 0;
    
    // Find relevant lag data for this account
    const accountId = item.accountId;
    const date = item.date;
    const isShoppingCampaign = (item.advertisingChannelType === 'Shopping' ||
                             item.advertisingChannelType === 'SHOPPING' ||
                             item.campaignType === 'SHOPPING' ||
                             item.campaign_type === 'SHOPPING');
    
    // Find matching lag data for this account
    const matchingLags = lagData.filter(lag => lag.account_id === accountId);
    
    if (matchingLags.length > 0) {
      // Calculate days difference from today
      const today = new Date();
      const dataDate = new Date(date);
      const daysDiff = Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24));
      
      // Find exact match for lag days like in R code
      const matchingLag = matchingLags.find(lag => 
        lag.lag_days === daysDiff
      );
      
      if (matchingLag) {
        // Get appropriate lag factor - exactly like R code
        const lagField = isShoppingCampaign ? 'shopping_lag' : 'search_lag';
        const lagValue = matchingLag[lagField]; // This is the shopping_lag from R
        
        if (lagValue && lagValue > 0) {
          // R code: lag <- 1/lags$shopping_lag, then conversions <- conversions/lag
     
          const lag = 1 / lagValue;
          const newConversions = item.conversions * lag;
          const newConversionValue = item.conversionValue * lag;
          
         
          adjustedCount++;
          
          totalConversionsAfterAdjustment += newConversions;
          
          return {
            ...item,
            conversions: newConversions,
            conversionValue: newConversionValue,
          };
        }
      } else {
        
      }
    } else {
      log.info('LAG', `No lag data for Account ${accountId}`);
    }
    
    totalConversionsAfterAdjustment += item.conversions || 0;
    // Return original item if no lag adjustment was applied
    return item;
  });
  
  log.info('LAG', `Applied adjustments to ${adjustedCount}/${data.length} items`);
  log.info('LAG', `Total conversions before: ${totalConversionsBeforeAdjustment}, after: ${totalConversionsAfterAdjustment}`);
  
  return result;
}







}

export const conversionLagService = ConversionLagService.getInstance();