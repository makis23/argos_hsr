// apps/server/src/modules/sem/pivot-tables/services/PivotTableService.ts
import { 
  PivotTableResponse,
  AdPlatformFilters
} from '@argos/types';
import { PivotDataFetchService } from './PivotDataFetchService';
import { PivotDataTransformService } from './PivotDataTransformService';
import { PivotMetricsCalculationService } from './PivotMetricsCalculationService';
import { PivotHierarchyService } from './PivotHierarchyService';
import { dateService } from './dateService';
import { log } from '../../../../utils/log';

// Define options interface for better type safety
interface PivotQueryOptions {
  dimensions: string[];
  metrics: string[];
  showComparison: boolean;
  clientId?: string;
  weekStartDay?: 'sunday' | 'monday';
}

/**
 * Main service that coordinates the pivot table functionality
 * Enhanced to pass dimension information for labels support
 */
export class PivotTableService {
  private readonly dataFetchService: PivotDataFetchService;
  private readonly dataTransformService: PivotDataTransformService;
  private readonly metricsCalculationService: PivotMetricsCalculationService;
  private readonly hierarchyService: PivotHierarchyService;

  constructor() {
    // Make sure all service dependencies are properly instantiated
    this.metricsCalculationService = new PivotMetricsCalculationService();
    this.dataTransformService = new PivotDataTransformService();
    this.hierarchyService = new PivotHierarchyService(this.metricsCalculationService);
    this.dataFetchService = new PivotDataFetchService();
  }

  /**
   * Get pivot table data with enhanced labels support
   */
  public async getPivotTableData(
    websiteId: string,
    dateRange: { from: Date; to: Date },
    comparison: string,
    options: PivotQueryOptions,
  
  ): Promise<PivotTableResponse> {
    try {
      log.info('pivot-tables', `Getting pivot table data for website ${websiteId} with dimensions: ${options.dimensions.join(', ')}`);
      log.info('pivot-tables', `Date range: ${dateRange.from.toISOString()} to ${dateRange.to.toISOString()}`);
      log.info('pivot-tables', `Comparison: ${comparison}`);
      log.info('pivot-tables', `Metrics: ${options.metrics.join(', ')}`);
      
      // Validate input parameters
      if (!options.dimensions || options.dimensions.length === 0) {
        throw new Error('At least one dimension is required');
      }
      
      if (!options.metrics || options.metrics.length === 0) {
        throw new Error('At least one metric is required');
      }

      // Convert dates to string format for dateService
      const startDateStr = dateRange.from.toISOString().split('T')[0]!;
      const endDateStr = dateRange.to.toISOString().split('T')[0]!;
      
      // Calculate comparison date range using the shared dateService
      const { comparisonDates } = dateService.calculateComparisonDates(
        startDateStr,
        endDateStr,
        comparison
      );
      
      log.info('pivot-tables', `Comparison range: ${comparisonDates.startDate} to ${comparisonDates.endDate}`);

      // Convert comparison dates back to Date objects for prepareFilter
      const comparisonRange = {
        from: new Date(comparisonDates.startDate),
        to: new Date(comparisonDates.endDate)
      };

      // Get pivot dimensions and metrics definitions
      const dimensions = this.dataTransformService.getRequestedDimensions(options.dimensions);
      const metrics = this.dataTransformService.getRequestedMetrics(options.metrics);
      
      // Prepare filter objects for current and comparison periods
      const currentFilter = this.prepareFilter(websiteId, dateRange, comparison, options);
      const comparisonFilter = options.showComparison ?
        this.prepareFilter(websiteId, comparisonRange, comparison, options) : null;

      // Fetch data with dimension information for labels support
      log.info('pivot-tables', 'Fetching current period data...');
      const currentData = await this.dataFetchService.fetchAdPlatformData(currentFilter, options.dimensions);
      
      let comparisonData: any[] = [];
      if (options.showComparison && comparisonFilter) {
        log.info('pivot-tables', 'Fetching comparison period data...');
        comparisonData = await this.dataFetchService.fetchAdPlatformData(comparisonFilter, options.dimensions);
      }

      log.info('pivot-tables', `Fetched ${currentData.length} records for current period`);
      log.info('pivot-tables', `Fetched ${comparisonData.length} records for comparison period`);

      // Build the hierarchical structure
      log.info('pivot-tables', 'Building dimension hierarchy...');
      const rows = this.hierarchyService.buildHierarchy(
        currentData,
        comparisonData,
        dimensions,
        metrics,
        options.showComparison,
        options.weekStartDay
      );

      log.info('pivot-tables', `Built hierarchy with ${rows.length} top-level rows`);

      return {
        rows,
        dimensions,
        metrics
      };
    } catch (error) {
      log.error('pivot-tables', 'Error in getPivotTableData:', error);
      throw error;
    }
  }









  /**
   * Prepare filter object for data fetching
   */
  private prepareFilter(
    websiteId: string,
    dateRange: { from: Date; to: Date },
    comparison: string,
    options: PivotQueryOptions
  ): AdPlatformFilters {
    const startDate = dateRange.from.toISOString().split('T')[0]!;
    const endDate = dateRange.to.toISOString().split('T')[0]!;
    
    log.info('pivot-tables', `Preparing filter with websiteId: ${websiteId}, clientId: ${options.clientId}`);
    
    return {
      websiteId,
      startDate,
      endDate,
      comparison: "year",
      platform: 'google',
      metrics: options.metrics,
      adFormats: [],
      labels: [],
      rollingAverage: null,
      clientId: options.clientId
    };
  }
}

// Export an instance for use in routes
export const pivotTableService = new PivotTableService();