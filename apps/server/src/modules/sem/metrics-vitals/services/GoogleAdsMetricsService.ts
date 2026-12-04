// apps/server/src/modules/sem/metrics-vitals/services/GoogleAdsMetricsService.ts
import { AdPlatformFilters, ChartData, AdMetrics, SiteAccountScope } from '@argos/types';
import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { isSiteLabelledClient, rowsForSite, siteAttributionService } from '../../../shared/siteAttribution';
import { MetricsService } from './MetricsService';
import { MetricsVitalsLagService } from './MetricsVitalsLagService';
import { filterByReportingLabels } from './filterByReportingLabels';
import { log } from '../../../../utils/log';

/**
 * Service for handling Google Ads metrics data
 * 
 */
export class GoogleAdsMetricsService extends MetricsService {
  private readonly sharedService: SharedGoogleAdsService;

  constructor() {
    super();
    this.sharedService = SharedGoogleAdsService.getInstance();
  }



 public async getMetricsData(filters: AdPlatformFilters): Promise<ChartData> {
  log.info('metrics-vitals', 'Google Ads Metrics Service: Getting data with filters:', filters);
  
  const { currentDates, comparisonDates } = this.calculateComparisonDates(
    filters.startDate, 
    filters.endDate, 
    filters.comparison
  );
  
  log.info('metrics-vitals', 'Date ranges calculated:', { currentDates, comparisonDates });
  
  try {
    // Resolved once and used for both periods. Null for every client but a site-labelled
    // one, which leaves the existing fetch in place for everyone else.
    const scope = isSiteLabelledClient(filters.clientId)
      ? await siteAttributionService.loadScope(String(filters.clientId))
      : null;

    // Fetch current period data using shared service with labels
    log.info('metrics-vitals', 'Fetching current period data with labels...');
    const currentPeriodRawData = await this.fetchRows(filters, currentDates, scope);
    
    // Apply filters to the raw data
    const filteredCurrentData = this.applyFilters(currentPeriodRawData, filters);

    // Apply conversion lag adjustment while rows still carry accountId and adType
    const lagAdjustedCurrentData = filters.useLag
      ? await MetricsVitalsLagService.applyLag(filteredCurrentData, 'google')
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
    const comparisonPeriodRawData = await this.fetchRows(filters, comparisonDates, scope);
    
    // Apply filters to the comparison data
    const filteredComparisonData = this.applyFilters(comparisonPeriodRawData, filters);

    // Apply conversion lag adjustment while rows still carry accountId and adType
    const lagAdjustedComparisonData = filters.useLag
      ? await MetricsVitalsLagService.applyLag(filteredComparisonData, 'google')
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
    log.error('metrics-vitals', 'Error in Google Ads Metrics Service:', error);
    throw error;
  }
}


  /**
   * Fetch campaign-and-date rows for one period.
   *
   * Most clients keep the existing single request. A site-labelled client goes through the
   * shared site attribution service instead, because a plain per-site request reaches only the
   * accounts currently mapped to that site and discards unlabelled campaigns:
   *   - All Websites is every reportable row on the client, unlabelled campaigns included;
   *   - a single site is what that site claims — everything in an account serving it alone, plus
   *     anything anywhere carrying its `site_` label, wherever it has since moved.
   */
  private async fetchRows(
    filters: AdPlatformFilters,
    dates: { startDate: string; endDate: string },
    scope: SiteAccountScope | null
  ): Promise<any[]> {
    if (!scope) {
      return this.sharedService.fetchGoogleAdsDataWithLabels(
        { ...filters, startDate: dates.startDate, endDate: dates.endDate },
        { includeDetail: false, aggregateByDate: false }
      );
    }

    const websiteId = String(filters.websiteId);
    const range = {
      clientId: String(filters.clientId),
      startDate: dates.startDate,
      endDate: dates.endDate
    };

    if (websiteId === 'ALL') {
      return siteAttributionService.fetchReportableRows(range, scope);
    }

    const reportable = await siteAttributionService.fetchReportableRows(range, scope, {
      onlySite: websiteId
    });
    const rows = rowsForSite(
      reportable,
      websiteId,
      siteAttributionService.ownedAccountsFor(scope, websiteId)
    );
    log.info('metrics-vitals', `[Metrics & Vitals] Website ${websiteId} claims ${rows.length} of ${reportable.length} reportable rows`);
    return rows;
  }

  /**
   * Apply label and ad format filters to the raw data
   */
  private applyFilters(data: any[], filters: AdPlatformFilters): any[] {
    // Matches each row against its own label rather than its campaign's whole label array,
    // so a campaign carrying several reporting_ labels is not counted once per label that
    // happened to sit alongside a selected one.
    let filteredData = filterByReportingLabels(data, filters.labels);

    // Apply ad format filter
    if (filters.adFormats && filters.adFormats.length > 0) {
      filteredData = filteredData.filter(item => {
        // Map the adType to the filter format
        const adType = item.adType;
        if (adType === 'SHOPPING') {
          return filters.adFormats!.includes('SHOPPING');
        } else if (adType === 'PMAX_NoPLA') {
          return filters.adFormats!.includes('PERFORMANCE_MAX');
        } else if (adType === 'TEXT/OTHER') {
          return filters.adFormats!.includes('SEARCH') || 
                 filters.adFormats!.includes('DISPLAY') || 
                 filters.adFormats!.includes('VIDEO');
        }
        return true;
      });
    }

    log.info('metrics-vitals', `Filtered data from ${data.length} to ${filteredData.length} records`);
    return filteredData;
  }

  /**
   * Aggregate campaign-level data by date
   *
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
      existing.conversionValue += item.conversionValue || 0;
    });

    // Calculate derived metrics for each date
    const results = Array.from(dateMap.values());
    results.forEach(metric => {
      this.calculateDerivedMetrics(metric);
    });

    return results.sort((a, b) => a.date.localeCompare(b.date));
  }
}