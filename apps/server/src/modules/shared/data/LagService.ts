// apps/server/src/modules/shared/data/LagService.ts

import {argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../utils/log';



interface LagData {
  lag_days: number[];
  search_lag: number[];
  shopping_lag: number[];
}

/**
 * A map where keys are account IDs and values are their corresponding LagData.
 * Using Record is a modern alternative to {[key: string]: LagData}.
 */
type AccountLagMap = Record<string, LagData>;

/**
 * Type definition for the data rows returned from the Google Ads lag query.
 * This provides much better type safety than the generic RowDataPacket.
 */
interface GoogleLagRow extends RowDataPacket {
  account_id: string;
  lag_days: number;
  search_lag: number;
  shopping_lag: number;
}

/**
 * Type definition for the data rows returned from the Microsoft Ads lag query.
 */
interface MicrosoftLagRow extends RowDataPacket {
  microsoft_account_id: string;
  google_account_id: string;
  lag_days: number;
  search_lag: number;
  shopping_lag: number;
}

/**
 * Represents a generic data item before lag adjustment.
 * Using a defined type is better than 'any'.
 */
interface DataItem {
  conversions?: number;
  conversionValue?: number;
  conversion_value?: number;
  // Allows for other dynamic properties on the object.
  [key: string]: any;
}

/**
 * Represents a data item after lag adjustment fields have been added.
 */
interface LagAdjustedDataItem extends DataItem {
    lagFactor: number;
    originalConversions: number;
    originalConversionValue: number;
}


export class SharedLagService {
  private static instance: SharedLagService;
  // Use the more specific AccountLagMap type for the cache.
  private lagCache: Map<string, AccountLagMap> = new Map();

  private constructor() {}

  public static getInstance(): SharedLagService {
    if (!SharedLagService.instance) {
      SharedLagService.instance = new SharedLagService();
    }
    return SharedLagService.instance;
  }

  /**
   * Get lag adjustments for Google Ads accounts.
   */
  public async getGoogleLagAdjustments(accountIds: string[]): Promise<AccountLagMap> {
    if (accountIds.length === 0) {
        return {};
    }
    
    // Filter out any null/undefined values and ensure all are strings
    const validAccountIds = accountIds
      .filter(id => id != null)
      .map(id => String(id).replace(/-/g, ''));
    
    if (validAccountIds.length === 0) {
        return {};
    }
    
    const cacheKey = validAccountIds.sort().join(',');
    
    const cachedData = this.lagCache.get(cacheKey);
    if (cachedData) {
      return cachedData;
    }

    const lagMap: AccountLagMap = {};

    try {
      const formattedIds = validAccountIds.map(id => `'${id}'`).join(',');
      
      const query = `
        SELECT account_id, lag_days, search_lag, shopping_lag
        FROM conversion_lag_automation
        WHERE account_id IN (${formattedIds})
        ORDER BY account_id, lag_days
      `;

      // Use the specific GoogleLagRow type for the query result.
      const [rows] = await argosPool.query<GoogleLagRow[]>(query);

      // Group rows by account_id.
      const accountGroups: Record<string, GoogleLagRow[]> = {};
      rows.forEach(row => {
        const accountId = String(row.account_id);
        if (!accountGroups[accountId]) {
          accountGroups[accountId] = [];
        }
        // This is safe because we just initialized it above.
        accountGroups[accountId]?.push(row);
      });

      // Convert the grouped data into the final LagMap format.
      for (const accountId in accountGroups) {
 
        const accountRows = accountGroups[accountId];
        if (accountRows && accountRows.length > 0) {
            lagMap[accountId] = {
                lag_days: accountRows.map(row => Number(row.lag_days)),
                search_lag: accountRows.map(row => Number(row.search_lag)),
                shopping_lag: accountRows.map(row => Number(row.shopping_lag))
            };
        }
      }

      this.lagCache.set(cacheKey, lagMap);
    } catch (error) {
      log.error('data', 'Error fetching Google lag adjustments:', error);
    }

    return lagMap;
  }

  /**
   * Apply lag adjustments to data items (replicates old system logic)
   */
  public applyLagAdjustments(
    data: DataItem[], 
    lagMap: AccountLagMap,
    accountIdField: string = 'accountId',
    campaignTypeField: string = 'adType',
    dateField: string = 'date'
  ): LagAdjustedDataItem[] {
    const today = new Date();

    return data.map(item => {
      const accountIdRaw = item[accountIdField];
      let cleanAccountId = '';
      
      if (accountIdRaw != null) {
        cleanAccountId = String(accountIdRaw).replace(/-/g, '');
      }
      
      const lagData = cleanAccountId ? lagMap[cleanAccountId] : undefined;
      
      if (!cleanAccountId || !lagData) {
        // Return the original item with default lag values if no adjustment is found.
        return {
            ...item,
            lagFactor: 1,
            originalConversions: item.conversions || 0,
            originalConversionValue: item.conversionValue || item.conversion_value || 0
        };
      }

      const itemDate = new Date(item[dateField]);
      const daysDiff = Math.max(0, Math.floor((today.getTime() - itemDate.getTime()) / (1000 * 60 * 60 * 24)));
      
      let lagValue = 1;
      const lagDaysIndex = lagData.lag_days.indexOf(daysDiff);
      
      if (lagDaysIndex !== -1) {
        const campaignType = item[campaignTypeField];
        const isShoppingCampaign = campaignType === 'SHOPPING' || campaignType === 'Shopping';
        // We can safely access these properties because lagData is guaranteed to exist here.
        const lagForIndex = isShoppingCampaign ? lagData.shopping_lag[lagDaysIndex] : lagData.search_lag[lagDaysIndex];
        if(lagForIndex !== undefined){
            lagValue = lagForIndex;
        }
      }

      // Replicate old system: lag = 1/lagValue, then divide conversions and revenue by lag
      const lagFactor = lagValue > 0 ? 1 / lagValue : 1;

      return {
        ...item,
        conversions: (item.conversions || 0) / lagFactor,
        conversionValue: (item.conversionValue || 0) / lagFactor,
        conversion_value: (item.conversion_value || 0) / lagFactor,
        lagFactor: lagFactor,
        originalConversions: item.conversions || 0,
        originalConversionValue: item.conversionValue || item.conversion_value || 0
      };
    });
  }

  /**
   * Get Microsoft lag adjustments by finding associated Google accounts
   */
  public async getMicrosoftLagAdjustments(microsoftAccountIds: string[]): Promise<AccountLagMap> {
    if (microsoftAccountIds.length === 0) {
        return {};
    }
    
    // Filter out any null/undefined values and ensure all are strings
    const validAccountIds = microsoftAccountIds
      .filter(id => id != null)
      .map(id => String(id));
    
    if (validAccountIds.length === 0) {
        return {};
    }
    
    const lagMap: AccountLagMap = {};

    try {
      const formattedIds = validAccountIds.map(id => `'${id}'`).join(',');
      
      const query = `
        SELECT 
          b.id AS microsoft_account_id,
          g.id AS google_account_id,
          gl.lag_days,
          gl.search_lag,
          gl.shopping_lag
        FROM 
          bing_accounts b
        JOIN 
          websites s ON b.site_id = s.id
        JOIN 
          google_accounts g ON g.site_id = s.id
        JOIN 
          conversion_lag_automation gl ON gl.account_id = g.id
        WHERE 
          b.id IN (${formattedIds})
        ORDER BY 
          b.id, gl.lag_days
      `;

      // Use the specific MicrosoftLagRow type for the query result.
      const [rows] = await argosPool.query<MicrosoftLagRow[]>(query);

      // Group by Microsoft account ID.
      const accountGroups: Record<string, MicrosoftLagRow[]> = {};
      rows.forEach(row => {
        const msAccountId = String(row.microsoft_account_id);
        if (!accountGroups[msAccountId]) {
          accountGroups[msAccountId] = [];
        }
        accountGroups[msAccountId]?.push(row);
      });

      // Convert to lag map format.
      for (const msAccountId in accountGroups) {
        const accountRows = accountGroups[msAccountId];
        if (accountRows && accountRows.length > 0) {
          lagMap[msAccountId] = {
            lag_days: accountRows.map(row => Number(row.lag_days)),
            search_lag: accountRows.map(row => Number(row.search_lag)),
            shopping_lag: accountRows.map(row => Number(row.shopping_lag))
          };
        }
      }

    } catch (error) {
      log.error('data', 'Error fetching Microsoft lag adjustments:', error);
    }

    return lagMap;
  }

  /**
   * Clear cache
   */
  public clearCache(): void {
    this.lagCache.clear();
  }
}