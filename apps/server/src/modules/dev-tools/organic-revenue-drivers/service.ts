// apps/server/src/modules/dev-tools/organic-revenue-drivers/service.ts
import { RowDataPacket } from 'mysql2/promise';
import { ga4ApiService } from '../test-api-calls/ga4-api/service';
import { gscApiService } from '../test-api-calls/gsc-api/service';
import type { DateRange } from '@argos/types';
import { log } from '../../../utils/log';

export class OrganicRevenueDriversService {
  
  async getOrganicRevenueData(
    clientId: string,
    websiteId: string, 
    dateRange: DateRange,
    comparison: string
  ): Promise<any> {
    log.info('OrganicRevenueDrivers', `Fetching data for website ${websiteId}`);
    
    const comparisonRange = this.getComparisonDateRange(dateRange.from, dateRange.to, comparison);
    
    // Get GSC data for both periods
    const currentGscData = await this.fetchGscData(clientId, websiteId, dateRange);
    const comparisonGscData = await this.fetchGscData(clientId, websiteId, comparisonRange);
    
    // Get GA4 data for both periods  
    const currentGa4Data = await this.fetchGa4Data(websiteId, dateRange);
    const comparisonGa4Data = await this.fetchGa4Data(websiteId, comparisonRange);
    
    // Merge GSC and GA4 data by date
    const currentPeriodData = this.mergeGscGa4Data(currentGscData, currentGa4Data, 'current');
    const comparisonPeriodData = this.mergeGscGa4Data(comparisonGscData, comparisonGa4Data, 'comparison');
    
    // Calculate waterfall components
    const waterfallComponents = this.calculateWaterfallComponents(currentPeriodData, comparisonPeriodData);
    
    return {
      currentPeriod: currentPeriodData,
      comparisonPeriod: comparisonPeriodData,
      waterfallComponents,
      combinedData: [...currentPeriodData, ...comparisonPeriodData]
    };
  }

  private async fetchGscData(clientId: string, websiteId: string, dateRange: DateRange): Promise<any[]> {
    try {
      const startDate = dateRange.from.toISOString().split('T')[0]!;
      const endDate = dateRange.to.toISOString().split('T')[0]!;
      
      const gscResponse = await gscApiService.getSearchAnalytics({
        clientId,
        websiteId,
        startDate,
        endDate,
        dimensions: ['date'],
        searchType: 'web',
        rowLimit: 25000
      });
      
      if (gscResponse.success && gscResponse.data && gscResponse.data.rows) {
        return gscResponse.data.rows.map((row: any) => ({
          date: row.keys && row.keys[0] ? row.keys[0] : '',
          impressions: Number(row.impressions || 0),
          clicks: Number(row.clicks || 0),
          ctr: Number(row.ctr || 0),
          position: Number(row.position || 0)
        }));
      }
      
      return [];
    } catch (error) {
      log.error('OrganicRevenueDrivers', 'Error fetching GSC data:', error);
      return [];
    }
  }

  private async fetchGa4Data(websiteId: string, dateRange: DateRange): Promise<any[]> {
    try {
      const startDate = dateRange.from.toISOString().split('T')[0]!;
      const endDate = dateRange.to.toISOString().split('T')[0]!;
      
      const organicData = await ga4ApiService.getOrganicRevenueData(websiteId, startDate, endDate);
      
      return organicData.map((item: any) => ({
        date: item.date,
        sessions: item.ecommercePurchases || 0, // Using purchases as proxy for sessions for now
        transactions: item.ecommercePurchases || 0,
        revenue: item.purchaseRevenue || 0
      }));
    } catch (error) {
      log.error('OrganicRevenueDrivers', 'Error fetching GA4 data:', error);
      return [];
    }
  }

