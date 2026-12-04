// apps/server/src/modules/dev-tools/email-sender/services/SemDiagnosticsDataService.ts
import { semDiagnosticsDataService } from '../../../sem/sem-diagnostics/SemDiagnosticsDataService';
import { SemDiagnosticsService } from '../../../sem/sem-diagnostics/SemDiagnosticsService';
import { argosPool } from '../../../../config/database';
import { log } from '../../../../utils/log';

interface WaterfallFilters {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparison: string;
}

export class SemDiagnosticsEmailService {
  private semDiagnosticsService: SemDiagnosticsService;

  constructor() {
    this.semDiagnosticsService = new SemDiagnosticsService(argosPool);
  }

  /**
   * Process campaign data for waterfall chart (extracted from client aggregation.ts)
   */
  private processCampaignData(apiData: any[] = []) {
    if (!apiData || !Array.isArray(apiData) || apiData.length === 0) {
      return [{ lastYearRevenue: 0, wf1: 0, wf2: 0, wf3: 0, wf4: 0, thisYearRevenue: 0 }];
    }

    const groups = apiData.reduce((acc: any, row: any) => {
      const period = row?.Period || "Unknown";
      if (!acc[period]) {
        acc[period] = [];
      }
      acc[period].push(row);
      return acc;
    }, {});

    const wdat: any = {};
    for (const period in groups) {
      const group = groups[period] || [];

      const sum = (field: string) =>
        group.reduce(
          (total: number, row: any) =>
            total + (typeof row[field] === "number" && !isNaN(row[field]) ? row[field] : 0),
          0
        );

      const totalCost = sum("cost");
      const totalImpressions = sum("impressions");
      const totalClicks = sum("clicks");
      const totalConversions = sum("conversions");
      const totalRevenue = sum("conversionValue");

      const COS = totalRevenue > 0 ? totalCost / totalRevenue : 0;
      const CTR = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
      const CPM = totalImpressions > 0 ? totalCost / totalImpressions : 0;
      const ConversionRate = totalClicks > 0 ? totalConversions / totalClicks : 0;
      const AOV = totalConversions > 0 ? totalRevenue / totalConversions : 0;

      wdat[period] = {
        Cost: totalCost,
        Impressions: totalImpressions,
        Clicks: totalClicks,
        Conversions: totalConversions,
        Revenue: totalRevenue,
        COS,
        CTR,
        CPM,
        ConversionRate,
        AOV,
      };
    }

    if (!wdat["current"] || !wdat["comparison"]) {
      return [{ lastYearRevenue: 0, wf1: 0, wf2: 0, wf3: 0, wf4: 0, thisYearRevenue: 0 }];
    }

    const thisYear = wdat["current"];
    const lastYear = wdat["comparison"];

    const revCoef = lastYear.Revenue > 0 ? thisYear.Revenue / lastYear.Revenue : 0;
    const cosCoef = lastYear.COS > 0 ? thisYear.COS / lastYear.COS : 0;
    const cvrCoef = lastYear.ConversionRate > 0 ? thisYear.ConversionRate / lastYear.ConversionRate : 0;
    const aovCoef = lastYear.AOV > 0 ? thisYear.AOV / lastYear.AOV : 0;

    const bidCoef = cosCoef * cvrCoef * aovCoef;
    const expClicks = bidCoef * lastYear.Clicks;
    const clickCoef = expClicks > 0 ? thisYear.Clicks / expClicks : 0;

    const wfc1 = clickCoef;
    const wfc2 = wfc1 * cosCoef;
    const wfc3 = wfc2 * Math.pow(cvrCoef, 2);
    const wfc4 = wfc3 * Math.pow(aovCoef, 2);

    const wf1 = wfc1 - 1;
    const wf2 = wfc2 - wfc1;
    const wf3 = wfc3 - wfc2;
    const wf4 = wfc4 - wfc3;

    return [
      {
        lastYearRevenue: lastYear.Revenue || 0,
        wf1,
        wf2,
        wf3,
        wf4,
        thisYearRevenue: thisYear.Revenue || 0,
      },
    ];
  }

