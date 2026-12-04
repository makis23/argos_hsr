// apps/server/src/modules/sem/pivot-tables/services/PivotHierarchyService.ts
import { PivotRow, PivotDimension, PivotMetric, PivotCell } from '@argos/types';
import { PivotMetricsCalculationService } from './PivotMetricsCalculationService';
import { PivotDataTransformService } from './PivotDataTransformService';
import { log } from '../../../../utils/log';

/**
 * Service responsible for building hierarchical structure for pivot table
 * Enhanced to support flexible dimension ordering and improved aggregation
 */
export class PivotHierarchyService {
  private readonly transformService: PivotDataTransformService;
  
  constructor(
    private readonly metricsService: PivotMetricsCalculationService
  ) {
    this.transformService = new PivotDataTransformService();
  }

  /**
   * Build hierarchical structure for pivot table with support for any dimension ordering
   */
  public buildHierarchy(
    currentData: any[],
    comparisonData: any[],
    dimensions: PivotDimension[],
    metrics: PivotMetric[],
    showComparison: boolean,
    weekStartDay: 'sunday' | 'monday' = 'sunday'
  ): PivotRow[] {
    log.info('pivot-tables', `Building hierarchy with ${currentData?.length || 0} current data points`);
    log.info('pivot-tables', `Building hierarchy with ${comparisonData?.length || 0} comparison data points`);
    
    if (!currentData || currentData.length === 0) {
      log.info('pivot-tables', 'No current data provided to buildHierarchy');
      return [];
    }
    
    // Log a sample data point to verify structure
    log.info('pivot-tables', 'Sample data point:', JSON.stringify(currentData[0], null, 2));
    
    // Filter out any invalid data points
    const filteredCurrentData = this.filterValidData(currentData);
    const filteredComparisonData = this.filterValidData(comparisonData);
    
    if (filteredCurrentData.length === 0) {
      log.info('pivot-tables', 'No valid data after filtering');
      return [];
    }
    
    // Extract included dimension IDs in user-specified order
    const dimensionIds = dimensions.filter(d => d.included).map(d => d.id);
    const metricIds = metrics.filter(m => m.included).map(m => m.id);
    
    if (dimensionIds.length === 0) {
      log.info('pivot-tables', 'No included dimensions found');
      return [];
    }
    
    // Log the dimensions we're working with
    log.info('pivot-tables', `Building hierarchy with dimensions: ${dimensionIds.join(', ')}`);
    
    // Transform API data to ensure all dimension values are extracted correctly
    const transformedData = this.transformService.transformApiData(filteredCurrentData, dimensionIds, weekStartDay);
    log.info('pivot-tables', `Transformed ${filteredCurrentData.length} data points for pivot table`);

    // Create comparison data map
    let comparisonMap = new Map<string, any>();
    if (showComparison && filteredComparisonData.length > 0) {
      const transformedComparisonData = this.transformService.transformApiData(
        filteredComparisonData,
        dimensionIds,
        weekStartDay
      );

      // For week and month dimensions, the comparison period produces different absolute
      // values (e.g. "2024-06-10" vs "2025-06-09") so a direct key lookup never matches.
      // Fix: positionally remap comparison values to their current-period equivalents
      // (1st comparison week → 1st current week, etc.) so the hierarchy lookup succeeds.
      const timeDimIds = dimensionIds.filter(id => id === 'week' || id === 'month');
      timeDimIds.forEach(timeDimId => {
        const currentValues = [...new Set(transformedData.map((item: any) => item[timeDimId] as string))]
          .filter(Boolean).sort();
        const compValues = [...new Set(transformedComparisonData.map((item: any) => item[timeDimId] as string))]
          .filter(Boolean).sort();
        const mapping = new Map<string, string>();
        compValues.forEach((compVal, i) => {
          if (i < currentValues.length) {
            mapping.set(compVal, currentValues[i]!);
          }
        });
        transformedComparisonData.forEach((item: any) => {
          const mapped = mapping.get(item[timeDimId]);
          if (mapped !== undefined) {
            item[timeDimId] = mapped;
          }
        });
      });

      comparisonMap = this.createComparisonMap(transformedComparisonData, dimensionIds);
    }
    
    // Build the top level of the hierarchy
    return this.buildTopLevel(transformedData, comparisonMap, dimensionIds, metricIds);
  }

