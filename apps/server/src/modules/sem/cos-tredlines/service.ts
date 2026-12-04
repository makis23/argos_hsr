// apps/server/src/modules/sem/cos-trendlines/service.ts
import { AdPlatformFilters, ChartData, LabelDataMap } from '@argos/types';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../shared/data/MicrosoftAdsService';
import { SharedLagService } from '../../shared/data/LagService';
import { TargetService } from './services/TargetService';
import { log } from '../../../utils/log';

class CosTrendlinesService {
  private googleService: SharedGoogleAdsService;
  private microsoftService: SharedMicrosoftAdsService;
  private lagService: SharedLagService;
  private targetService: TargetService;

  constructor() {
    this.googleService = SharedGoogleAdsService.getInstance();
    this.microsoftService = SharedMicrosoftAdsService.getInstance();
    this.lagService = SharedLagService.getInstance();
    this.targetService = TargetService.getInstance();
  }
  async getCosTrendlineDataByLabels(filters: AdPlatformFilters): Promise<LabelDataMap> {
    try {
      log.info('COS Trendlines', 'Getting data by labels with filters:', filters);
  
      // Handle 'both' platform
      if (filters.platform === 'both') {
        return await this.getCombinedCosTrendlineData(filters);
      }
  
      // Single platform
      let allCurrentData: any[] = [];
  
      if (filters.platform === 'google') {
        allCurrentData = await this.googleService.fetchGoogleAdsDataWithLabels(filters);
      } else if (filters.platform === 'microsoft') {
        allCurrentData = await this.microsoftService.fetchMicrosoftAdsDataWithLabels(filters);
      }
  
      const reportingLabels = this.extractReportingLabels(allCurrentData, []);
      log.info('COS Trendlines', 'Found reporting labels:', reportingLabels);
  
      const labelDataMap: LabelDataMap = {};
  
      for (const rawLabel of reportingLabels) {
        const processedLabel = rawLabel.replace('reporting_', '');
        log.info('COS Trendlines', `Processing label: ${rawLabel} -> ${processedLabel}`);
  
        const currentLabelData = this.filterDataForLabel(allCurrentData, rawLabel);
        const { adjustedData, unadjustedData } = await this.applyLagAdjustments(currentLabelData, filters.platform);
        const chartData = this.processDataForChart(unadjustedData, adjustedData, filters);
  
        if (filters.websiteId && filters.websiteId !== 'ALL') {
          const targets = await this.targetService.getTargetValuesForLabel(
            filters.websiteId,
            processedLabel,
            filters.startDate,
            filters.endDate
          );
          chartData.targets = targets;
        }
  
        labelDataMap[processedLabel] = chartData;
      }
  
      return labelDataMap;
    } catch (error) {
      log.error('cos-tredlines', 'Error getting COS trendline data by labels:', error);
      return {};
    }
  }



  
private async getCombinedCosTrendlineData(filters: AdPlatformFilters): Promise<LabelDataMap> {
  log.info('COS Trendlines', 'Fetching combined data from both platforms');
  
  try {
    const adFormats = filters.adFormats || [];
    
    // Fetch data from both platforms
    const googleFilters = {
      ...filters,
      platform: 'google' as const,
      adFormats: adFormats.filter(format => 
        ['SHOPPING', 'SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'].includes(format)
      )
    };
    
    const microsoftFilters = {
      ...filters,
      platform: 'microsoft' as const,
      adFormats: adFormats.filter(format => 
        ['SHOPPING', 'TEXT/OTHER'].includes(format)
      )
    };

    const [googleData, microsoftData] = await Promise.all([
      googleFilters.adFormats.length > 0 
        ? this.googleService.fetchGoogleAdsDataWithLabels(googleFilters)
        : Promise.resolve([]),
      microsoftFilters.adFormats.length > 0
        ? this.microsoftService.fetchMicrosoftAdsDataWithLabels(microsoftFilters)
        : Promise.resolve([])
    ]);

    // Combine all data
    const allData = [...googleData, ...microsoftData];
    
    const reportingLabels = this.extractReportingLabels(allData, []);
    log.info('COS Trendlines Combined', `Found ${reportingLabels.length} reporting labels`);

    const labelDataMap: LabelDataMap = {};

    for (const rawLabel of reportingLabels) {
      const processedLabel = rawLabel.replace('reporting_', '');
      log.info('COS Trendlines Combined', `Processing label: ${rawLabel} -> ${processedLabel}`);

      const currentLabelData = this.filterDataForLabel(allData, rawLabel);
      
      // Separate data by platform for lag adjustments
      const googleLabelData = currentLabelData.filter((item: any) => 
        item.accountId && item.accountId.toString().length <= 10
      );
      const microsoftLabelData = currentLabelData.filter((item: any) => 
        item.accountId && item.accountId.toString().length > 10
      );

      // Apply lag adjustments separately for each platform
      const [googleResult, microsoftResult] = await Promise.all([
        googleLabelData.length > 0 
          ? this.applyLagAdjustments(googleLabelData, 'google')
          : Promise.resolve({ adjustedData: [], unadjustedData: [] }),
        microsoftLabelData.length > 0
          ? this.applyLagAdjustments(microsoftLabelData, 'microsoft')
          : Promise.resolve({ adjustedData: [], unadjustedData: [] })
      ]);

      // Combine adjusted and unadjusted data
      const combinedAdjustedData = [...googleResult.adjustedData, ...microsoftResult.adjustedData];
      const combinedUnadjustedData = [...googleResult.unadjustedData, ...microsoftResult.unadjustedData];

      const chartData = this.processDataForChart(combinedUnadjustedData, combinedAdjustedData, filters);

      if (filters.websiteId && filters.websiteId !== 'ALL') {
        const targets = await this.targetService.getTargetValuesForLabel(
          filters.websiteId,
          processedLabel,
          filters.startDate,
          filters.endDate
        );
        chartData.targets = targets;
      }

      labelDataMap[processedLabel] = chartData;
    }

    return labelDataMap;
  } catch (error) {
    log.error('cos-tredlines', 'Error getting combined COS trendline data:', error);
    return {};
  }
}



