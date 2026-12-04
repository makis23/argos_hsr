// apps/server/src/modules/sem/services/SemDiagnosticsDataService.ts

import { AdPlatformFilters, DateRange } from '@argos/types'; // Import the specific type
import { PivotDataFetchService } from '../pivot-tables/services/PivotDataFetchService';
import { dateService } from '../pivot-tables/services/dateService';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { log } from '../../../utils/log';

interface FetchOptions {
  dimensions: string[];
  metrics: string[];
  clientId?: string;
}

// Define the specific type for comparison to satisfy AdPlatformFilters
type ComparisonType = "year" | "month" | "week" | "two_years" | "prev_period" | "matching_weekday";


/**
 * This service is dedicated to fetching and processing data specifically
 * for the SEM Diagnostics feature. It ensures that only data from campaigns
 * with 'reporting_' labels is used.
 */
export class SemDiagnosticsDataService {
  private readonly dataFetchService: PivotDataFetchService;
  private googleAdsService: SharedGoogleAdsService;
  private microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.dataFetchService = new PivotDataFetchService();
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

  /**
   * Fetches and filters data for the waterfall chart, ensuring only labeled campaigns are included.
   */
  public async getFilteredWaterfallData(
    websiteId: string,
    dateRange: DateRange,
    comparison: string,
    options: FetchOptions
  ): Promise<any> {
    log.info('SemDiagnosticsDataService', `Fetching filtered waterfall data for website ${websiteId}`);

    // Get current and comparison dates as strings
    const currentStartDate = dateRange.from.toISOString().split('T')[0]!;
    const currentEndDate = dateRange.to.toISOString().split('T')[0]!;
    
    const { comparisonDates } = dateService.calculateComparisonDates(
      currentStartDate,
      currentEndDate,
      comparison
    );
    
    // Fetch Google Ads data with labels
    log.info('SemDiagnosticsDataService', 'Fetching Google Ads data with labels...');
    const googleCurrentData = await this.fetchGoogleAdsDataWithLabels({
      clientId: options.clientId!,
      websiteId,
      startDate: dateRange.from.toISOString().split('T')[0]!,
      endDate: dateRange.to.toISOString().split('T')[0]!
    });

    const googleComparisonData = await this.fetchGoogleAdsDataWithLabels({
      clientId: options.clientId!,
      websiteId,
      startDate: comparisonDates.startDate,
      endDate: comparisonDates.endDate
    });

    // Fetch Microsoft Ads data with labels
    log.info('SemDiagnosticsDataService', 'Fetching Microsoft Ads data with labels...');
    const microsoftCurrentData = await this.fetchMicrosoftAdsDataWithLabels({
      clientId: options.clientId!,
      websiteId,
      startDate: dateRange.from.toISOString().split('T')[0]!,
      endDate: dateRange.to.toISOString().split('T')[0]!
    });

    const microsoftComparisonData = await this.fetchMicrosoftAdsDataWithLabels({
      clientId: options.clientId!,
      websiteId,
      startDate: comparisonDates.startDate,
      endDate: comparisonDates.endDate
    });

    // Combine all data
    const allCurrentData = [...googleCurrentData, ...microsoftCurrentData];
    const allComparisonData = [...googleComparisonData, ...microsoftComparisonData];

    const filteredCurrentData = this.filterForReportingLabels(allCurrentData);
    const filteredComparisonData = this.filterForReportingLabels(allComparisonData);

    log.info('SemDiagnosticsDataService', `Current period: ${allCurrentData.length} rows -> ${filteredCurrentData.length} after filtering for labels.`);
    log.info('SemDiagnosticsDataService', `Comparison period: ${allComparisonData.length} rows -> ${filteredComparisonData.length} after filtering for labels.`);

    const currentDataWithPeriod = filteredCurrentData.map(item => ({ ...item, Period: 'current' }));
    const comparisonDataWithPeriod = filteredComparisonData.map(item => ({ ...item, Period: 'comparison' }));

    const combinedData = [...currentDataWithPeriod, ...comparisonDataWithPeriod];

    return {
      combinedData,
      currentData: currentDataWithPeriod,
      comparisonData: comparisonDataWithPeriod,
    };
  }

  private async fetchGoogleAdsDataWithLabels(filters: any) {
    const adFilters: AdPlatformFilters = {
      clientId: filters.clientId,
      websiteId: filters.websiteId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      comparison: 'year',
      platform: 'google',
      metrics: [],
      adFormats: [],
      labels: [],
      rollingAverage: null
    };

    // Fetch data with labels included
    const data = await this.googleAdsService.fetchGoogleAdsDataWithLabels(adFilters, {
      includeDetail: true,
      aggregateByDate: false
    });

    return data;
  }

  private async fetchMicrosoftAdsDataWithLabels(filters: any) {
    const adFilters: AdPlatformFilters = {
      clientId: filters.clientId,
      websiteId: filters.websiteId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      comparison: 'year',
      platform: 'microsoft',
      metrics: [],
      adFormats: [],
      labels: [],
      rollingAverage: null
    };

    // Fetch data with labels included
    const data = await this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(adFilters, {
      includeDetail: true,
      aggregateByDate: false
    });

    return data;
  }

  /**
   * Filters an array of data, returning only items that have at least one 'reporting_' label.
   */
  private filterForReportingLabels(data: any[]): any[] {
    if (!data || data.length === 0) {
      return [];
    }
    return data.filter(item => {
      return item.labels && Array.isArray(item.labels) && item.labels.some((label: string) => label.startsWith('reporting_'));
    });
  }
}

export const semDiagnosticsDataService = new SemDiagnosticsDataService();