  /**
   * Filter out invalid data points
   */
  private filterValidData(data: any[]): any[] {
    if (!data) return [];
    
    return data.filter(item => {
      // Basic validation - ensure the item exists and has some data
      return item && typeof item === 'object';
    });
  }

  /**
   * Build the top level of the hierarchy
   */
  private buildTopLevel(
    data: any[],
    comparisonMap: Map<string, any>,
    dimensionIds: string[],
    metricIds: string[]
  ): PivotRow[] {
    if (dimensionIds.length === 0 || data.length === 0) return [];
    
    // The top dimension for this hierarchy level
    const topDimensionId = dimensionIds[0];
    
    // Handle dimension aggregation for labels when dimension is selected
    if (topDimensionId === 'dimension') {
      return this.buildDimensionLevelWithLabelsAggregation(
        data, 
        comparisonMap, 
        dimensionIds, 
        metricIds
      );
    }
    
    // Group data by the top dimension
    const groupedData = this.groupByDimension(data, topDimensionId!);
    
    // Create rows for each group
    const rows: PivotRow[] = [];
    
    groupedData.forEach((groupData, dimensionValue) => {
      // Create a unique ID for this row
      const rowId = `${topDimensionId}:${dimensionValue}`;
      
      // Get comparison data for this dimension value
      const comparisonData = comparisonMap.get(dimensionValue);
      
      // Create children if there are more dimensions
      let children: PivotRow[] = [];
      if (dimensionIds.length > 1) {
        // Recursively build hierarchy for remaining dimensions
        children = this.buildNextLevel(
          groupData,
          comparisonMap,
          dimensionIds.slice(1),
          metricIds,
          { [topDimensionId!]: dimensionValue }
        );
      }
      
      // Calculate metrics for this group
      const metricValues = this.metricsService.calculateAllMetrics(groupData, metricIds, comparisonData);
      
      // Create dimension values object
      const dimensionValues: { [key: string]: string } = {
        [topDimensionId!]: dimensionValue
      };
      
      // Add child count to dimension
      if (children.length > 0) {
        dimensionValues[`${topDimensionId}_count`] = String(children.length);
      }
      
      // Create the row
      const newRow: PivotRow = {
        id: rowId,
        dimensionValues,
        metrics: metricValues,
        level: 0,
        hasChildren: children.length > 0,
        isExpanded: false, 
        children
      };
      
      rows.push(newRow);
    });
    
    // Sort rows by dimension value
    return this.sortRows(rows, topDimensionId!);
  }

