// apps/server/src/modules/sem/metrics-vitals/services/BaseMetricsService.ts
import { AdPlatformFilters, ChartData, AdMetrics } from '@argos/types';

/**
 * Base abstract class for metrics services
 * Provides common utility methods for all metrics services    
 */
export abstract class MetricsService {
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
        return currentMetric; // Return the current metric if we can't calculate an average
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
        result.impressions += metric.impressions;
        result.clicks += metric.clicks;
        result.cost += metric.cost;
        result.conversions += metric.conversions;
        result.conversionValue += metric.conversionValue;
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

  /**
   * Calculate derived metrics based on the base metrics
   */
  protected calculateDerivedMetrics(metrics: AdMetrics): void {
    if (metrics.impressions > 0) {
      metrics.ctr = (metrics.clicks / metrics.impressions) * 100; // Store as percentage
      metrics.cpm = (metrics.cost / metrics.impressions) * 1000;
    }

    if (metrics.clicks > 0) {
      metrics.cpc = metrics.cost / metrics.clicks;
      metrics.convRate = (metrics.conversions / metrics.clicks) * 100; // Store as percentage
      metrics.vpc = metrics.conversionValue / metrics.clicks;
    }

    if (metrics.conversions > 0) {
      metrics.cpa = metrics.cost / metrics.conversions;
      metrics.aov = metrics.conversionValue / metrics.conversions;
    }

    if (metrics.conversionValue > 0) {
      metrics.cos = metrics.cost / metrics.conversionValue;
      metrics.roas = metrics.conversionValue / metrics.cost;
    }
  }








  /**
   * Calculate comparison dates based on selected comparison type
   */
  protected calculateComparisonDates(
    startDate: string,
    endDate: string,
    comparison: string
  ): { 
    currentDates: { startDate: string, endDate: string }, 
    comparisonDates: { startDate: string, endDate: string }
  } {
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    // Calculate the duration in days
    const durationMs = end.getTime() - start.getTime();
    const durationDays = Math.ceil(durationMs / (1000 * 60 * 60 * 24));
    
    let comparisonStartDate: Date;
    let comparisonEndDate: Date;
    
    switch (comparison) {
      case 'year':
        // Year over Year - same dates, previous year
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 1);
        break;
        
      case 'month':
        // Month over Month - same dates, previous month
        comparisonStartDate = new Date(start);
        comparisonStartDate.setMonth(start.getMonth() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setMonth(end.getMonth() - 1);
        break;
        
      case 'week':
        // Week over Week - same dates, previous week
        comparisonStartDate = new Date(start);
        comparisonStartDate.setDate(start.getDate() - 7);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setDate(end.getDate() - 7);
        break;
        
      case 'two_years':
        // Two Years Ago - same dates, two years ago
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 2);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 2);
        break;
        
      case 'prev_period':
        // Previous Period - immediately preceding period of the same duration
        comparisonEndDate = new Date(start);
        comparisonEndDate.setDate(comparisonEndDate.getDate() - 1);
        comparisonStartDate = new Date(comparisonEndDate);
        comparisonStartDate.setDate(comparisonStartDate.getDate() - durationDays + 1);
        break;
        
      case 'matching_weekday':
        // YoY (Matching Weekday) - special case for holiday comparison
        // Calculate Thanksgiving Thursday for current year
        const currentYear = start.getFullYear();
        const novemberStart = new Date(currentYear, 10, 1); // November 1st
        const dayOfWeek = novemberStart.getDay(); // 0 = Sunday, 4 = Thursday
        const daysUntilFirstThursday = (11 - dayOfWeek) % 7; // Days until first Thursday
        const fourthThursday = new Date(currentYear, 10, 1 + daysUntilFirstThursday + 21); // Fourth Thursday
        