  private mergeGscGa4Data(gscData: any[], ga4Data: any[], period: 'current' | 'comparison'): any[] {
    const mergedData = new Map();
    
    // Add GSC data
    gscData.forEach(item => {
      if (item.date) {
        mergedData.set(item.date, {
          date: item.date,
          period,
          impressions: item.impressions,
          clicks: item.clicks,
          position: item.position,
          sessions: 0,
          transactions: 0,
          revenue: 0,
          conversionRate: 0,
          averageOrderValue: 0
        });
      }
    });
    
    // Merge GA4 data
    ga4Data.forEach(item => {
      if (item.date) {
        if (mergedData.has(item.date)) {
          const existing = mergedData.get(item.date);
          existing.sessions = item.sessions;
          existing.transactions = item.transactions;
          existing.revenue = item.revenue;
          existing.conversionRate = existing.sessions > 0 ? existing.transactions / existing.sessions : 0;
          existing.averageOrderValue = existing.transactions > 0 ? existing.revenue / existing.transactions : 0;
        } else {
          mergedData.set(item.date, {
            date: item.date,
            period,
            impressions: 0,
            clicks: 0,
            position: 0,
            sessions: item.sessions,
            transactions: item.transactions,
            revenue: item.revenue,
            conversionRate: item.sessions > 0 ? item.transactions / item.sessions : 0,
            averageOrderValue: item.transactions > 0 ? item.revenue / item.transactions : 0
          });
        }
      }
    });
    
    return Array.from(mergedData.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  private calculateWaterfallComponents(currentData: any[], comparisonData: any[]): any {
    const currentTotals = this.aggregateData(currentData);
    const comparisonTotals = this.aggregateData(comparisonData);
    
    if (comparisonTotals.revenue === 0) {
      return {
        previousRevenue: 0,
        searchVisibilityChange: 0,
        sessionChange: 0,
        conversionRateChange: 0,
        aovChange: 0,
        totalRevenue: currentTotals.revenue,
        totalChangePercent: 0
      };
    }
    
    // Calculate coefficients similar to SEM waterfall logic
    const revenueCoef = currentTotals.revenue / comparisonTotals.revenue;
    const clickCoef = comparisonTotals.clicks > 0 ? currentTotals.clicks / comparisonTotals.clicks : 1;
    const sessionCoef = comparisonTotals.sessions > 0 ? currentTotals.sessions / comparisonTotals.sessions : 1;
    const conversionRateCoef = comparisonTotals.conversionRate > 0 ? currentTotals.conversionRate / comparisonTotals.conversionRate : 1;
    const aovCoef = comparisonTotals.averageOrderValue > 0 ? currentTotals.averageOrderValue / comparisonTotals.averageOrderValue : 1;
    
    // Calculate waterfall components
    const wfc1 = clickCoef; // Search Visibility effect
    const wfc2 = wfc1 * sessionCoef; // Session effect
    const wfc3 = wfc2 * conversionRateCoef; // Conversion Rate effect
    const wfc4 = wfc3 * aovCoef; // AOV effect
    
    const wf1 = wfc1 - 1; // Search Visibility change
    const wf2 = wfc2 - wfc1; // Session change
    const wf3 = wfc3 - wfc2; // Conversion Rate change
    const wf4 = wfc4 - wfc3; // AOV change
    
    const totalChangePercent = ((currentTotals.revenue - comparisonTotals.revenue) / comparisonTotals.revenue) * 100;
    
    return {
      previousRevenue: comparisonTotals.revenue,
      searchVisibilityChange: comparisonTotals.revenue * wf1,
      sessionChange: comparisonTotals.revenue * wf2,
      conversionRateChange: comparisonTotals.revenue * wf3,
      aovChange: comparisonTotals.revenue * wf4,
      totalRevenue: currentTotals.revenue,
      totalChangePercent
    };
  }

  private aggregateData(data: any[]): any {
    return data.reduce((totals, item) => ({
      revenue: totals.revenue + item.revenue,
      sessions: totals.sessions + item.sessions,
      clicks: totals.clicks + item.clicks,
      transactions: totals.transactions + item.transactions,
      impressions: totals.impressions + item.impressions,
      conversionRate: data.length > 0 ? (totals.transactions + item.transactions) / (totals.sessions + item.sessions || 1) : 0,
      averageOrderValue: data.length > 0 ? (totals.revenue + item.revenue) / (totals.transactions + item.transactions || 1) : 0
    }), {
      revenue: 0,
      sessions: 0, 
      clicks: 0,
      transactions: 0,
      impressions: 0,
      conversionRate: 0,
      averageOrderValue: 0
    });
  }

  private getComparisonDateRange(startDate: Date, endDate: Date, comparison: string): DateRange {
    const daysDifference = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
    
    switch (comparison.toLowerCase()) {
      case 'month':
        return {
          from: new Date(startDate.getTime() - (30 * 24 * 60 * 60 * 1000)),
          to: new Date(endDate.getTime() - (30 * 24 * 60 * 60 * 1000))
        };
      case 'week':
        return {
          from: new Date(startDate.getTime() - (7 * 24 * 60 * 60 * 1000)),
          to: new Date(endDate.getTime() - (7 * 24 * 60 * 60 * 1000))
        };
      case 'prev_period':
        return {
          from: new Date(startDate.getTime() - (daysDifference * 24 * 60 * 60 * 1000)),
          to: new Date(startDate.getTime() - (24 * 60 * 60 * 1000))
        };
      default: // year
        return {
          from: new Date(startDate.getFullYear() - 1, startDate.getMonth(), startDate.getDate()),
          to: new Date(endDate.getFullYear() - 1, endDate.getMonth(), endDate.getDate())
        };
    }
  }
}

export const organicRevenueDriversService = new OrganicRevenueDriversService();