  /**
   * Build dimension level with labels aggregation (similar to SEM summary)
   */
  private buildDimensionLevelWithLabelsAggregation(
    data: any[],
    comparisonMap: Map<string, any>,
    dimensionIds: string[],
    metricIds: string[]
  ): PivotRow[] {
    log.info('Pivot Dimension', `Aggregating ${data.length} records by labels`);
    
    const labelMap = new Map<string, any[]>();
    let processedCount = 0;
    let filteredCount = 0;

    // Process current period data and group by labels
    data.forEach(item => {
      const campaignLabels = item.labels || [];
      
      // Filter for reporting_ labels
      const reportingLabels = campaignLabels.filter((label: string) => 
        label.startsWith('reporting_')
      );

      if (reportingLabels.length === 0) {
        filteredCount++;
        return; // Skip campaigns without reporting_ labels
      }

      // Process each reporting label
      reportingLabels.forEach((rawLabel: string) => {
        const processedLabel = rawLabel.replace('reporting_', '');
        processedCount++;

        if (!labelMap.has(processedLabel)) {
          labelMap.set(processedLabel, []);
        }

        labelMap.get(processedLabel)!.push(item);
      });
    });

    log.info('Pivot Dimension', `Filtered ${filteredCount} campaigns, processed ${processedCount} campaigns`);
    log.info('Pivot Dimension', 'Found labels:', Array.from(labelMap.keys()));

    // Create rows for each label group
    const rows: PivotRow[] = [];
    
    labelMap.forEach((groupData, labelValue) => {
      // Create a unique ID for this row
      const rowId = `dimension:${labelValue}`;
      
      // Get comparison data for this label
      const comparisonData = comparisonMap.get(labelValue);
      
      // Create children if there are more dimensions
      let children: PivotRow[] = [];
      if (dimensionIds.length > 1) {
        // Recursively build hierarchy for remaining dimensions
        children = this.buildNextLevel(
          groupData,
          comparisonMap,
          dimensionIds.slice(1),
          metricIds,
          { dimension: labelValue }
        );
      }
      
      // Calculate metrics for this group
      const metricValues = this.metricsService.calculateAllMetrics(groupData, metricIds, comparisonData);
      
      // Create dimension values object
      const dimensionValues: { [key: string]: string } = {
        dimension: labelValue
      };
      
      // Add child count to dimension
      if (children.length > 0) {
        dimensionValues[`dimension_count`] = String(children.length);
      }
      
      // Create the row
      const newRow: PivotRow = {
        id: rowId,
        dimensionValues,
        metrics: metricValues,
        level: 0,
        hasChildren: children.length > 0,
        isExpanded: false,
        children
      };
      
      rows.push(newRow);
    });
    
    // Sort rows by dimension value
    return this.sortRows(rows, 'dimension');
  }

  /**
   * Build the next level of the hierarchy
   */
  private buildNextLevel(
    data: any[],
    comparisonMap: Map<string, any>,
    dimensionIds: string[],
    metricIds: string[],
    parentValues: { [key: string]: string },
    level: number = 1
  ): PivotRow[] {
    if (dimensionIds.length === 0 || data.length === 0) return [];
    
    // The current dimension for this level
    const currentDimensionId = dimensionIds[0];
    
    // Handle dimension aggregation for labels when dimension is selected
    if (currentDimensionId === 'dimension') {
      return this.buildDimensionLevelWithLabelsAggregation(
        data,
        comparisonMap,
        dimensionIds,
        metricIds
      );
    }
    
    // Group data by the current dimension
    const groupedData = this.groupByDimension(data, currentDimensionId!);
    
    // Create rows for each group
    const rows: PivotRow[] = [];
    
    groupedData.forEach((groupData, dimensionValue) => {
      // Create a new set of parent values including the current dimension
      const newParentValues = {
        ...parentValues,
        [currentDimensionId!]: dimensionValue
      };
      
      // Create a unique ID for this row based on all parent values
      const rowId = Object.entries(newParentValues)
        .map(([key, value]) => `${key}:${value}`)
        .join('|');
      
      // Build comparison key with all parent dimensions
      const comparisonKeyParts = Object.values(newParentValues);
      const comparisonKey = comparisonKeyParts.join('|');
      const comparisonData = comparisonMap.get(comparisonKey);
      
      // Create children if there are more dimensions
      let children: PivotRow[] = [];
      if (dimensionIds.length > 1) {
        // Recursively build hierarchy for remaining dimensions
        children = this.buildNextLevel(
          groupData,
          comparisonMap,
          dimensionIds.slice(1),
          metricIds,
          newParentValues,
          level + 1
        );
      }
      
      // Calculate metrics for this group
      const metricValues = this.metricsService.calculateAllMetrics(groupData, metricIds, comparisonData);
      
      // Create dimension values object
      const dimensionValues: { [key: string]: string } = { ...newParentValues };
      
      // Add child count to current dimension
      if (children.length > 0) {
        dimensionValues[`${currentDimensionId}_count`] = String(children.length);
      }
      
      // Create the row
      const newRow: PivotRow = {
        id: rowId,
        dimensionValues,
        metrics: metricValues,
        level,
        hasChildren: children.length > 0,
        children
      };
      
      rows.push(newRow);
    });
    
    // Sort rows by dimension value
    return this.sortRows(rows, currentDimensionId!);
  }

