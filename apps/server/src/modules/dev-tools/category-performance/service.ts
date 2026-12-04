// apps/server/src/modules/dev-tools/category-performance/services/CategoryPerformanceService.ts
import { GoogleAdsShoppingService } from '../../sem/shopping-breakdown/services/categorySelector';
import { TargetService } from '../../sem/cos-tredlines/services/TargetService';
import { CategoryPerformanceData } from '@argos/types';
import { log } from '../../../utils/log';

export class CategoryPerformanceService {
  private googleAdsShoppingService: GoogleAdsShoppingService;
  private targetService: TargetService;

  constructor() {
    this.googleAdsShoppingService = new GoogleAdsShoppingService();
    this.targetService = TargetService.getInstance();
  }

  /**
   * Get category performance data for the dashboard
   */
  public async getCategoryPerformanceData(
    clientId: string,
    websiteId: string | null,
    startDate: string,
    endDate: string
  ): Promise<CategoryPerformanceData[]> {
    try {
   

      // Calculate YoY comparison dates
      const currentYear = new Date(startDate).getFullYear();
      const previousYear = currentYear - 1;
      const yoyStartDate = startDate.replace(currentYear.toString(), previousYear.toString());
      const yoyEndDate = endDate.replace(currentYear.toString(), previousYear.toString());

    
      // Get current period data using Product Type L1 breakdown
     
      const currentData = await this.googleAdsShoppingService.getShoppingBreakdownData(
        websiteId || 'ALL',
        { from: new Date(startDate), to: new Date(endDate) },
        'year', // This will be overridden by our YoY dates
        clientId,
        'Product Type L1'
      );

    
      if (currentData?.length > 0) {
        
      }

      // Get previous year data
      
      const previousData = await this.googleAdsShoppingService.getShoppingBreakdownData(
        websiteId || 'ALL',
        { from: new Date(yoyStartDate), to: new Date(yoyEndDate) },
        'year',
        clientId,
        'Product Type L1'
      );

     
      if (previousData?.length > 0) {
      
      }

      // Get targets for COS classification
    
      const targets = await this.getTargetsForWebsite(websiteId);
     

      // Process and aggregate data by category
     
      const categoryData = this.aggregateByCategory(currentData, previousData, targets);

     
      categoryData.forEach((cat, index) => {
       
      });

      return categoryData;
    } catch (error) {
      
      throw error;
    }
  }


  public async getCategoryPerformanceDataWithType(
    clientId: string,
    websiteId: string | null,
    startDate: string,
    endDate: string,
    categoryType: string = 'Product Type L1'
  ): Promise<CategoryPerformanceData[]> {
    try {
      log.info('CategoryPerformanceService', 'Getting data with category type:', categoryType);
  
      // Calculate YoY comparison dates
      const currentYear = new Date(startDate).getFullYear();
      const previousYear = currentYear - 1;
      const yoyStartDate = startDate.replace(currentYear.toString(), previousYear.toString());
      const yoyEndDate = endDate.replace(currentYear.toString(), previousYear.toString());
  
      // Get current period data using selected category breakdown
      const currentData = await this.googleAdsShoppingService.getShoppingBreakdownData(
        websiteId || 'ALL',
        { from: new Date(startDate), to: new Date(endDate) },
        'year', // This will be overridden by our YoY dates
        clientId,
        categoryType // Use selected category type
      );
  
      // Get previous year data
      const previousData = await this.googleAdsShoppingService.getShoppingBreakdownData(
        websiteId || 'ALL',
        { from: new Date(yoyStartDate), to: new Date(yoyEndDate) },
        'year',
        clientId,
        categoryType // Use selected category type
      );
  
      // Get targets for COS classification
      const targets = await this.getTargetsForWebsite(websiteId);
  
      // Process and aggregate data by category
      const categoryData = this.aggregateByCategoryWithType(currentData, previousData, targets, categoryType);
  
      return categoryData;
    } catch (error) {
      log.error('CategoryPerformanceService', 'Error getting data with category type:', error);
      throw error;
    }
  }
  
