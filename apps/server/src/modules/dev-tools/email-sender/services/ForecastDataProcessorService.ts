// apps/server/src/modules/dev-tools/email-sender/services/ForecastDataProcessorService.ts

import { log } from '../../../../utils/log';

interface ProcessedForecastData {
  week: string;
  type: string;
  revenue?: number;
  impressions?: number;
  clicks?: number;
  cost?: number;
  revenue_fc?: number;
  impressions_fc?: number;
  clicks_fc?: number;
  cost_fc?: number;
  revenue_lcl?: number;
  revenue_ucl?: number;
  revenue_violation?: string | null;
  clicks_lcl?: number;
  clicks_ucl?: number;
  clicks_violation?: string | null;
  impressions_lcl?: number;
  impressions_ucl?: number;
  impressions_violation?: string | null;
  cost_lcl?: number;
  cost_ucl?: number;
  cost_violation?: string | null;
}

export class ForecastDataProcessorService {
  async processRawForecastData(rawData: any[]): Promise<ProcessedForecastData[]> {
    log.info('ForecastProcessor', 'Processing', rawData.length, 'raw forecast data points');
    
    // Sort data by date to ensure proper chronological order
    const sortedData = [...rawData].sort((a, b) => new Date(a.week).getTime() - new Date(b.week).getTime());
    
    log.info('ForecastProcessor', 'Data sorted by week, date range:', sortedData[0]?.week, 'to', sortedData[sortedData.length - 1]?.week);

    // Apply Shewhart rules processing similar to SEM forecast frontend
    const metrics = ['revenue', 'clicks', 'impressions', 'cost'];
    let processedData: ProcessedForecastData[] = [...sortedData];

    log.info('ForecastProcessor', 'Processing metrics:', metrics.join(', '));

    // Process each metric individually to match the SEM forecast feature exactly
    for (const metric of metrics) {
      log.info('ForecastProcessor', 'Processing metric:', metric);
      
      // Transform data into format for Shewhart rules - ensure we include ALL data points
      let tempData = sortedData.map(item => ({
        date: item.week,
        revenue: item[metric] ?? null, // Using 'revenue' as the generic value field
        forecast: item[`${metric}_fc`] ?? null,
        isForecastPeriod: item.type === 'Plan',
        violation: null,
        residual: null,
      }));

      log.info('ForecastProcessor', 'Temp data for', metric, ':', tempData.length, 'points');
      log.info('ForecastProcessor', 'Observed vs forecast periods:', tempData.filter(d => !d.isForecastPeriod).length, 'vs', tempData.filter(d => d.isForecastPeriod).length);

      // Apply enhanced Shewhart-like processing that matches the frontend logic exactly
      const dataWithViolations = this.applyEnhancedShewhartRules(tempData);
      
      // Calculate LCL/UCL based on the residuals from observed data only
      const observedResiduals = dataWithViolations
        .filter(d => !d.isForecastPeriod && d.residual !== null && d.residual !== undefined)
        .map(d => d.residual!);
      
      log.info('ForecastProcessor', 'Observed residuals for', metric, ':', observedResiduals.length, 'points');
      
      const residualStdDev = this.calculateStandardDeviation(observedResiduals);
      log.info('ForecastProcessor', 'Standard deviation for', metric, ':', residualStdDev);
      
      const multiplier = 2; // 2 sigma for control limits (matches frontend)

      // Merge the results back into the main dataset with proper control limits for ALL points
      processedData = processedData.map((item, index) => {
        const correspondingProcessedItem = dataWithViolations[index];
        if (!correspondingProcessedItem) return item;

        const forecastValue = item[`${metric}_fc` as keyof ProcessedForecastData] as number;
        let ucl: number | undefined = undefined;
        let lcl: number | undefined = undefined;

        // Calculate control limits for all points that have forecast values
        if (forecastValue !== undefined && forecastValue !== null && residualStdDev > 0) {
            ucl = forecastValue + (multiplier * residualStdDev);
            lcl = Math.max(0, forecastValue - (multiplier * residualStdDev)); // LCL cannot be negative
        }

        return {
          ...item,
          [`${metric}_lcl`]: lcl,
          [`${metric}_ucl`]: ucl,
          [`${metric}_violation`]: correspondingProcessedItem.violation,
        };
      });
    }

    log.info('ForecastProcessor', 'Processing complete. Sample processed data:', processedData.slice(0, 3).map(item => ({
        week: item.week,
        type: item.type,
        revenue: item.revenue,
        revenue_fc: item.revenue_fc,
        revenue_lcl: item.revenue_lcl,
        revenue_ucl: item.revenue_ucl,
        revenue_violation: item.revenue_violation
      })));

    return processedData;
  }

