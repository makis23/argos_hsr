// apps/server/src/modules/sem/metrics-vitals/service.ts

import { AdMetrics, AdPlatformFilters, ChartData } from '@argos/types';
import { MetricsServiceFactory } from './services/PlatformMetricsService';
import { log } from '../../../utils/log';


class AdPlatformsService {
  /**
   * Get metrics data for a specific platform or both platforms combined
   */
  public async getMetricsData(filters: AdPlatformFilters): Promise<ChartData> {
    log.info('metrics-vitals', 'Fetching metrics data with filters:', filters);
    
    try {
      // Handle 'both' platform - fetch from both Google and Microsoft and combine
      if (filters.platform === 'both') {
        return await this.getCombinedMetricsData(filters);
      }
      
      // Single platform - use the factory to get the appropriate metrics service
      const metricsService = MetricsServiceFactory.getService(filters.platform);
      const chartData = await metricsService.getMetricsData(filters);
      
      return chartData;
    } catch (error) {
      log.error('metrics-vitals', 'Error fetching metrics data:', error);
      
      // Return empty data structure instead of throwing to avoid frontend crashes
      return {
        currentPeriod: [],
        comparisonPeriod: [],
        dateMapping: {}
      };
    }
  }

/**
 * Fetch and combine metrics data from both Google and Microsoft
 */

private async getCombinedMetricsData(filters: AdPlatformFilters): Promise<ChartData> {
  log.info('metrics-vitals', 'Fetching combined metrics data from both platforms');
  
  try {
    // Get ad formats with proper undefined handling
    const adFormats = filters.adFormats || [];
    
    // Get labels and separate them by platform
    const allLabels = filters.labels || [];
    const googleLabels: string[] = [];
    const microsoftLabels: string[] = [];
    
    allLabels.forEach(label => {
      if (label.includes('(Google Ads)')) {
        // Remove the platform suffix for filtering
        googleLabels.push(label.replace(' (Google Ads)', ''));
      } else if (label.includes('(Microsoft Ads)')) {
        // Remove the platform suffix for filtering
        microsoftLabels.push(label.replace(' (Microsoft Ads)', ''));
      }
    });
    
    log.info('Combined', `Separated labels - Google: ${googleLabels.length}, Microsoft: ${microsoftLabels.length}`);
    
    // Fetch Google Ads data
    const googleService = MetricsServiceFactory.getService('google');
    const googleFilters = {
      ...filters,
      platform: 'google' as const,
      // Use only Google ad formats
      adFormats: adFormats.filter(format => 
        ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'].includes(format)
      ),
      // Use only Google labels (without suffix)
      labels: googleLabels.length > 0 ? googleLabels : []
    };
    
    let googleData: ChartData = {
      currentPeriod: [],
      comparisonPeriod: [],
      dateMapping: {}
    };
    
    // Only fetch Google data if there are Google labels selected or formats
    if (googleLabels.length > 0 && googleFilters.adFormats.length > 0) {
      log.info('Combined', `Fetching Google data with ${googleLabels.length} labels and ${googleFilters.adFormats.length} formats`);
      googleData = await googleService.getMetricsData(googleFilters);
    } else {
      log.info('Combined', 'Skipping Google data fetch (no labels or formats selected)');
    }
    
    // Fetch Microsoft Ads data
    const microsoftService = MetricsServiceFactory.getService('microsoft');
    const microsoftFilters = {
      ...filters,
      platform: 'microsoft' as const,
      // Use only Microsoft ad formats
      adFormats: adFormats.filter(format => 
        ['SHOPPING', 'TEXT/OTHER'].includes(format)
      ),
      // Use only Microsoft labels (without suffix)
      labels: microsoftLabels.length > 0 ? microsoftLabels : []
    };
    
    let microsoftData: ChartData = {
      currentPeriod: [],
      comparisonPeriod: [],
      dateMapping: {}
    };
    
    // Only fetch Microsoft data if there are Microsoft labels selected or formats
    if (microsoftLabels.length > 0 && microsoftFilters.adFormats.length > 0) {
      log.info('Combined', `Fetching Microsoft data with ${microsoftLabels.length} labels and ${microsoftFilters.adFormats.length} formats`);
      microsoftData = await microsoftService.getMetricsData(microsoftFilters);
    } else {
      log.info('Combined', 'Skipping Microsoft data fetch (no labels or formats selected)');
    }
    
    // Combine the data by merging metrics for each date
    const combinedCurrentPeriod = this.combineMetricsByDate(
      googleData.currentPeriod, 
      microsoftData.currentPeriod
    );
    
    const combinedComparisonPeriod = this.combineMetricsByDate(
      googleData.comparisonPeriod, 
      microsoftData.comparisonPeriod
    );
    
    // Use Google's date mapping (both should be the same)
    const dateMapping = googleData.dateMapping || microsoftData.dateMapping || {};
    
    log.info('Combined', `Final data - Current: ${combinedCurrentPeriod.length} dates, Comparison: ${combinedComparisonPeriod.length} dates`);
    
    return {
      currentPeriod: combinedCurrentPeriod,
      comparisonPeriod: combinedComparisonPeriod,
      dateMapping
    };
  } catch (error) {
    log.error('metrics-vitals', 'Error fetching combined metrics data:', error);
    return {
      currentPeriod: [],
      comparisonPeriod: [],
      dateMapping: {}
    };
  }
}




