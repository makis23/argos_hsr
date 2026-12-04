// apps/client/src/modules/seo/exec-summary/services/ForecastApiService.ts
import env from '@/config/env';
import { ProcessedRevenueDataPoint, ViolationType } from '@argos/types';
import { ShewhartRules } from '../utils/ShewhartRules';

interface DateRangeOptions {
  historicalRange: string;
  forecastRange: string;
}

class ForecastApiService {

  private calculateForecastHorizon(forecastRange: string): number {
    switch (forecastRange) {
      case 'quarter':
        return 13; // ~3 months
      case 'next_quarter':
        return 26; // ~6 months (current + next quarter)
      case '6months':
        return 26;
      case 'year':
        return 52; // ~1 year
      default:
        return 26;
    }
  }

  private filterHistoricalData(data: ProcessedRevenueDataPoint[], historicalRange: string): ProcessedRevenueDataPoint[] {
    if (historicalRange === 'all') return data;
    
    const observedData = data.filter(d => !d.isForecastPeriod);
    if (observedData.length === 0) return data;
    
    const latestDate = new Date(observedData[observedData.length - 1]!.date);
    let cutoffDate: Date;
    
    switch (historicalRange) {
      case '6months':
        cutoffDate = new Date(latestDate);
        cutoffDate.setMonth(cutoffDate.getMonth() - 6);
        break;
      case '1year':
        cutoffDate = new Date(latestDate);
        cutoffDate.setFullYear(cutoffDate.getFullYear() - 1);
        break;
      case '18months':
        cutoffDate = new Date(latestDate);
        cutoffDate.setMonth(cutoffDate.getMonth() - 18);
        break;
      case '2years':
        cutoffDate = new Date(latestDate);
        cutoffDate.setFullYear(cutoffDate.getFullYear() - 2);
        break;
      case '3years':
        cutoffDate = new Date(latestDate);
        cutoffDate.setFullYear(cutoffDate.getFullYear() - 3);
        break;
      default:
        return data;
    }
    
    return data.filter(d => new Date(d.date).getTime() >= cutoffDate.getTime());
  }

  private filterForecastData(data: ProcessedRevenueDataPoint[], forecastRange: string): ProcessedRevenueDataPoint[] {
    const forecastData = data.filter(d => d.isForecastPeriod);
    const observedData = data.filter(d => !d.isForecastPeriod);
    
    if (forecastData.length === 0) return data;
    
    const latestObservedDate = observedData.length > 0 
      ? new Date(observedData[observedData.length - 1]!.date)
      : new Date();
    
    let endDate: Date;
    
    switch (forecastRange) {
      case 'quarter':
        // Current quarter end
        const currentQuarter = Math.floor(latestObservedDate.getMonth() / 3);
        endDate = new Date(latestObservedDate.getFullYear(), (currentQuarter + 1) * 3, 0);
        break;
      case 'next_quarter':
        // Next quarter end (one quarter beyond current)
        const nextQuarter = Math.floor(latestObservedDate.getMonth() / 3) + 2; // +2 to get the quarter after next
        let nextQuarterYear = latestObservedDate.getFullYear();
        let adjustedQuarter = nextQuarter;
        
        if (nextQuarter >= 4) {
          adjustedQuarter = nextQuarter - 4;
          nextQuarterYear++;
        }
        
        endDate = new Date(nextQuarterYear, (adjustedQuarter + 1) * 3, 0);
        break;
      case '6months':
        endDate = new Date(latestObservedDate);
        endDate.setMonth(endDate.getMonth() + 6);
        break;
      case 'year':
        endDate = new Date(latestObservedDate);
        endDate.setFullYear(endDate.getFullYear() + 1);
        break;
      default:
        return data;
    }
    
    const filteredForecastData = forecastData.filter(d => new Date(d.date).getTime() <= endDate.getTime());
    return [...observedData, ...filteredForecastData];
  }

