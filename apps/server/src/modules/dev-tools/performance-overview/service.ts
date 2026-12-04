// apps/server/src/modules/dev-tools/performance-overview/service.ts
import { PerformanceOverviewData, PerformanceOverviewFilters } from '@argos/types';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { ga4ApiService } from '../test-api-calls/ga4-api/service';
import { gscApiService } from '../test-api-calls/gsc-api/service';
import { log } from '../../../utils/log';

export class PerformanceOverviewService {
  private googleAdsService: SharedGoogleAdsService;
  private microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

  async getPerformanceOverviewData(filters: PerformanceOverviewFilters): Promise<PerformanceOverviewData> {
    try {
      log.info('PerformanceOverview', 'Fetching data for filters:', filters);

      // Calculate comparison dates
      const comparisonDates = this.calculateComparisonDates(
        filters.startDate,
        filters.endDate,
        filters.comparison
      );

      // Fetch all data in parallel
      const [
        currentSemData,
        previousSemData,
        currentGa4Data,
        previousGa4Data,
        currentGscData,
        previousGscData
      ] = await Promise.all([
        this.fetchSemData(filters),
        this.fetchSemData({ ...filters, ...comparisonDates }),
        this.fetchGa4Data(filters),
        this.fetchGa4Data({ ...filters, ...comparisonDates }),
        this.fetchGscData(filters),
        this.fetchGscData({ ...filters, ...comparisonDates })
      ]);

      // Calculate metrics
      const result: PerformanceOverviewData = {
        siteRevenue: this.calculateMetric(
          currentGa4Data.totalRevenue > 0 ? currentGa4Data.totalRevenue : currentSemData.revenue,
          previousGa4Data.totalRevenue > 0 ? previousGa4Data.totalRevenue : previousSemData.revenue,
          'absolute'
        ),
        semRevenue: this.calculateMetric(
          currentSemData.revenue,
          previousSemData.revenue,
          'absolute'
        ),
        seoRevenue: this.calculateMetric(
          currentGa4Data.organicRevenue,
          previousGa4Data.organicRevenue,
          'absolute'
        ),
        clicks: this.calculateMetric(
          currentSemData.clicks,
          previousSemData.clicks,
          'absolute'
        ),
        organicSessions: this.calculateMetric(
          currentGa4Data.organicSessions,
          previousGa4Data.organicSessions,
          'absolute'
        ),
        impressions: this.calculateMetric(
          currentGscData.impressions,
          previousGscData.impressions,
          'absolute'
        ),
        averageCos: this.calculateMetric(
          currentSemData.revenue > 0 ? currentSemData.cost / currentSemData.revenue : 0,
          previousSemData.revenue > 0 ? previousSemData.cost / previousSemData.revenue : 0,
          'percentage'
        ),
        roas: this.calculateMetric(
          currentSemData.cost > 0 ? currentSemData.revenue / currentSemData.cost : 0,
          previousSemData.cost > 0 ? previousSemData.revenue / previousSemData.cost : 0,
          'absolute'
        ),
        conversionRate: this.calculateMetric(
          currentGa4Data.organicSessions > 0 ? currentGa4Data.organicConversions / currentGa4Data.organicSessions : 0,
          previousGa4Data.organicSessions > 0 ? previousGa4Data.organicConversions / previousGa4Data.organicSessions : 0,
          'percentage'
        )
      };

      log.info('PerformanceOverview', 'Calculated result:', result);
      return result;

    } catch (error) {
      log.error('PerformanceOverview', 'Error fetching data:', error);
      throw error;
    }
  }



  private async fetchSemData(filters: PerformanceOverviewFilters) {
    const [googleData, microsoftData] = await Promise.all([
      this.googleAdsService.fetchGoogleAdsDataWithLabels({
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
      }, {
        includeDetail: true,
        aggregateByDate: false
      }),
      this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels({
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
      }, {
        includeDetail: true,
        aggregateByDate: false
      })
    ]);

    // Filter for reporting labels only
    const filteredGoogleData = this.filterForReportingLabels(googleData);
    const filteredMicrosoftData = this.filterForReportingLabels(microsoftData);

    const totalRevenue = [...filteredGoogleData, ...filteredMicrosoftData].reduce((sum, item) => sum + (item.conversionValue || 0), 0);
    const totalCost = [...filteredGoogleData, ...filteredMicrosoftData].reduce((sum, item) => sum + (item.cost || 0), 0);
    const totalClicks = [...filteredGoogleData, ...filteredMicrosoftData].reduce((sum, item) => sum + (item.clicks || 0), 0);

    return {
      revenue: totalRevenue,
      cost: totalCost,
      clicks: totalClicks
    };
  }

  private filterForReportingLabels(data: any[]): any[] {
    if (!data || data.length === 0) {
      return [];
    }
    return data.filter(item => {
      return item.labels && Array.isArray(item.labels) && item.labels.some((label: string) => label.startsWith('reporting_'));
    });
  }



