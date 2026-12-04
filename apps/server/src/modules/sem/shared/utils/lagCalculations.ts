// apps/server/src/modules/sem/shared/utils/lagCalculations.ts

/**
 * Utility functions for lag calculations and adjustments
 */
export class LagCalculationsUtils {
    /**
     * Get lag value based on day difference and lag data
     */
    public static getLagValue(
      dayDiff: number,
      lagDays: number | number[],
      lagVals: number | number[],
    ): number {
      if (Array.isArray(lagDays)) {
        const index = lagDays.indexOf(dayDiff);
        if (index === -1) return 0;
        if (Array.isArray(lagVals)) {
          return lagVals[index] ?? 0;
        } else if (typeof lagVals === 'number') {
          return lagVals;
        }
        return 0;
      }
  
      // If 'lagDays' is a single number, just compare
      if (lagDays === dayDiff) {
        if (Array.isArray(lagVals)) {
          return lagVals[0] ?? 0;
        } else if (typeof lagVals === 'number') {
          return lagVals;
        }
      }
  
      return 0;
    }
  
    /**
     * Apply lag adjustments to campaign data
     */
    public static applyLagAdjustments(campaignData: any[], lagRows: any[]): void {
      if (!campaignData || campaignData.length === 0 || !lagRows || lagRows.length === 0) {
        return;
      }
  
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
  
      campaignData.forEach((row) => {
        const dataDate = new Date(row.segments?.date || row.data_date);
        const diffTime = yesterday.getTime() - dataDate.getTime();
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
  
        // Look up the lag multiplier for the given diffDays
        const matchingRow = lagRows.find((r) => r.lag_days === diffDays);
        const lagValue = matchingRow && matchingRow.shopping_lag ? matchingRow.shopping_lag : 1;
  
        // Ensure that if lagValue is not a valid number, default to 1
        row.lag = isNaN(lagValue) ? 1 : lagValue;
  
        // Multiply the raw conversion metrics by the lag multiplier
        if (row.metrics) {
          row.conversions = row.metrics.conversions * row.lag;
          row.conversion_value = row.metrics.conversions_value * row.lag;
        } else {
          row.conversions = (row.conversions || 0) * row.lag;
          row.conversion_value = (row.conversion_value || 0) * row.lag;
        }
      });
    }
  
    /**
     * Apply lag adjustments with custom lag factor calculation
     */
    public static applyCustomLagAdjustments(data: any[], lagData: any[]): any[] {
      if (!data || data.length === 0 || !lagData || lagData.length === 0) {
        return data;
      }
  
      return data.map(item => {
        const accountId = item.accountId;
        const date = item.date;
        const isShoppingCampaign = (item.adType === 'Shopping' || 
                                 item.campaignType === 'SHOPPING' || 
                                 item.campaign_type === 'SHOPPING');
        
        // Find matching lag data for this account
        const matchingLags = lagData.filter(lag => lag.account_id === accountId);
        
        if (matchingLags.length > 0) {
          // Calculate days difference from today
          const today = new Date();
          const dataDate = new Date(date);
          const daysDiff = Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24));
          
          // Find exact match for lag days
          const matchingLag = matchingLags.find(lag => 
            lag.lag_days === daysDiff
          );
          
          if (matchingLag) {
            // Get appropriate lag factor
            const lagField = isShoppingCampaign ? 'shopping_lag' : 'search_lag';
            const lagValue = matchingLag[lagField];
            
            if (lagValue && lagValue > 0) {
              // Use 1/lagValue to match R code
              const lagFactor = 1 / lagValue;
              
              return {
                ...item,
                conversions: item.conversions / lagFactor,
                conversionValue: item.conversionValue / lagFactor,
              };
            }
          }
        }
        
        // Return original item if no lag adjustment was applied
        return item;
      });
    }
  
    /**
     * Calculate lag factor for Microsoft Ads data
     */
    public static calculateMicrosoftLagFactor(
      row: any,
      siteLagMap: Map<any, any>,
      today: Date
    ): number {
      const siteIdForRow = row.site_id;
      if (!siteIdForRow) {
        return 1;
      }
  
      const lagTemp = siteLagMap.get(siteIdForRow);
      if (lagTemp) {
        const dataDate = row.data_date;
        const dayDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
        
        let lagFactor = 1;
        const lagDaysSource = lagTemp.lag_days;
        const lagValuesSource = row.campaign_type === 'SHOPPING' ? lagTemp.shopping_lag : lagTemp.search_lag;
        
        if (Array.isArray(lagDaysSource) && Array.isArray(lagValuesSource)) {
          const index = lagDaysSource.indexOf(dayDiff);
          if (index !== -1 && index < lagValuesSource.length) {
            lagFactor = lagValuesSource[index] ?? 1;
          }
        }
        
        return lagFactor > 0 ? 1 / lagFactor : 1;
      }
      
      return 1;
    }
  
    /**
     * Format micros to USD
     */
    public static formatMicrosToUSD(micros: number): number {
      return Math.round(micros / 1_000_000);
    }
  }