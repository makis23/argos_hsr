// apps/client/src/modules/seo/exec-summary/utils/ShewhartRules.ts
import { ProcessedRevenueDataPoint, ViolationType } from '@argos/types';

/**
 * Implements Shewhart rules for statistical process control charts
 * These are the same rules used in the original STIR implementation
 */
export class ShewhartRules {




  
/**
 * Applies Shewhart rules to identify violations in time series data - matching original Shiny implementation
 * @param data Array of revenue data points
 * @returns The same array with violation types identified
 */
static applyRules(data: ProcessedRevenueDataPoint[]): ProcessedRevenueDataPoint[] {
  if (!data || data.length === 0) return data;

  // Create a copy of the data to avoid modifying the original
  const processedData = [...data];
  
  // Step 1: Calculate sigma for the historical data (observed only)
  const observedData = processedData.filter(d => !d.isForecastPeriod);
  if (observedData.length === 0) return processedData;
  
  // Calculate residuals (actual - forecast) for observed data - matching Shiny implementation
  const residuals = observedData
    .filter(d => d.revenue !== null && d.forecast !== null)
    .map(d => (d.revenue || 0) - (d.forecast || 0));
  
  if (residuals.length < 2) return processedData; // Need at least 2 points
  
  // Calculate moving ranges (absolute differences between consecutive residuals)
  const movingRanges: number[] = [];
  for (let i = 1; i < residuals.length; i++) {
    movingRanges.push(Math.abs(residuals[i]! - residuals[i - 1]!));
  }
  
  // Calculate average moving range
  const mrBar = movingRanges.reduce((sum, mr) => sum + mr, 0) / movingRanges.length;
  
  // Calculate estimated sigma using MR method - exactly matching Shiny implementation
  const d2 = 1.128; // d2 constant for subgroup size = 2
  const sigma = mrBar / d2;
  
  // Only apply rules to observed data
  for (let i = 0; i < observedData.length; i++) {
    const point = observedData[i]!;
    
    // Skip points with missing data
    if (point.revenue === null || point.forecast === null) continue;
    
    // Calculate residual (actual - forecast) - CRITICAL to match Shiny implementation
    const residual = point.revenue - point.forecast;
    const zScore = residual / sigma;
    
    // Rule 1: Point beyond 3 sigma from centerline (out of control limits) - "Limit" violation
    if (Math.abs(zScore) > 3) {
      point.violation = 'Limit';
      continue; // Skip checking other rules if already in violation
    }
    
    // Rule 2: Trend of 6+ consecutive points increasing or decreasing - "Trend" violation
    if (i >= 5) { // Need at least 6 points
      // Directly calculate trend using sign of residual differences
      const sixTrend = observedData.slice(Math.max(0, i-5), i+1)
        .map(p => p.residual || 0);
      
      // Check if all differences have the same sign (all increasing or all decreasing)
      let trendDetected = true;
      const sign = Math.sign(sixTrend[1]! - sixTrend[0]!);
      
      for (let j = 2; j < sixTrend.length; j++) {
        if (Math.sign(sixTrend[j]! - sixTrend[j-1]!) !== sign) {
          trendDetected = false;
          break;
        }
      }
      
      if (trendDetected) {
        point.violation = 'Trend';
        continue;
      }
    }
    
    // Rule 3: 2 out of 3 consecutive points beyond 2 sigma on same side - "Medium Shift" violation
    if (i >= 2) { // Need at least 3 points
      const previousPoint1 = observedData[i - 1]!;
      const previousPoint2 = observedData[i - 2]!;
      
      if (previousPoint1.revenue !== null && previousPoint2.revenue !== null && 
          previousPoint1.forecast !== null && previousPoint2.forecast !== null) {
        
        const residual1 = (previousPoint1.revenue - previousPoint1.forecast) / sigma;
        const residual2 = (previousPoint2.revenue - previousPoint2.forecast) / sigma;
        
        const twoSigmaCount = (Math.abs(zScore) > 2 ? 1 : 0) + 
                             (Math.abs(residual1) > 2 ? 1 : 0) + 
                             (Math.abs(residual2) > 2 ? 1 : 0);
                             
        const sameSide = Math.sign(zScore) === Math.sign(residual1) && 
                         Math.sign(zScore) === Math.sign(residual2);
                         
        if (twoSigmaCount >= 2 && sameSide) {
          point.violation = 'Medium Shift';
          continue;
        }
      }
    }
    
    // Rule 4: 4 out of 5 consecutive points beyond 1 sigma on same side - "Small Shift" violation
    if (i >= 4) { // Need at least 5 points
      const points = [point].concat(observedData.slice(i-4, i));
      
      // Count points beyond 1 sigma
      let countBeyond1Sigma = 0;
      const direction = Math.sign(zScore);
      let sameDirection = true;
      
      for (const p of points) {
        if (p.revenue === null || p.forecast === null) {
          sameDirection = false;
          break;
        }
        
        const pResidual = p.revenue - p.forecast;
        const pZScore = pResidual / sigma;
        
        if (Math.abs(pZScore) > 1) {
          if (Math.sign(pZScore) === direction) {
            countBeyond1Sigma++;
          } else {
            sameDirection = false;
            break;
          }
        }
      }
      
      if (countBeyond1Sigma >= 4 && sameDirection) {
        point.violation = 'Small Shift';
      }
    }
  }
  
  return processedData;
}






}