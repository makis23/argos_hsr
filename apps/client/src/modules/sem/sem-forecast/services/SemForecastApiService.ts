// apps/client/src/modules/sem/sem-forecast/services/SemForecastApiService.ts
import env from '@/config/env';
import { ShewhartRules } from '../utils/ShewhartRules';
import { ViolationType, RawForecastData, ProcessedForecastData } from '@argos/types';



interface DateRangeOptions {
  historicalRange: string;
  forecastRange: string;
}

type Metric = 'revenue' | 'cost' | 'impressions' | 'clicks';

class SemForecastApiService {
  /**
   * Fetches and processes SEM forecast data.
   */
  async getForecastData(
    clientId: string,
    websiteId: string,
    dateRangeOptions?: DateRangeOptions,
    modelVersion: string = 'v1'
  ): Promise<ProcessedForecastData[]> {
    const forecastHorizon = dateRangeOptions
      ? this.calculateForecastHorizon(dateRangeOptions.forecastRange)
      : 26;

    const rawData = await this.fetchRawData(clientId, websiteId, forecastHorizon, modelVersion);
    if (!rawData || rawData.length === 0) {
      return [];
    }

    const metrics: Metric[] = ['revenue', 'clicks', 'impressions', 'cost'];
    let processedData: ProcessedForecastData[] = [...rawData];

    for (const metric of metrics) {
      let tempData = rawData.map(item => ({
        date: item.week,
        revenue: item[metric] ?? null,
        forecast: item[`${metric}_fc`] ?? null,
        isForecastPeriod: item.type === 'Plan',
        violation: null,
      }));

      const dataWithViolations = ShewhartRules.applyRules(tempData as any);

      const observedResiduals = dataWithViolations
        .filter(d => !d.isForecastPeriod && d.residual !== null && d.residual !== undefined)
        .map(d => d.residual!);

      const residualStdDev = this.calculateStandardDeviation(observedResiduals);
      const multiplier = 2;

      processedData = processedData.map((item, index) => {
        const correspondingProcessedItem = dataWithViolations[index];
        if (!correspondingProcessedItem) return item;

        const forecastValue = item[`${metric}_fc`];
        let ucl: number | undefined = undefined;
        let lcl: number | undefined = undefined;

        if (forecastValue !== undefined && forecastValue !== null) {
          ucl = forecastValue + (multiplier * residualStdDev);
          lcl = Math.max(0, forecastValue - (multiplier * residualStdDev));
        }

        return {
          ...item,
          [`${metric}_lcl`]: lcl,
          [`${metric}_ucl`]: ucl,
          [`${metric}_violation`]: correspondingProcessedItem.violation,
        };
      });
    }

    if (dateRangeOptions) {
      processedData = this.filterHistoricalData(processedData, dateRangeOptions.historicalRange);
      processedData = this.filterForecastData(processedData, dateRangeOptions.forecastRange);
    }

    return processedData;
  }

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

  private filterHistoricalData(data: ProcessedForecastData[], historicalRange: string): ProcessedForecastData[] {
    if (historicalRange === 'all') return data;

    const observedData = data.filter(d => d.type === 'Observed');
    if (observedData.length === 0) return data;

    const latestDate = new Date(observedData[observedData.length - 1]!.week);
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

    return data.filter(d => new Date(d.week) >= cutoffDate);
  }

  private filterForecastData(data: ProcessedForecastData[], forecastRange: string): ProcessedForecastData[] {
    const planData = data.filter(d => d.type === 'Plan');
    const observedData = data.filter(d => d.type === 'Observed');
  
    if (planData.length === 0) return data;
  
    const latestObservedDate = observedData.length > 0
      ? new Date(observedData[observedData.length - 1]!.week)
      : new Date();
  
    let endDate: Date;
  
    switch (forecastRange) {
      case 'quarter':
        const currentQuarter = Math.floor(latestObservedDate.getMonth() / 3);
        endDate = new Date(latestObservedDate.getFullYear(), (currentQuarter + 1) * 3, 0);
        break;
      case 'next_quarter':
        const nextQuarter = Math.floor(latestObservedDate.getMonth() / 3) + 2;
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
  
    const filteredPlanData = planData.filter(d => new Date(d.week) <= endDate);
    return [...observedData, ...filteredPlanData];
  }

  /**
   * Fetches the raw forecast data from the backend API.
   */
  private async fetchRawData(
    clientId: string,
    websiteId: string,
    forecastHorizon: number = 26,
    modelVersion: string = 'v1'
  ): Promise<RawForecastData[]> {
    try {
      const response = await fetch(`${env.API_URL}/api/sem/forecast/data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId,
          websiteId,
          forecastHorizon,
          modelVersion
        }),
      });

      if (!response.ok) {
        const errorBody = await response.json();
        throw new Error(errorBody.error || `Error fetching forecast data: ${response.statusText}`);
      }
      const result = await response.json();
      return result.success ? result.data : [];
    } catch (err) {
      console.error('Error in fetchRawData:', err);
      throw err;
    }
  }

  /**
   * Calculates the standard deviation for an array of numbers.
   */
  private calculateStandardDeviation(values: number[]): number {
    if (values.length < 2) return 0;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (values.length - 1);
    return Math.sqrt(variance);
  }
}

export const semForecastApiService = new SemForecastApiService();

