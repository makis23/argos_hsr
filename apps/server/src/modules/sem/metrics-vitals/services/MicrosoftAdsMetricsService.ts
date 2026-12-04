// apps/server/src/modules/sem/metrics-vitals/services/MicrosoftAdsMetricsService.ts
import { AdPlatformFilters, ChartData, AdMetrics } from '@argos/types';
import { MetricsService } from './MetricsService';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { MetricsVitalsLagService } from './MetricsVitalsLagService';
import { log } from '../../../../utils/log';

/**
 * Service for handling Microsoft Ads metrics data
 * 
 */
export class MicrosoftAdsMetricsService extends MetricsService {
  private readonly sharedService: SharedMicrosoftAdsService;
 
  constructor() {
    super();
    this.sharedService = SharedMicrosoftAdsService.getInstance();
  }






public async getMetricsData(filters: AdPlatformFilters): Promise<ChartData> {
  log.info('metrics-vitals', 'Microsoft Ads Metrics Service: Getting data with filters:', filters);
  
  const { currentDates, comparisonDates } = this.calculateComparisonDates(
    filters.startDate, 
    filters.endDate, 
    filters.comparison
  );
  
  log.info('metrics-vitals', 'Date ranges calculated:', { currentDates, comparisonDates });

  try {
    // Fetch current period data using shared service with labels
    log.info('metrics-vitals', 'Fetching current period data with labels...');
    const currentPeriodRawData = await this.sharedService.fetchMicrosoftAdsDataWithLabels({
      ...filters,
      startDate: currentDates.startDate,
      endDate: currentDates.endDate
    }, {
      includeDetail: false,
      aggregateByDate: false  // Get campaign-level data 
    });
    
    // Apply filters to the raw data (using labels instead of tiers)
    const filteredCurrentData = this.applyFiltersWithLabels(currentPeriodRawData, filters);

    // Apply conversion lag adjustment while rows still carry accountId and adType
    const lagAdjustedCurrentData = filters.useLag
      ? await MetricsVitalsLagService.applyLag(filteredCurrentData, 'microsoft')
      : filteredCurrentData;

    // Aggregate the filtered data by date
    const aggregatedCurrentData = this.aggregateByDate(lagAdjustedCurrentData);
    
    // Fill in missing dates with zero values
    const currentPeriodData = this.fillMissingDates(
      aggregatedCurrentData, 
      currentDates.startDate, 
      currentDates.endDate
    );
    log.info('metrics-vitals', `Processed ${currentPeriodData.length} current period metrics (with filled dates)`);

    // Fetch comparison period data using shared service with labels
    log.info('metrics-vitals', 'Fetching comparison period data with labels...');
    const comparisonPeriodRawData = await this.sharedService.fetchMicrosoftAdsDataWithLabels({
      ...filters,
      startDate: comparisonDates.startDate,
      endDate: comparisonDates.endDate
    }, {
      includeDetail: false,
      aggregateByDate: false  // Get campaign-level data 
    });
    
    // Apply filters to the comparison data (using labels instead of tiers)
    const filteredComparisonData = this.applyFiltersWithLabels(comparisonPeriodRawData, filters);

    // Apply conversion lag adjustment while rows still carry accountId and adType
    const lagAdjustedComparisonData = filters.useLag
      ? await MetricsVitalsLagService.applyLag(filteredComparisonData, 'microsoft')
      : filteredComparisonData;

    // Aggregate the filtered data by date
    const aggregatedComparisonData = this.aggregateByDate(lagAdjustedComparisonData);
    
    // Fill in missing dates with zero values
    const comparisonPeriodData = this.fillMissingDates(
      aggregatedComparisonData, 
      comparisonDates.startDate, 
      comparisonDates.endDate
    );
    log.info('metrics-vitals', `Processed ${comparisonPeriodData.length} comparison period metrics (with filled dates)`);

    // Apply rolling average if specified 
    const processedCurrentPeriod = filters.rollingAverage 
      ? this.applyRollingAverage(currentPeriodData, filters.rollingAverage) 
      : currentPeriodData;
    
    const processedComparisonPeriod = filters.rollingAverage 
      ? this.applyRollingAverage(comparisonPeriodData, filters.rollingAverage) 
      : comparisonPeriodData;

    // Create date mapping
    const dateMapping = this.createDateMapping(
      currentDates.startDate,
      currentDates.endDate,
      comparisonDates.startDate,
      comparisonDates.endDate
    );

    return {
      currentPeriod: processedCurrentPeriod,
      comparisonPeriod: processedComparisonPeriod,
      dateMapping
    };
  } catch (error) {
    log.error('metrics-vitals', 'Error in Microsoft Ads Metrics Service:', error);
    throw error;
  }
}



 
/**
 * Apply filters to Microsoft Ads data using labels instead of tiers
 */
private applyFiltersWithLabels(data: any[], filters: AdPlatformFilters): any[] {
  return data.filter(item => {
    // Filter by ad formats
    if (filters.adFormats && filters.adFormats.length > 0) {
      const adTypeMatch = filters.adFormats.some(format => {
        switch (format) {
          case 'SHOPPING':
            return item.adType === 'Shopping';
          case 'TEXT/OTHER':
            return item.adType === 'Text';
          case 'SEARCH':
            return item.adType === 'Text';
          default:
            return false;
        }
      });
      if (!adTypeMatch) return false;
    }

    // Filter by labels instead of tiers - check if campaign has any of the selected labels
    if (filters.labels && filters.labels.length > 0) {
      const campaignLabels = item.labels || [];
      
      // Process labels to extract the reporting_ prefix labels
      const reportingLabels = campaignLabels
        .filter((label: string) => label.startsWith('reporting_'))
        .map((label: string) => label.replace('reporting_', ''));
      
      // Check if any of the campaign's processed labels match the selected filters
      const hasMatchingLabel = filters.labels.some(selectedLabel => 
        reportingLabels.includes(selectedLabel)
      );
      
      if (!hasMatchingLabel) return false;
    }

    return true;
  });
}
















  /**
   * Aggregate campaign-level data by date
   */
  private aggregateByDate(data: any[]): AdMetrics[] {
    const dateMap = new Map<string, AdMetrics>();

    data.forEach(item => {
      const date = item.date;
      if (!dateMap.has(date)) {
        dateMap.set(date, {
          date,
          impressions: 0,
          clicks: 0,
          cost: 0,
          conversions: 0,
          conversionValue: 0,
          accountId: undefined
        });
      }

      const existing = dateMap.get(date)!;
      
      existing.impressions += item.impressions || 0;
      existing.clicks += item.clicks || 0;
      existing.cost += item.cost || 0;
      existing.conversions += item.conversions || 0; 
      existing.conversionValue += item.conversion_value || item.conversionValue || 0; 
    });

    // Calculate derived metrics for each date
    const results = Array.from(dateMap.values());
    results.forEach(metric => {
      this.calculateDerivedMetrics(metric);
    });

    return results.sort((a, b) => a.date.localeCompare(b.date));
  }}