  /**
   * Combine metrics from two platforms by date
   * Sums up all base metrics and recalculates derived metrics
   */
  private combineMetricsByDate(data1: AdMetrics[], data2: AdMetrics[]): AdMetrics[] {
    const dateMap = new Map<string, AdMetrics>();
    
    // Add data from first platform
    data1.forEach(metric => {
      dateMap.set(metric.date, { ...metric });
    });
    
    // Add or merge data from second platform
    data2.forEach(metric => {
      if (dateMap.has(metric.date)) {
        const existing = dateMap.get(metric.date)!;
        existing.impressions += metric.impressions;
        existing.clicks += metric.clicks;
        existing.cost += metric.cost;
        existing.conversions += metric.conversions;
        existing.conversionValue += metric.conversionValue;
      } else {
        dateMap.set(metric.date, { ...metric });
      }
    });
    
    // Recalculate derived metrics for combined data
    const combined = Array.from(dateMap.values());
    combined.forEach(metric => {
      // CTR = (clicks / impressions) * 100
      metric.ctr = metric.impressions > 0 ? (metric.clicks / metric.impressions) * 100 : 0;
      
      // CPC = cost / clicks
      metric.cpc = metric.clicks > 0 ? metric.cost / metric.clicks : 0;
      
      // CPM = (cost / impressions) * 1000
      metric.cpm = metric.impressions > 0 ? (metric.cost / metric.impressions) * 1000 : 0;
      
      // Conversion Rate = (conversions / clicks) * 100
      metric.convRate = metric.clicks > 0 ? (metric.conversions / metric.clicks) * 100 : 0;

      // ROAS = conversionValue / cost
      metric.roas = metric.cost > 0 ? metric.conversionValue / metric.cost : 0;

      // VPC = conversionValue / clicks
      metric.vpc = metric.clicks > 0 ? metric.conversionValue / metric.clicks : 0;

      // CPA = cost / conversions
      metric.cpa = metric.conversions > 0 ? metric.cost / metric.conversions : 0;

      // AOV = conversionValue / conversions
      metric.aov = metric.conversions > 0 ? metric.conversionValue / metric.conversions : 0;

      // COS = cost / conversionValue
      metric.cos = metric.conversionValue > 0 ? metric.cost / metric.conversionValue : 0;
    });
    
    // Sort by date
    return combined.sort((a, b) => a.date.localeCompare(b.date));
  }
}

export const adPlatformsService = new AdPlatformsService();