  private async fetchGa4Data(filters: PerformanceOverviewFilters) {
    try {
      log.info('PerformanceOverview', `Starting GA4 data fetch for websiteId: ${filters.websiteId}`);
      
      // Get total revenue
      const totalRevenueResult = await ga4ApiService.runReport({
        clientId: filters.clientId,
        websiteId: filters.websiteId,
        dateRanges: [{
          startDate: filters.startDate,
          endDate: filters.endDate
        }],
        metrics: [
          { name: "purchaseRevenue" }
        ]
      });
      log.info('PerformanceOverview', 'Total revenue result:', {
        success: totalRevenueResult.success,
        error: totalRevenueResult.error,
        dataExists: !!totalRevenueResult.data,
        rowCount: totalRevenueResult.data?.rows?.length || 0
      });


      // Get organic data
      const organicResult = await ga4ApiService.runReport({
        clientId: filters.clientId,
        websiteId: filters.websiteId,
        dateRanges: [{
          startDate: filters.startDate,
          endDate: filters.endDate
        }],
        dimensions: [
          { name: "sessionSourceMedium" }
        ],
        metrics: [
          { name: "purchaseRevenue" },
          { name: "sessions" },
          { name: "ecommercePurchases" }
        ],
        dimensionFilter: {
          filter: {
            fieldName: "sessionSourceMedium",
            stringFilter: {
              matchType: "CONTAINS",
              value: "organic"
            }
          }
        }
      });



      log.info('PerformanceOverview', 'Organic result:', {
        success: organicResult.success,
        error: organicResult.error,
        dataExists: !!organicResult.data,
        rowCount: organicResult.data?.rows?.length || 0
      });

      const totalRevenue = totalRevenueResult.success && totalRevenueResult.data?.rows?.[0]?.metricValues?.[0]?.value 
        ? parseFloat(totalRevenueResult.data.rows[0].metricValues[0].value) 
        : 0;

      let organicRevenue = 0;
      let organicSessions = 0;
      let organicConversions = 0;

      if (organicResult.success && organicResult.data?.rows) {
        organicResult.data.rows.forEach((row: any) => {
          organicRevenue += parseFloat(row.metricValues?.[0]?.value || '0');
          organicSessions += parseInt(row.metricValues?.[1]?.value || '0');
          organicConversions += parseInt(row.metricValues?.[2]?.value || '0');
        });
      }

      log.info('PerformanceOverview', 'Final GA4 values:', {
        totalRevenue,
        organicRevenue,
        organicSessions,
        organicConversions
      });

      return {
        totalRevenue,
        organicRevenue,
        organicSessions,
        organicConversions
      };
    } catch (error) {
      log.error('PerformanceOverview', 'Error fetching GA4 data:', error);
      log.error('PerformanceOverview', 'GA4 Error details:', {
        message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
        websiteId: filters.websiteId,
        clientId: filters.clientId
      });
      return {
        totalRevenue: 0,
        organicRevenue: 0,
        organicSessions: 0,
        organicConversions: 0
      };
    }
  }

  private async fetchGscData(filters: PerformanceOverviewFilters) {
    try {
      const result = await gscApiService.getSearchAnalytics({
        clientId: filters.clientId,
        websiteId: filters.websiteId,
        startDate: filters.startDate,
        endDate: filters.endDate,
        dimensions: ['query']
      });

      let totalImpressions = 0;

      if (result.success && result.data?.rows) {
        result.data.rows.forEach((row: any) => {
          totalImpressions += parseInt(row.impressions || '0');
        });
      }

      return {
        impressions: totalImpressions
      };
    } catch (error) {
      log.error('PerformanceOverview', 'Error fetching GSC data:', error);
      return {
        impressions: 0
      };
    }
  }

  private calculateMetric(currentValue: number, previousValue: number, type: 'percentage' | 'absolute') {
    const change = previousValue > 0 ? ((currentValue - previousValue) / previousValue) * 100 : 0;
    
    return {
      value: currentValue,
      change,
      changeType: type
    };
  }

  private calculateComparisonDates(startDate: string, endDate: string, comparison: string): { startDate: string; endDate: string } {
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    let comparisonStartDate: Date;
    let comparisonEndDate: Date;
    
    switch (comparison) {
      case 'month':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setMonth(start.getMonth() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setMonth(end.getMonth() - 1);
        break;
        
      case 'week':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setDate(start.getDate() - 7);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setDate(end.getDate() - 7);
        break;
        
      case 'two_years':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 2);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 2);
        break;
        
      case 'prev_period':
        const duration = end.getTime() - start.getTime();
        comparisonEndDate = new Date(start.getTime() - 24 * 60 * 60 * 1000);
        comparisonStartDate = new Date(comparisonEndDate.getTime() - duration);
        break;
        
      default: // year
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 1);
    }

    return {
      startDate: comparisonStartDate.toISOString().split('T')[0]!,
      endDate: comparisonEndDate.toISOString().split('T')[0]!
    };
  }
}

export const performanceOverviewService = new PerformanceOverviewService();