  private applyEnhancedShewhartRules(data: any[]): any[] {
    if (!data || data.length === 0) {
      log.info('ForecastProcessor', 'No data provided to Shewhart rules');
      return data;
    }

    const processedData = data.map(d => ({ ...d }));

    // Calculate residuals for observed data only (matches frontend logic)
    const observedData = processedData.filter(d => !d.isForecastPeriod);
    log.info('ForecastProcessor', 'Observed data points for Shewhart rules:', observedData.length);
    
    if (observedData.length < 2) {
      log.info('ForecastProcessor', 'Insufficient observed data for Shewhart rules');
      return processedData;
    }

    // Calculate residuals (actual - forecast) for observed data only
    const residuals = observedData
      .filter(d => d.revenue !== null && d.forecast !== null)
      .map(d => {
        const residual = (d.revenue || 0) - (d.forecast || 0);
        d.residual = residual;
        return residual;
      });

    log.info('ForecastProcessor', 'Calculated', residuals.length, 'residuals');

    if (residuals.length < 2) {
      log.info('ForecastProcessor', 'Insufficient residuals for moving range calculation');
      return processedData;
    }

    // Calculate moving ranges (matches frontend ShewhartRules exactly)
    const movingRanges: number[] = [];
    for (let i = 1; i < residuals.length; i++) {
      movingRanges.push(Math.abs(residuals[i]! - residuals[i - 1]!));
    }

    const mrBar = movingRanges.reduce((sum, mr) => sum + mr, 0) / movingRanges.length;
    const d2 = 1.128; // d2 constant for subgroup size = 2
    const sigma = mrBar / d2;

    log.info('ForecastProcessor', 'Calculated sigma:', sigma);

    if (sigma === 0) {
      log.info('ForecastProcessor', 'Zero sigma, no variation detected');
      return processedData;
    }

    let violationsDetected = 0;

    // Apply violation detection rules (matches frontend ShewhartRules exactly)
    for (let i = 0; i < observedData.length; i++) {
        const point = observedData[i]!;
        if (point.revenue === null || point.forecast === null || point.residual === undefined || point.residual === null) continue;

        const zScore = point.residual / sigma;

        // Rule 1: Point beyond 3 sigma
        if (Math.abs(zScore) > 3) {
            point.violation = 'Limit';
            violationsDetected++;
            continue;
        }

        // Rule 2: Trend of 6+ consecutive points
        if (i >= 5) {
            const trendPoints = observedData.slice(i - 5, i + 1);
            if (trendPoints.every(p => p.residual !== null && p.residual !== undefined)) {
                const signs = trendPoints.map((p, j) => j > 0 ? Math.sign(p.residual! - trendPoints[j-1]!.residual!) : 0).slice(1);
                if (signs.every(s => s === 1) || signs.every(s => s === -1)) {
                    point.violation = 'Trend';
                    violationsDetected++;
                    continue;
                }
            }
        }

        // Rule 3: 2 out of 3 consecutive points beyond 2 sigma
        if (i >= 2) {
            const threePoints = observedData.slice(i - 2, i + 1);
            const zScores = threePoints.map(p => (p.residual ?? 0) / sigma);
            const highZScores = zScores.filter(z => Math.abs(z) > 2);
            if (highZScores.length >= 2) {
                const signs = highZScores.map(z => Math.sign(z));
                if (signs.every(s => s === signs[0])) {
                    point.violation = 'Medium Shift';
                    violationsDetected++;
                    continue;
                }
            }
        }

        // Rule 4: 4 out of 5 consecutive points beyond 1 sigma
        if (i >= 4) {
            const fivePoints = observedData.slice(i - 4, i + 1);
            const zScores = fivePoints.map(p => (p.residual ?? 0) / sigma);
            const midZScores = zScores.filter(z => Math.abs(z) > 1);
            if (midZScores.length >= 4) {
                const signs = midZScores.map(z => Math.sign(z));
                if (signs.every(s => s === signs[0])) {
                    point.violation = 'Small Shift';
                    violationsDetected++;
                    continue;
                }
            }
        }
    }
    
    log.info('ForecastProcessor', 'Detected', violationsDetected, 'violations');
    return processedData;
  }

  private calculateStandardDeviation(values: number[]): number {
    if (values.length < 2) {
      log.info('ForecastProcessor', 'Cannot calculate std dev with < 2 values');
      return 0;
    }
    
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (values.length - 1);
    const stdDev = Math.sqrt(variance);
    
    log.info('ForecastProcessor', 'Calculated standard deviation:', stdDev, 'from', values.length, 'values');
    return stdDev;
  }
}