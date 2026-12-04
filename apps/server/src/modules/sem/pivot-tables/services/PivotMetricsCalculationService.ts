// apps/server/src/modules/sem/pivot-tables/services/PivotMetricsCalculationService.ts
import { PivotCell } from '@argos/types';

/**
 * Service responsible for calculating metrics for pivot table
 * Modified to better match the old system's approach
 */
export class PivotMetricsCalculationService {
  /**
   * Calculate a metric total for a group of rows
   */
  public calculateMetricTotal(data: any[], metricId: string): number {
    if (!data || data.length === 0) {
      return 0;
    }
    
    switch (metricId) {
      case 'impressions':
      case 'clicks':
      case 'cost':
      case 'conversions':
      case 'conversionValue':
        // Sum these metrics
        return data.reduce((sum, row) => {
          const value = row[metricId];
          // Ensure we're adding a number
          return sum + (typeof value === 'number' ? value : 0);
        }, 0);
        
      case 'ctr':
        // Click-through rate (clicks / impressions)
        const impressions = this.calculateMetricTotal(data, 'impressions');
        const clicks = this.calculateMetricTotal(data, 'clicks');
        return impressions > 0 ? clicks / impressions : 0;
        
      case 'cpc':
        // Cost per click (cost / clicks)
        const totalClicks = this.calculateMetricTotal(data, 'clicks');
        const totalCost = this.calculateMetricTotal(data, 'cost');
        return totalClicks > 0 ? totalCost / totalClicks : 0;
        
      case 'cpm':
        // Cost per thousand impressions (cost / impressions * 1000)
        const totalImpressions = this.calculateMetricTotal(data, 'impressions');
        const costTotal = this.calculateMetricTotal(data, 'cost');
        return totalImpressions > 0 ? (costTotal / totalImpressions) * 1000 : 0;
        
      case 'convRate':
        // Conversion rate (conversions / clicks)
        const clickCount = this.calculateMetricTotal(data, 'clicks');
        const convCount = this.calculateMetricTotal(data, 'conversions');
        return clickCount > 0 ? convCount / clickCount : 0;
        
      case 'aov':
        // Average order value (conversionValue / conversions)
        const convs = this.calculateMetricTotal(data, 'conversions');
        const convValue = this.calculateMetricTotal(data, 'conversionValue');
        return convs > 0 ? convValue / convs : 0;
        
      case 'vpc':
        // Value per click (conversionValue / clicks)
        const clickTotal = this.calculateMetricTotal(data, 'clicks');
        const valueTotal = this.calculateMetricTotal(data, 'conversionValue');
        return clickTotal > 0 ? valueTotal / clickTotal : 0;
        
      case 'cpa':
        // Cost per acquisition (cost / conversions)
        const conversions = this.calculateMetricTotal(data, 'conversions');
        const cost = this.calculateMetricTotal(data, 'cost');
        return conversions > 0 ? cost / conversions : 0;
        
      case 'cos':
        // Cost of sale (cost / conversionValue)
        const value = this.calculateMetricTotal(data, 'conversionValue');
        const costSum = this.calculateMetricTotal(data, 'cost');
        return value > 0 ? costSum / value : 0;
        
      case 'roas':
        // Return on ad spend (conversionValue / cost)
        const conversionValue = this.calculateMetricTotal(data, 'conversionValue');
        const costValue = this.calculateMetricTotal(data, 'cost');
        return costValue > 0 ? conversionValue / costValue : 0;
        
      default:
        // For any unknown metric, try to sum it directly
        return data.reduce((sum, row) => {
          const value = row[metricId];
          return sum + (typeof value === 'number' ? value : 0);
        }, 0);
    }
  }
  
  /**
   * Calculate percent change between two values
   */
  public calculatePercentChange(current: number, previous?: number): number | undefined {
    if (previous === undefined || previous === null || previous === 0) {
      return undefined;
    }
    
    return (current - previous) / previous;
  }

  /**
   * Calculate all metrics for a data group
   * Modified to better match the old system's approach
   */
  public calculateAllMetrics(
    groupData: any[], 
    metrics: string[], 
    comparisonRow?: any
  ): { [key: string]: PivotCell } {
    const metricValues: { [key: string]: PivotCell } = {};
    
    metrics.forEach(metricId => {
      // Calculate the metric for this group
      const total = this.calculateMetricTotal(groupData, metricId);
      
      // Get comparison value if available
      let comparisonValue;
      if (comparisonRow) {
        // For raw metrics, just use the value from comparison data
        if (['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'].includes(metricId)) {
          comparisonValue = comparisonRow[metricId];
        } else {
          // For calculated metrics, recalculate from raw metrics in comparison data
          // This matches the old system's approach of calculating metrics after aggregation
          switch (metricId) {
            case 'ctr':
              comparisonValue = comparisonRow.impressions > 0 
                ? comparisonRow.clicks / comparisonRow.impressions 
                : 0;
              break;
            case 'cpc':
              comparisonValue = comparisonRow.clicks > 0 
                ? comparisonRow.cost / comparisonRow.clicks 
                : 0;
              break;
            case 'cpm':
              comparisonValue = comparisonRow.impressions > 0 
                ? (comparisonRow.cost / comparisonRow.impressions) * 1000 
                : 0;
              break;
            case 'convRate':
              comparisonValue = comparisonRow.clicks > 0 
                ? comparisonRow.conversions / comparisonRow.clicks 
                : 0;
              break;
            case 'aov':
              comparisonValue = comparisonRow.conversions > 0 
                ? comparisonRow.conversionValue / comparisonRow.conversions 
                : 0;
              break;
            case 'vpc':
              comparisonValue = comparisonRow.clicks > 0 
                ? comparisonRow.conversionValue / comparisonRow.clicks 
                : 0;
              break;
            case 'cpa':
              comparisonValue = comparisonRow.conversions > 0 
                ? comparisonRow.cost / comparisonRow.conversions 
                : 0;
              break;
            case 'cos':
              comparisonValue = comparisonRow.conversionValue > 0 
                ? comparisonRow.cost / comparisonRow.conversionValue 
                : 0;
              break;
            case 'roas':
              comparisonValue = comparisonRow.cost > 0 
                ? comparisonRow.conversionValue / comparisonRow.cost 
                : 0;
              break;
          }
        }
      }
      
      // Calculate percent change
      const percentChange = this.calculatePercentChange(total, comparisonValue);
      
      metricValues[metricId] = {
        value: total,
        comparisonValue,
        percentChange
      };
    });
    
    return metricValues;
  }
}