// apps/server/src/modules/sem/cos-trendlines/services/BaseMetricsService.ts
import { AdMetrics } from '@argos/types';

/**
 * Base service with common metrics calculation methods
 */
export class BaseMetricsService {
  /**
   * Calculate derived metrics like CTR, CPC, etc. from base metrics
   */
  protected calculateDerivedMetrics(metrics: AdMetrics): void {
    // Calculate CTR and CPM if impressions exist
    if (metrics.impressions > 0) {
      metrics.ctr = metrics.clicks / metrics.impressions;
      metrics.cpm = (metrics.cost / metrics.impressions) * 1000;
    }
    
    // Calculate CPC, convRate, and VPC if clicks exist
    if (metrics.clicks > 0) {
      metrics.cpc = metrics.cost / metrics.clicks;
      metrics.convRate = metrics.conversions / metrics.clicks;
      metrics.vpc = metrics.conversionValue / metrics.clicks;
    }
    
    // Calculate CPA and AOV if conversions exist
    if (metrics.conversions > 0) {
      metrics.cpa = metrics.cost / metrics.conversions;
      metrics.aov = metrics.conversionValue / metrics.conversions;
    }
    
    // Calculate COS and ROAS if conversion value exists
    if (metrics.conversionValue > 0) {
      metrics.cos = metrics.cost / metrics.conversionValue;
      metrics.roas = metrics.conversionValue / metrics.cost;
    }
  }

  /**
   * Apply rolling average to a dataset
   */
  protected applyRollingAverage(data: AdMetrics[], days: number): AdMetrics[] {
    if (!data || data.length === 0 || !days || days <= 1) {
      return data;
    }

    return data.map((currentMetric, index) => {
      // For indices less than the window size, we can't do a full window
      // So we'll use a partial window (whatever data we have up to this point)
      const startIndex = Math.max(0, index - days + 1);
      const windowSize = index - startIndex + 1;
      
      if (windowSize <= 1) {
        return { ...currentMetric }; // Return copy of the current metric if we can't calculate an average
      }

      const windowData = data.slice(startIndex, index + 1);
      
      // Initialize result metric with the date from current data point
      const result: AdMetrics = {
        date: currentMetric.date,
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionValue: 0,
        accountId: undefined
      };

      // Calculate sum for each base metric
      windowData.forEach(metric => {
        result.impressions += metric.impressions || 0;
        result.clicks += metric.clicks || 0;
        result.cost += metric.cost || 0;
        result.conversions += metric.conversions || 0;
        result.conversionValue += metric.conversionValue || 0;
      });

      // Divide by window size to get average
      result.impressions /= windowSize;
      result.clicks /= windowSize;
      result.cost /= windowSize;
      result.conversions /= windowSize;
      result.conversionValue /= windowSize;

      // Recalculate derived metrics
      this.calculateDerivedMetrics(result);

      return result;
    });
  }
}