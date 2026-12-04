// apps/client/src/modules/sem/sem-forecast/utils/ShewhartRules.ts
import { ProcessedRevenueDataPoint, ViolationType } from '@argos/types';

/**
 * A temporary interface to match the structure expected by the applyRules function.
 * The original function was designed for a single "revenue" metric.
 */
interface TempDataPoint {
  date: string;
  revenue: number | null;
  forecast: number | null;
  residual?: number | null;
  isForecastPeriod: boolean;
  violation: ViolationType | null;
}

/**
 * Implements Shewhart rules for statistical process control charts.
 * This is a copy of the logic from the Exec Summary feature, adapted for reuse.
 */
export class ShewhartRules {
  /**
   * Applies Shewhart rules to a dataset for a single metric.
   * @param data Array of data points for a specific metric (e.g., clicks, impressions).
   * @returns The same array with violation types identified.
   */
  static applyRules(data: TempDataPoint[]): TempDataPoint[] {
    if (!data || data.length === 0) return data;

    const processedData = data.map(d => ({ ...d }));

    // Step 1: Calculate sigma for the historical data (observed only)
    const observedData = processedData.filter(d => !d.isForecastPeriod);
    if (observedData.length < 2) return processedData;

    // Calculate residuals (actual - forecast) for observed data
    const residuals = observedData
      .filter(d => d.revenue !== null && d.forecast !== null)
      .map(d => {
        const residual = (d.revenue || 0) - (d.forecast || 0);
        d.residual = residual;
        return residual;
      });

    if (residuals.length < 2) return processedData;

    // Calculate moving ranges (absolute differences between consecutive residuals)
    const movingRanges: number[] = [];
    for (let i = 1; i < residuals.length; i++) {
      movingRanges.push(Math.abs(residuals[i]! - residuals[i - 1]!));
    }

    const mrBar = movingRanges.reduce((sum, mr) => sum + mr, 0) / movingRanges.length;
    const d2 = 1.128; // d2 constant for subgroup size = 2
    const sigma = mrBar / d2;

    if (sigma === 0) return processedData; // Avoid division by zero if all residuals are the same

    // Apply rules to observed data points
    for (let i = 0; i < observedData.length; i++) {
        const point = observedData[i]!;
        if (point.revenue === null || point.forecast === null || point.residual === undefined || point.residual === null) continue;

        const zScore = point.residual / sigma;

        // Rule 1: Point beyond 3 sigma
        if (Math.abs(zScore) > 3) {
            point.violation = 'Limit';
            continue;
        }

        // Rule 2: Trend of 6+ consecutive points
        if (i >= 5) {
            const trendPoints = observedData.slice(i - 5, i + 1);
            if (trendPoints.every(p => p.residual !== null && p.residual !== undefined)) {
                const signs = trendPoints.map((p, j) => j > 0 ? Math.sign(p.residual! - trendPoints[j-1]!.residual!) : 0).slice(1);
                if (signs.every(s => s === 1) || signs.every(s => s === -1)) {
                    point.violation = 'Trend';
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
                    continue;
                }
            }
        }
    }
    return processedData;
  }
}