        // Calculate Thanksgiving Thursday for previous year
        const previousYear = currentYear - 1;
        const prevNovemberStart = new Date(previousYear, 10, 1); // November 1st
        const prevDayOfWeek = prevNovemberStart.getDay();
        const prevDaysUntilFirstThursday = (11 - prevDayOfWeek) % 7;
        const prevFourthThursday = new Date(previousYear, 10, 1 + prevDaysUntilFirstThursday + 21);
        
        // Calculate offset between current date and Thanksgiving
        const offset = end.getTime() - fourthThursday.getTime();
        
        // Apply the same offset to previous year's Thanksgiving
        comparisonEndDate = new Date(prevFourthThursday.getTime() + offset);
        comparisonStartDate = new Date(comparisonEndDate);
        comparisonStartDate.setDate(comparisonStartDate.getDate() - durationDays + 1);
        break;
        
      default:
        // Default to Year over Year
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 1);
    }
    

    return {
      currentDates: {
        startDate,
        endDate
      },


   comparisonDates: {
  startDate: comparisonStartDate.toISOString().split('T')[0] as string,
  endDate: comparisonEndDate.toISOString().split('T')[0] as string
}
    };
  }
/**
 * Create date mapping between comparison dates and current dates
 */
protected createDateMapping(
  currentStartDate: string,
  currentEndDate: string,
  comparisonStartDate: string,
  comparisonEndDate: string
): { [key: string]: string } {
  const mapping: { [key: string]: string } = {};
  
  const currentStart = new Date(currentStartDate);
  const currentEnd = new Date(currentEndDate);
  const comparisonStart = new Date(comparisonStartDate);
  
  // Calculate the duration in days
  const durationMs = currentEnd.getTime() - currentStart.getTime();
  const durationDays = Math.ceil(durationMs / (1000 * 60 * 60 * 24)) + 1; // +1 to include the end date
  
  // Create a mapping for each day
  for (let i = 0; i < durationDays; i++) {
    const currentDate = new Date(currentStart);
    currentDate.setDate(currentDate.getDate() + i);
    
    const comparisonDate = new Date(comparisonStart);
    comparisonDate.setDate(comparisonDate.getDate() + i);
    
    const currentDateStr = currentDate.toISOString().split('T')[0];
    const comparisonDateStr = comparisonDate.toISOString().split('T')[0];
    
    // Ensure both strings are defined before adding to mapping
    if (currentDateStr && comparisonDateStr) {
      mapping[comparisonDateStr] = currentDateStr;
    }
  }
  
  return mapping;
}






/**
 * Fill in missing dates in the dataset with zero values
 * Ensures every date in the range has a data point
 */
protected fillMissingDates(data: AdMetrics[], startDate: string, endDate: string): AdMetrics[] {
  if (!data || data.length === 0) {
    // If no data at all, create zero entries for entire range
    const result: AdMetrics[] = [];
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
      const dateStr = date.toISOString().split('T')[0]!;
      result.push({
        date: dateStr,
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionValue: 0,
        ctr: 0,
        cpc: 0,
        cpm: 0,
        convRate: 0,
        roas: 0,
        accountId: undefined
      });
    }
    
    return result;
  }

  // Create a map of existing dates
  const existingDates = new Map<string, AdMetrics>();
  data.forEach(metric => {
    existingDates.set(metric.date, metric);
  });

  // Generate all dates in the range
  const result: AdMetrics[] = [];
  const start = new Date(startDate);
  const end = new Date(endDate);

  for (let date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
    const dateStr = date.toISOString().split('T')[0]!;
    
    if (existingDates.has(dateStr)) {
      // Use existing data
      result.push(existingDates.get(dateStr)!);
    } else {
      // Create zero entry for missing date
      result.push({
        date: dateStr,
        impressions: 0,
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionValue: 0,
        ctr: 0,
        cpc: 0,
        cpm: 0,
        convRate: 0,
        roas: 0,
        accountId: undefined
      });
    }
  }

  return result;
}








}