  /**
   * Fetches forecast data from the R API server with consolidated website data
   * Use server-side proxy to avoid CORS issues
   * @param consolidatedData Consolidated website data to be processed by R
   * @returns Promise containing the processed revenue data for the chart
   */
  async getForecastData(
    consolidatedData: any[], 
    dateRangeOptions?: DateRangeOptions,
    modelVersion?: string
  ): Promise<ProcessedRevenueDataPoint[]> {
    try {
      const forecastHorizon = dateRangeOptions 
        ? this.calculateForecastHorizon(dateRangeOptions.forecastRange) 
        : 26;

      console.log(`Sending data to server proxy for R API processing, ${consolidatedData.length} data points with ${forecastHorizon} week horizon.`);
      
      const payload = {
        data: consolidatedData,
        forecastHorizon: forecastHorizon,
        modelVersion: modelVersion || 'v1'
      };

      // Send the consolidated data to our proxy endpoint
      const response = await fetch(`${env.API_URL}/api/seo/forecast-proxy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error(`Error fetching forecast data: ${response.statusText}`);
      }

      const data = await response.json();
      console.log('Received forecast data via proxy', data);

      // Transform the data
      let transformedData = this.transformForecastData(data.data || data);
      
      // Apply date range filtering if options are provided
      if (dateRangeOptions) {
        transformedData = this.filterHistoricalData(transformedData, dateRangeOptions.historicalRange);
        transformedData = this.filterForecastData(transformedData, dateRangeOptions.forecastRange);
      }

      return transformedData;
    } catch (error) {
      console.error('Error in getForecastData:', error);
      throw error;
    }
  }

/**
 * Transforms the R API response data to the format expected by the RevenueChart component.
 * This function NO LONGER filters by date; it only transforms the data structure.
 */
private transformForecastData(data: any[]): ProcessedRevenueDataPoint[] {
  if (!data || !Array.isArray(data)) {
    console.warn('Invalid data format received from R API', data);
    return [];
  }

  // Sort data by date
  const sortedData = [...data].sort((a, b) => {
    return new Date(a.week).getTime() - new Date(b.week).getTime();
  });

  // Identify key fields from R API response for the data
  const result = sortedData.map(item => {
    // Check if this is a forecast or historical point
    const isForecastPeriod = item.type === 'Plan';
    
    // For observed data, use the actual revenue, for forecast use null
    const revenue = isForecastPeriod ? null : item.revenue;
    
    // Properly handle potential inconsistencies in field names
    let forecast = typeof item.rev_fc !== 'undefined' ? item.rev_fc : 
                    (typeof item.revenue_fc !== 'undefined' ? item.revenue_fc : null);
                    
    // Apply minimum zero floor to forecast values
    if (forecast !== null && forecast < 0) {
      console.warn(`[ForecastApiService] Negative forecast value ${forecast} found for ${item.week}, setting to 0`);
      forecast = 0;
    }
    
    // Residual (difference between actual and forecast)
    const residual = typeof item.rev_resid !== 'undefined' ? item.rev_resid : 
                   (typeof item.revenue_resid !== 'undefined' ? item.revenue_resid : null);
    
    // Get UCL/LCL values directly from the data if available
    let ucl = null;
    let lcl = null;
    
    if (item.UCL !== undefined && item.LCL !== undefined) {
      ucl = item.UCL;
      lcl = item.LCL;
    } else if (item.ucl !== undefined && item.lcl !== undefined) {
      ucl = item.ucl;
      lcl = item.lcl;
    } else if (forecast !== null) {
      // Fallback calculation if UCL/LCL not provided
      const historicalResiduals = sortedData
        .filter(d => d.type === 'Observed' && (d.rev_resid !== undefined || d.revenue_resid !== undefined))
        .map(d => d.rev_resid !== undefined ? d.rev_resid : d.revenue_resid)
        .filter(r => r !== null && r !== undefined);

      if (historicalResiduals.length > 0) {
        const residualStdDev = this.calculateStandardDeviation(historicalResiduals);
        const multiplier = 2; // 2 sigma for control limits
        ucl = forecast + (multiplier * residualStdDev);
        lcl = forecast - (multiplier * residualStdDev);
        
        if (lcl < 0) lcl = 0;
        if (ucl < 0) ucl = 0;
      }
    }

    // Ensure all revenue-related values have minimum zero floor
    const finalRevenue = revenue !== null && revenue < 0 ? 0 : revenue;
    const finalForecast = forecast !== null && forecast < 0 ? 0 : forecast;
    const finalUcl = ucl !== null && ucl < 0 ? 0 : ucl;
    const finalLcl = lcl !== null && lcl < 0 ? 0 : lcl;

    return {
      date: item.week,
      revenue: finalRevenue,
      forecast: finalForecast,
      residual,
      ucl: finalUcl,
      lcl: finalLcl,
      isForecastPeriod,
      violations: [],
      violation: null
    };
  });

  console.log(`Processed ${result.length} forecast data points`);
  
  // Apply Shewhart rules to identify statistical violations
  return ShewhartRules.applyRules(result);
}

/**
 * Calculate standard deviation for an array of numbers
 */
private calculateStandardDeviation(values: number[]): number {
  if (values.length === 0) return 0;
  
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  
  return Math.sqrt(variance);
}
}

export const forecastApiService = new ForecastApiService();

