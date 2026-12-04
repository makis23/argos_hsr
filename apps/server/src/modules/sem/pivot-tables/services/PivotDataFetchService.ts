// apps/server/src/modules/sem/pivot-tables/services/PivotDataFetchService.ts
import { AdPlatformFilters } from '@argos/types';
import { PivotDimensionalDataService } from './PivotDimensionalDataService';
import { log } from '../../../../utils/log';

/**
 * Service responsible for fetching data for pivot tables
 * Enhanced to support labels dimension by passing dimension information
 */
export class PivotDataFetchService {
  // Create an instance of the dimensional data service
  private readonly dimensionalDataService: PivotDimensionalDataService;

  constructor() {
    // Initialize the dimensional data service
    this.dimensionalDataService = new PivotDimensionalDataService();
  }

  /**
   * Fetch data from ad platforms based on filters
   * Enhanced to pass dimension information for labels support
   */
  public async fetchAdPlatformData(filter: AdPlatformFilters, dimensionIds?: string[]): Promise<any[]> {
    try {
      // Log the incoming filter for debugging
      log.info('pivot-tables', `Fetching pivot table data with dynamic dimension support for ${filter.websiteId}`);
      log.info('pivot-tables', `Using clientId: ${filter.clientId}`);
      log.info('pivot-tables', `Requested dimensions: ${dimensionIds?.join(', ') || 'none specified'}`);
      
      // Ensure the client ID is properly passed through
      if (!filter.clientId) {
        log.warn('pivot-tables', 'Warning: No clientId provided in filter. This might cause incorrect data fetching.');
      }
      
      // Use the dimensional data service to fetch data with all possible dimensions
      // Pass dimension IDs so the service knows if labels are needed
      const data = await this.dimensionalDataService.fetchDimensionalData(filter, dimensionIds);
      
      // Validate the fetched data
      this.validateData(data, dimensionIds);
      
      return data;
    } catch (error) {
      log.error('pivot-tables', `Error fetching ad platform data:`, error);
      throw error;
    }
  }
  
  /**
   * Validate fetched data to ensure it meets requirements
   * Enhanced to check for labels when that dimension is requested
   */
  private validateData(data: any[], dimensionIds?: string[]): void {
    if (!data || data.length === 0) {
      log.info('pivot-tables', 'Warning: No data returned from dimensional data service');
      return;
    }
    
    // Perform basic validation checks on the first item
    const sample = data[0];
    
    // Check for required fields
    const requiredFields = ['date', 'clientName', 'websiteName', 'impressions', 'clicks', 'cost'];
    const missingFields = requiredFields.filter(field => sample[field] === undefined);
    
    if (missingFields.length > 0) {
      log.warn('pivot-tables', `Warning: Data is missing the following required fields: ${missingFields.join(', ')}`);
    }
    
    // Check for labels if that dimension was requested
    const needsLabels = dimensionIds && dimensionIds.includes('labels');
    if (needsLabels) {
      log.info('pivot-tables', `Labels validation: sample item has labels field: ${sample.labels !== undefined}`);
      if (sample.labels) {
        log.info('pivot-tables', `Sample labels:`, sample.labels);
        const hasReportingLabels = sample.labels?.some((label: string) => label.startsWith('reporting_'));
        log.info('pivot-tables', `Sample has reporting_ labels: ${hasReportingLabels}`);
      }
    }
    
    // Log sample data for debugging
    log.info('pivot-tables', 'Sample data from fetch service:', {
      date: sample.date,
      client: sample.clientName,
      clientId: sample.clientId,
      website: sample.websiteName,
      campaign: sample.campaignName,
      advertisingChannelType: sample.advertisingChannelType,
      impressions: sample.impressions,
      clicks: sample.clicks,
      cost: sample.cost,
      hasLabels: sample.labels !== undefined,
      labelCount: sample.labels?.length || 0
    });
  }
}