  async getSemWaterfallData(filters: WaterfallFilters): Promise<any> {
    try {
      log.info('SemDiagnosticsEmailService', 'Fetching SEM waterfall data for email with filters:', filters);

      const startDate = new Date(filters.startDate);
      const endDate = new Date(filters.endDate);
      
      const dimensions = ["client", "channel", "labels", "adType", "website", "campaign"];
      const metrics = ["cost", "clicks", "conversionValue", "conversions", "cos", "convRate", "cpa", "cpc", "aov"];

      // Use the existing SEM diagnostics data service
      const waterfallData = await semDiagnosticsDataService.getFilteredWaterfallData(
        filters.websiteId,
        { from: startDate, to: endDate },
        filters.comparison,
        { dimensions, metrics, clientId: filters.clientId }
      );

      log.info('SemDiagnosticsEmailService', 'Raw waterfall data received:', waterfallData.combinedData?.length || 0, 'records');

      if (!waterfallData.combinedData || waterfallData.combinedData.length === 0) {
        log.warn('SemDiagnosticsEmailService', 'No waterfall data available');
        return null;
      }

      // Filter data to only include campaigns with reporting labels (same logic as frontend)
      const filteredData = waterfallData.combinedData.filter((row: any) => {
        // Only include rows with reporting labels
        if (!row.labels || !Array.isArray(row.labels)) {
          return false;
        }

        const campaignReportingLabels = row.labels
          .filter((label: string) => label.startsWith('reporting_'))
          .map((label: string) => label.replace('reporting_', ''));

        return campaignReportingLabels.length > 0;
      });

      log.info('SemDiagnosticsEmailService', 'Filtered data for reporting labels:', filteredData.length, 'records');

      if (filteredData.length === 0) {
        log.warn('SemDiagnosticsEmailService', 'No data with reporting labels found');
        return null;
      }

      // Process the data using the same logic as the frontend waterfall chart
      const processedCampaignData = this.processCampaignData(filteredData);
      
      if (!processedCampaignData || processedCampaignData.length === 0) {
        log.warn('SemDiagnosticsEmailService', 'No processed campaign data available');
        return null;
      }

      const processed = processedCampaignData[0];
      const base = processed?.lastYearRevenue;
      
      if (!base) {
        log.warn('SemDiagnosticsEmailService', 'No base revenue found in processed data');
        return null;
      }

      // Calculate waterfall components (same logic as frontend)
      const delta1 = base * processed.wf1;
      const delta2 = base * processed.wf2;
      const delta3 = base * processed.wf3;
      const delta4 = base * processed.wf4;
      const cum1 = base + delta1;
      const cum2 = cum1 + delta2;
      const cum3 = cum2 + delta3;
      const totalChangePercent = (
        ((processed.thisYearRevenue - base) / base) *
        100
      ).toFixed(1);

      const waterfallChartData = [
        { name: "Prev Revenue", uv: Math.round(base * 100) / 100, pv: 0, label: `$${Math.round(base * 100) / 100}` },
        { name: "Impression Pool", uv: Math.round(delta1 * 100) / 100, pv: Math.round(base * 100) / 100, label: `${(processed.wf1 * 100).toFixed(1)}%` },
        { name: "COS", uv: Math.round(delta2 * 100) / 100, pv: Math.round(cum1 * 100) / 100, label: `${(processed.wf2 * 100).toFixed(1)}%` },
        { name: "Conv. Rate", uv: Math.round(delta3 * 100) / 100, pv: Math.round(cum2 * 100) / 100, label: `${(processed.wf3 * 100).toFixed(1)}%` },
        { name: "AOV", uv: Math.round(delta4 * 100) / 100, pv: Math.round(cum3 * 100) / 100, label: `${(processed.wf4 * 100).toFixed(1)}%` },
        { name: "Total", uv: Math.round(processed.thisYearRevenue * 100) / 100, pv: 0, label: `${(Math.round(processed.thisYearRevenue * 100) / 100).toLocaleString()} (${totalChangePercent}%)` },
      ];

      log.info('SemDiagnosticsEmailService', 'Waterfall chart data generated:', waterfallChartData.length, 'points');
      
      return {
        chartData: waterfallChartData,
        processedData: processed,
        totalRecords: filteredData.length
      };

    } catch (error) {
      log.error('SemDiagnosticsEmailService', 'Error fetching SEM waterfall data:', error);
      throw error;
    }
  }
}

export const semDiagnosticsEmailService = new SemDiagnosticsEmailService();