  // Add updated aggregation method that handles different category types
  private aggregateByCategoryWithType(
    currentData: any[],
    previousData: any[],
    targets: { brand: number; a: number; b: number; c: number },
    categoryType: string
  ): CategoryPerformanceData[] {
    const categoryMap = new Map<string, {
      current: { impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number };
      previous: { impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number };
    }>();
  
    // Helper function to extract category from row based on category type
    const extractCategory = (row: any): string => {
      // Use the category field that was processed by the shopping breakdown service
      return row.category || 'Others';
    };
  
    // Aggregate current period data
    currentData.forEach(row => {
      const category = extractCategory(row);
      const cost = (row.metrics?.cost_micros || 0) / 1000000;
      const impressions = row.metrics?.impressions || 0;
      const clicks = row.metrics?.clicks || 0;
      const conversions = row.conversions ?? (row.metrics?.conversions || 0);
      const conversionValue = row.conversion_value ?? (row.metrics?.conversions_value || 0);
  
      if (!categoryMap.has(category)) {
        categoryMap.set(category, {
          current: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 },
          previous: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 }
        });
      }
  
      const categoryData = categoryMap.get(category)!;
      categoryData.current.impressions += impressions;
      categoryData.current.clicks += clicks;
      categoryData.current.cost += cost;
      categoryData.current.conversions += conversions;
      categoryData.current.conversionValue += conversionValue;
    });
  
    // Aggregate previous period data
    previousData.forEach(row => {
      const category = extractCategory(row);
      const cost = (row.metrics?.cost_micros || 0) / 1000000;
      const impressions = row.metrics?.impressions || 0;
      const clicks = row.metrics?.clicks || 0;
      const conversions = row.conversions ?? (row.metrics?.conversions || 0);
      const conversionValue = row.conversion_value ?? (row.metrics?.conversions_value || 0);
  
      if (!categoryMap.has(category)) {
        categoryMap.set(category, {
          current: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 },
          previous: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 }
        });
      }
  
      const categoryData = categoryMap.get(category)!;
      categoryData.previous.impressions += impressions;
      categoryData.previous.clicks += clicks;
      categoryData.previous.cost += cost;
      categoryData.previous.conversions += conversions;
      categoryData.previous.conversionValue += conversionValue;
    });
  
    // Convert to final format with calculations (same logic as existing method)
    const result: CategoryPerformanceData[] = [];
  
    categoryMap.forEach((data, category) => {
      const currentCOS = data.current.conversionValue > 0 ? data.current.cost / data.current.conversionValue : 0;
      const previousCOS = data.previous.conversionValue > 0 ? data.previous.cost / data.previous.conversionValue : 0;
      
      // Calculate percentage changes
      const impressionsChange = data.previous.impressions > 0 ? 
        ((data.current.impressions - data.previous.impressions) / data.previous.impressions) : 0;
      const clicksChange = data.previous.clicks > 0 ? 
        ((data.current.clicks - data.previous.clicks) / data.previous.clicks) : 0;
      const costChange = data.previous.cost > 0 ? 
        ((data.current.cost - data.previous.cost) / data.previous.cost) : 0;
      const conversionsChange = data.previous.conversions > 0 ? 
        ((data.current.conversions - data.previous.conversions) / data.previous.conversions) : 0;
      const conversionValueChange = data.previous.conversionValue > 0 ? 
        ((data.current.conversionValue - data.previous.conversionValue) / data.previous.conversionValue) : 0;
  
      // Determine COS classification based on targets
      const cosClassification = this.getCOSClassification(currentCOS, targets);
  
      result.push({
        category,
        impressions: data.current.impressions,
        impressionsChange,
        clicks: data.current.clicks,
        clicksChange,
        cost: data.current.cost,
        costChange,
        conversions: data.current.conversions,
        conversionsChange,
        conversionValue: data.current.conversionValue,
        conversionValueChange,
        cos: currentCOS,
        cosClassification
      });
    });
  
    // Sort by conversion value descending
    return result.sort((a, b) => b.conversionValue - a.conversionValue);
  }



  /**
   * Aggregate shopping data by category and calculate metrics
   */
  private aggregateByCategory(
    currentData: any[],
    previousData: any[],
    targets: { brand: number; a: number; b: number; c: number }
  ): CategoryPerformanceData[] {
    const categoryMap = new Map<string, {
      current: { impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number };
      previous: { impressions: number; clicks: number; cost: number; conversions: number; conversionValue: number };
    }>();

    // Aggregate current period data
    currentData.forEach(row => {
      const category = row.segments?.product_type_l1 || 'Others';
      const cost = (row.metrics?.cost_micros || 0) / 1000000;
      const impressions = row.metrics?.impressions || 0;
      const clicks = row.metrics?.clicks || 0;
      const conversions = row.conversions ?? (row.metrics?.conversions || 0);
      const conversionValue = row.conversion_value ?? (row.metrics?.conversions_value || 0);

      if (!categoryMap.has(category)) {
        categoryMap.set(category, {
          current: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 },
          previous: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 }
        });
      }

      const categoryData = categoryMap.get(category)!;
      categoryData.current.impressions += impressions;
      categoryData.current.clicks += clicks;
      categoryData.current.cost += cost;
      categoryData.current.conversions += conversions;
      categoryData.current.conversionValue += conversionValue;
    });

    // Aggregate previous period data
    previousData.forEach(row => {
      const category = row.segments?.product_type_l1 || 'Others';
      const cost = (row.metrics?.cost_micros || 0) / 1000000;
      const impressions = row.metrics?.impressions || 0;
      const clicks = row.metrics?.clicks || 0;
      const conversions = row.conversions ?? (row.metrics?.conversions || 0);
      const conversionValue = row.conversion_value ?? (row.metrics?.conversions_value || 0);

      if (!categoryMap.has(category)) {
        categoryMap.set(category, {
          current: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 },
          previous: { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 }
        });
      }

      const categoryData = categoryMap.get(category)!;
      categoryData.previous.impressions += impressions;
      categoryData.previous.clicks += clicks;
      categoryData.previous.cost += cost;
      categoryData.previous.conversions += conversions;
      categoryData.previous.conversionValue += conversionValue;
    });

    // Convert to final format with calculations
    const result: CategoryPerformanceData[] = [];

    categoryMap.forEach((data, category) => {
      const currentCOS = data.current.conversionValue > 0 ? data.current.cost / data.current.conversionValue : 0;
      const previousCOS = data.previous.conversionValue > 0 ? data.previous.cost / data.previous.conversionValue : 0;
      
      // Calculate percentage changes
      const impressionsChange = data.previous.impressions > 0 ? 
        ((data.current.impressions - data.previous.impressions) / data.previous.impressions) : 0;
      const clicksChange = data.previous.clicks > 0 ? 
        ((data.current.clicks - data.previous.clicks) / data.previous.clicks) : 0;
      const costChange = data.previous.cost > 0 ? 
        ((data.current.cost - data.previous.cost) / data.previous.cost) : 0;
      const conversionsChange = data.previous.conversions > 0 ? 
        ((data.current.conversions - data.previous.conversions) / data.previous.conversions) : 0;
      const conversionValueChange = data.previous.conversionValue > 0 ? 
        ((data.current.conversionValue - data.previous.conversionValue) / data.previous.conversionValue) : 0;

      // Determine COS classification based on targets
      const cosClassification = this.getCOSClassification(currentCOS, targets);

      result.push({
        category,
        impressions: data.current.impressions,
        impressionsChange,
        clicks: data.current.clicks,
        clicksChange,
        cost: data.current.cost,
        costChange,
        conversions: data.current.conversions,
        conversionsChange,
        conversionValue: data.current.conversionValue,
        conversionValueChange,
        cos: currentCOS,
        cosClassification
      });
    });

    // Sort by cost descending
    return result.sort((a, b) => b.cost - a.cost);
  }

  /**
   * Get COS classification based on targets
   */
  private getCOSClassification(cos: number, targets: { brand: number; a: number; b: number; c: number }): 'below_target' | 'close_to_target' | 'over_target' {
    // Use Tier A target as the primary target for classification
    const primaryTarget = targets.a;
    
    if (primaryTarget === 0) {
      return 'below_target'; // Default when no target is set
    }

    if (cos <= primaryTarget * 0.9) {
      return 'below_target'; // Green - significantly below target
    } else if (cos <= primaryTarget * 1.1) {
      return 'close_to_target'; // Yellow - close to target
    } else {
      return 'over_target'; // Red - over target
    }
  }

  /**
   * Get targets for the website
   */
  private async getTargetsForWebsite(websiteId: string | null): Promise<{ brand: number; a: number; b: number; c: number }> {
    const targets = { brand: 0, a: 0, b: 0, c: 0 };
    
    if (!websiteId || websiteId === 'ALL') {
      return targets;
    }

    try {
      const currentDate: string = new Date().toISOString().split('T')[0] || '';
      
      const [tierA, tierB, tierC, brand] = await Promise.all([
        this.targetService.getTargetValues(websiteId, 'COS Tier A', currentDate, currentDate),
        this.targetService.getTargetValues(websiteId, 'COS Tier B', currentDate, currentDate),
        this.targetService.getTargetValues(websiteId, 'COS Tier C', currentDate, currentDate),
        this.targetService.getTargetValues(websiteId, 'Brand', currentDate, currentDate)
      ]);

      if (tierA?.[0]?.target !== undefined) targets.a = tierA[0].target;
      if (tierB?.[0]?.target !== undefined) targets.b = tierB[0].target;
      if (tierC?.[0]?.target !== undefined) targets.c = tierC[0].target;
      if (brand?.[0]?.target !== undefined) targets.brand = brand[0].target;

      return targets;
    } catch (error) {
      log.error('category-performance', 'Error fetching targets:', error);
      return targets;
    }
  }
}

export const categoryPerformanceService = new CategoryPerformanceService();