  /**
   * Group data by a specific dimension
   */
  private groupByDimension(data: any[], dimensionId: string): Map<string, any[]> {
    const grouped = new Map<string, any[]>();
    
    data.forEach(item => {
      let value: string;
      
      // Special handling for dimension aggregation
      if (dimensionId === 'dimension') {
        value = this.extractDimensionFromLabels(item);
      } else {
        value = item[dimensionId];
      }
      
      if (value !== undefined) {
        const stringValue = String(value);
        
        if (!grouped.has(stringValue)) {
          grouped.set(stringValue, []);
        }
        
        grouped.get(stringValue)!.push(item);
      }
    });
    
    return grouped;
  }

  /**
   * Extract dimension value from campaign labels (reporting_ labels)
   */
  private extractDimensionFromLabels(item: any): string {
    const campaignLabels = item.labels || [];
    
    // Filter for reporting_ labels
    const reportingLabels = campaignLabels.filter((label: string) => 
      label.startsWith('reporting_')
    );

    if (reportingLabels.length === 0) {
      return 'Unlabeled';
    }

    // Use the first reporting label found and remove the reporting_ prefix
    const processedLabel = reportingLabels[0].replace('reporting_', '');
    return processedLabel;
  }

  /**
   * Sort rows by dimension value
   */
  private sortRows(rows: PivotRow[], dimensionId: string): PivotRow[] {
    return [...rows].sort((a, b) => {
      const aValue = a.dimensionValues[dimensionId] || '';
      const bValue = b.dimensionValues[dimensionId] || '';
      return aValue.localeCompare(bValue);
    });
  }

  /**
   * Create a comparison data map with hierarchical keys
   */
  private createComparisonMap(data: any[], dimensionIds: string[]): Map<string, any> {
    const comparisonMap = new Map<string, any>();
    
    // Function to recursively generate all possible dimension key combinations
    const generateDimensionKeyCombinations = (
      item: any,
      currentLevel: number = 0,
      keyParts: string[] = []
    ) => {
      // Base case: we've processed all dimensions
      if (currentLevel >= dimensionIds.length) {
        return;
      }
      
      // Get the current dimension id
      const dimensionId = dimensionIds[currentLevel];
      let value: string;
      
      // Special handling for dimension aggregation
      if (dimensionId === 'dimension') {
        value = this.extractDimensionFromLabels(item);
      } else {
        value = item[dimensionId!];
      }
      
      if (value !== undefined) {
        const newKeyParts = [...keyParts, String(value)];
        
        // Create a key with current level dimensions
        const key = newKeyParts.join('|');
        
        // If this key doesn't exist yet in the map, add it
        if (!comparisonMap.has(key)) {
          // Clone item for this key
          comparisonMap.set(key, { ...item });
        } else {
          // Existing key - merge metrics
          const existing = comparisonMap.get(key);
          
          // Sum numeric values
          ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'].forEach(metricKey => {
            if (typeof item[metricKey] === 'number') {
              existing[metricKey] = (existing[metricKey] || 0) + item[metricKey];
            }
          });
        }
        
        // Continue to next dimension level
        generateDimensionKeyCombinations(item, currentLevel + 1, newKeyParts);
      }
    };
    
    // Process each data item to create all dimension key combinations
    data.forEach(item => {
      generateDimensionKeyCombinations(item);
    });
    
    return comparisonMap;
  }
}