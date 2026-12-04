// apps/server/src/modules/sem/services/SemShoppingService.ts

import { Pool } from 'mysql2/promise';
import { SharedGoogleAdsService } from '../../shared/data/GoogleAdsService';
import { DateCalculationsUtils, TierExtractionUtils } from '../shared/utils';
import { log } from '../../../utils/log';

export class SemShoppingService {
  private readonly sharedGoogleAdsService: SharedGoogleAdsService;
  
  constructor(private pool: Pool) {
    this.sharedGoogleAdsService = SharedGoogleAdsService.getInstance();
  }

  /**
   * Get shopping breakdown data
   */
  public async getShoppingBreakdownData(
    website: string,
    dateRange: { from: Date; to: Date },
    comparison: string,
    clientId?: string,
    selectedCategory?: string
  ): Promise<any[]> {
    try {
      log.info('shopping-breakdown', `Getting shopping breakdown data for website: ${website}`);
   //   console.log(`Date range: ${dateRange.from.toISOString()} to ${dateRange.to.Date()}`);
      log.info('shopping-breakdown', `Selected category: ${selectedCategory}`);

      // Use shared Google Ads service to get detailed shopping data
      const shoppingData = await this.sharedGoogleAdsService.fetchGoogleAdsData({
        websiteId: website,
        clientId: clientId,
        startDate: dateRange.from.toISOString().split('T')[0]!,
        endDate: dateRange.to.toISOString().split('T')[0]!,
        comparison: comparison as any,
        platform: 'google',
        metrics: [],
        adFormats: ['SHOPPING'], // Only shopping campaigns
        labels: [],
        rollingAverage: null
      }, {
        includeDetail: true
      });

      // Process shopping data with category filtering if specified
      let processedData = this.processShoppingData(shoppingData, selectedCategory);

      // Add comparison data if needed
      if (comparison && comparison !== 'none') {
        const comparisonRange = DateCalculationsUtils.getComparisonDateRange(
          dateRange.from,
          dateRange.to,
          comparison
        );

        const comparisonData = await this.sharedGoogleAdsService.fetchGoogleAdsData({
          websiteId: website,
          clientId: clientId,
          startDate: comparisonRange.from.toISOString().split('T')[0]!,
          endDate: comparisonRange.to.toISOString().split('T')[0]!,
          comparison: comparison as any,
          platform: 'google',
          metrics: [],
          adFormats: ['SHOPPING'],
          labels: [],
          rollingAverage: null
        }, {
          includeDetail: true
        });

        const processedComparisonData = this.processShoppingData(comparisonData, selectedCategory)
          .map(row => ({ ...row, Period: 'Last Year' }));

        processedData = processedData.map(row => ({ ...row, Period: 'This Year' }));
        processedData = [...processedData, ...processedComparisonData];
      }

      return processedData;
    } catch (error: any) {
      log.error('shopping-breakdown', 'Error fetching shopping breakdown data:', error);
      throw error;
    }
  }

  /**
   * Process shopping data with category filtering
   */
  private processShoppingData(data: any[], selectedCategory?: string): any[] {
    if (!data || data.length === 0) {
      return [];
    }

    let processedData = data.filter(row => 
      row.adType === 'SHOPPING' || row.campaignType === 'SHOPPING'
    );

    // Apply category filtering if specified
    if (selectedCategory && selectedCategory !== 'all') {
      processedData = processedData.filter(row => 
        row.category === selectedCategory ||
        (row.campaignName && row.campaignName.toLowerCase().includes(selectedCategory.toLowerCase()))
      );
    }

    // Ensure all rows have proper tier assignments
    processedData.forEach(row => {
      if (!row.tier) {
        row.tier = TierExtractionUtils.extractTierFromCampaignName(row.campaignName);
      }
    });

    return processedData;
  }

  /**
   * Extract shopping components from Performance Max data
   */
  public extractShoppingComponents(pmaxData: any[]): { shopping: any[], nonShopping: any[] } {
    if (!pmaxData || pmaxData.length === 0) {
      return { shopping: [], nonShopping: [] };
    }

    const shopping: any[] = [];
    const nonShopping: any[] = [];

    pmaxData.forEach(row => {
      if (row.adType === 'SHOPPING') {
        shopping.push(row);
      } else {
        nonShopping.push(row);
      }
    });

    return { shopping, nonShopping };
  }

  /**
   * Get available shopping categories
   */
  public async getShoppingCategories(
    website: string,
    dateRange: { from: Date; to: Date },
    clientId?: string
  ): Promise<string[]> {
    try {
      // Get shopping data to extract categories
      const shoppingData = await this.sharedGoogleAdsService.fetchGoogleAdsData({
        websiteId: website,
        clientId: clientId,
        startDate: dateRange.from.toISOString().split('T')[0]!,
        endDate: dateRange.to.toISOString().split('T')[0]!,
        comparison: 'year',
        platform: 'google',
        metrics: [],
        adFormats: ['SHOPPING'],
        labels: [],
        rollingAverage: null
      }, {
        includeDetail: true
      });

      // Extract unique categories from the data
      const categories = new Set<string>();
      
      shoppingData.forEach(row => {
        if (row.category) {
          categories.add(row.category);
        }
        
        // Also extract from campaign names if category field not available
        if (row.campaignName) {
          const categoryMatches = row.campaignName.match(/Category[:\s]+([^|\s]+)/i);
          if (categoryMatches && categoryMatches[1]) {
            categories.add(categoryMatches[1].trim());
          }
        }
      });

      return Array.from(categories).sort();
    } catch (error) {
      log.error('shopping-breakdown', 'Error getting shopping categories:', error);
      return [];
    }
  }

  /**
   * Calculate shopping performance metrics
   */
  public calculateShoppingMetrics(data: any[]): any {
    if (!data || data.length === 0) {
      return {
        totalImpressions: 0,
        totalClicks: 0,
        totalCost: 0,
        totalConversions: 0,
        totalRevenue: 0,
        averageCTR: 0,
        averageCPC: 0,
        averageConversionRate: 0,
        averageROAS: 0
      };
    }

    const totals = data.reduce((acc, row) => {
      acc.impressions += Number(row.impressions || 0);
      acc.clicks += Number(row.clicks || 0);
      acc.cost += Number(row.cost || 0);
      acc.conversions += Number(row.conversions || 0);
      acc.revenue += Number(row.conversionValue || 0);
      return acc;
    }, {
      impressions: 0,
      clicks: 0,
      cost: 0,
      conversions: 0,
      revenue: 0
    });

    return {
      totalImpressions: totals.impressions,
      totalClicks: totals.clicks,
      totalCost: totals.cost,
      totalConversions: totals.conversions,
      totalRevenue: totals.revenue,
      averageCTR: totals.impressions > 0 ? totals.clicks / totals.impressions : 0,
      averageCPC: totals.clicks > 0 ? totals.cost / totals.clicks : 0,
      averageConversionRate: totals.clicks > 0 ? totals.conversions / totals.clicks : 0,
      averageROAS: totals.cost > 0 ? totals.revenue / totals.cost : 0
    };
  }
}