  private async applyLagAdjustments(data: any[], platform: 'google' | 'microsoft'): Promise<{ adjustedData: any[], unadjustedData: any[] }> {
    try {
      // Get unique account IDs from the data
      const accountIds = [...new Set(data.map(item => item.accountId).filter(id => id))];
      
      if (accountIds.length === 0) {
        return { adjustedData: [], unadjustedData: data };
      }

      let lagMap;
      if (platform === 'google') {
        lagMap = await this.lagService.getGoogleLagAdjustments(accountIds);
      } else {
        lagMap = await this.lagService.getMicrosoftLagAdjustments(accountIds);
      }

      // Apply lag adjustments
      const adjustedData = this.lagService.applyLagAdjustments(
        data,
        lagMap,
        'accountId',
        'adType',
        'date'
      );

      return { 
        adjustedData, 
        unadjustedData: data 
      };
    } catch (error) {
      log.error('cos-tredlines', 'Error applying lag adjustments:', error);
      return { adjustedData: [], unadjustedData: data };
    }
  }

  private extractReportingLabels(currentData: any[], comparisonData: any[]): string[] {
    const allLabels = new Set<string>();

    // Extract labels from current data
    currentData.forEach(item => {
      const campaignLabels = item.labels || [];
      campaignLabels.forEach((label: string) => {
        if (label.startsWith('reporting_')) {
          allLabels.add(label);
        }
      });
    });

    return Array.from(allLabels).sort();
  }

  private filterDataForLabel(data: any[], targetLabel: string): any[] {
    return data.filter(item => {
      const campaignLabels = item.labels || [];
      return campaignLabels.includes(targetLabel);
    });
  }





  private processDataForChart(unadjustedData: any[], adjustedData: any[], filters: AdPlatformFilters): ChartData {
    // Group data by date for both periods
    const unadjustedGrouped = this.groupDataByDate(unadjustedData);
    const adjustedGrouped = this.groupDataByDate(adjustedData);

    // Convert to chart format - unadjusted as current period, adjusted as comparison period
    const currentPeriod = Object.keys(unadjustedGrouped).map(date => {
      const dayData = unadjustedGrouped[date]!;
      const totalCost = dayData.reduce((sum: number, item: any) => sum + (item.cost || 0), 0);
      const totalRevenue = dayData.reduce((sum: number, item: any) => sum + (item.conversionValue || item.conversion_value || 0), 0);
      
      return {
        date,
        cost: totalCost,
        conversionValue: totalRevenue,
        cos: totalRevenue > 0 ? totalCost / totalRevenue : 0,
        clicks: dayData.reduce((sum: number, item: any) => sum + (item.clicks || 0), 0),
        conversions: dayData.reduce((sum: number, item: any) => sum + (item.conversions || 0), 0),
        impressions: dayData.reduce((sum: number, item: any) => sum + (item.impressions || 0), 0),
        accountId: undefined
      };
    }).sort((a, b) => a.date.localeCompare(b.date));

    const comparisonPeriod = Object.keys(adjustedGrouped).map(date => {
      const dayData = adjustedGrouped[date]!;
      const totalCost = dayData.reduce((sum: number, item: any) => sum + (item.cost || 0), 0);
      const totalRevenue = dayData.reduce((sum: number, item: any) => sum + (item.conversionValue || item.conversion_value || 0), 0);
      
      return {
        date,
        cost: totalCost,
        conversionValue: totalRevenue,
        cos: totalRevenue > 0 ? totalCost / totalRevenue : 0,
        clicks: dayData.reduce((sum: number, item: any) => sum + (item.clicks || 0), 0),
        conversions: dayData.reduce((sum: number, item: any) => sum + (item.conversions || 0), 0),
        impressions: dayData.reduce((sum: number, item: any) => sum + (item.impressions || 0), 0),
        accountId: undefined
      };
    }).sort((a, b) => a.date.localeCompare(b.date));

    return {
      currentPeriod,
      comparisonPeriod,
      dateMapping: {}
    };
  }




















  private groupDataByDate(data: any[]): { [date: string]: any[] } {
    return data.reduce((grouped, item) => {
      const date = item.date;
      if (!grouped[date]) {
        grouped[date] = [];
      }
      grouped[date].push(item);
      return grouped;
    }, {});
  }
}

export const cosTrendlinesService = new CosTrendlinesService();