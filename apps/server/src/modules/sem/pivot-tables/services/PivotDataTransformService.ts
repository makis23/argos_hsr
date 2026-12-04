// apps/server/src/modules/sem/pivot-tables/services/PivotDataTransformService.ts
import { PivotDimension, PivotMetric } from '@argos/types';
import { DimensionUtils } from './DimensionUtils';
import { log } from '../../../../utils/log';

/**
 * Service responsible for transforming data for pivot table
 */
export class PivotDataTransformService {
  private readonly dimensionUtils = new DimensionUtils();
  /**
   * Get requested dimensions as PivotDimension objects
   */
  public getRequestedDimensions(dimensionIds: string[]): PivotDimension[] {
    const dimensionMap: { [key: string]: string } = {
      'date': 'Date',
      'client': 'Client',
      'website': 'Website',
      'campaign': 'Campaign',
      'adGroup': 'Ad Group',
      'channel': 'Channel',
      'tier': 'Tier',
      'brand': 'Brand',
      'advertisingChannelType': 'Advertising Channel Type',
      'device': 'Device',
      'network': 'Network',
      'labels': 'Labels',
      'week': 'Week',
      'month': 'Month',
      'dayOfWeek': 'Day of Week',
      'adNetworkType': 'Ad Network Type',
    };
    
    return dimensionIds.map(id => ({
      id,
      name: dimensionMap[id] || id,
      included: true
    }));
  }
  
  /**
   * Get requested metrics as PivotMetric objects
   */
  public getRequestedMetrics(metricIds: string[]): PivotMetric[] {
    const metricMap: { [key: string]: { name: string; format: 'number' | 'currency' | 'percent' } } = {
      'impressions': { name: 'Impressions', format: 'number' },
      'clicks': { name: 'Clicks', format: 'number' },
      'cost': { name: 'Cost', format: 'currency' },
      'conversions': { name: 'Conversions', format: 'number' },
      'conversionValue': { name: 'Revenue', format: 'currency' },
      'ctr': { name: 'CTR', format: 'percent' },
      'cpc': { name: 'CPC', format: 'currency' },
      'cpm': { name: 'CPM', format: 'currency' },
      'convRate': { name: 'Conv. Rate', format: 'percent' },
      'aov': { name: 'AOV', format: 'currency' },
      'vpc': { name: 'VPC', format: 'currency' },
      'cpa': { name: 'CPA', format: 'currency' },
      'cos': { name: 'COS', format: 'percent' },
      'roas': { name: 'ROAS', format: 'number' }
    };
    
    return metricIds.map(id => ({
      id,
      name: metricMap[id]?.name || id,
      format: metricMap[id]?.format || 'number',
      included: true
    }));
  }

  /**
   * Extract dimension values from raw data
   * Enhanced to properly handle the new dimensional data structure including labels
   */
  public extractDimensionValues(item: any, dimensionId: string, weekStartDay: 'sunday' | 'monday' = 'sunday'): string {
    // Time-based dimensions derive from item.date and bypass the direct property check
    if (dimensionId === 'week' || dimensionId === 'month' || dimensionId === 'dayOfWeek') {
      const dateStr: string = item.date || '';
      if (!dateStr) return '';

      const parts = dateStr.split('-').map(Number) as [number, number, number];
      const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));

      switch (dimensionId) {
        case 'week': {
          const dow = d.getUTCDay(); // 0 = Sun
          const startOffset = weekStartDay === 'monday'
            ? (dow === 0 ? -6 : 1 - dow)
            : -dow;
          const weekStart = new Date(d);
          weekStart.setUTCDate(d.getUTCDate() + startOffset);
          const y = weekStart.getUTCFullYear();
          const m = String(weekStart.getUTCMonth() + 1).padStart(2, '0');
          const dy = String(weekStart.getUTCDate()).padStart(2, '0');
          return `${y}-${m}-${dy}`;
        }
        case 'month':
          return dateStr.substring(0, 7); // "2025-01"
        case 'dayOfWeek': {
          const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          return days[d.getUTCDay()] || '';
        }
      }
    }

    // Handle direct property access first for better performance
    if (item[dimensionId] !== undefined) {
      return String(item[dimensionId]);
    }

    // Handle special cases for certain dimensions
    switch (dimensionId) {
      case 'date':
        return item.date || '';

      case 'campaign':
        return item.campaignName || '';

      case 'adGroup':
        return item.adGroupName || '';

      case 'client':
        return item.clientName || '';

      case 'website':
        return item.websiteName || '';

      case 'channel':
        return item.channel || item.platform || '';

      case 'brand':
           // eslint-disable-next-line no-case-declarations
           const tier = item.tier || '';
        return tier.toLowerCase().includes('brand') ? 'Brand' : 'Non-Brand';

      case 'device':
        return item.device || item.deviceCategory || '';

      case 'network':
        return item.network || item.adNetworkType || '';

      case 'labels': {
        const campaignLabels = item.labels || [];
        const reportingLabels = campaignLabels
          .filter((label: string) => label.startsWith('reporting_'))
          .map((label: string) => label.replace('reporting_', ''));
        return reportingLabels.length > 0 ? reportingLabels.join(', ') : 'No Label';
      }

      default:
        return String(item[dimensionId] || '');
    }
  }
  /**
   * Transform API data into a format suitable for the pivot table
   * Special handling for labels dimension to create separate rows for each reporting label
   */
  public transformApiData(rawData: any[], dimensionIds: string[], weekStartDay: 'sunday' | 'monday' = 'sunday'): any[] {
    if (!rawData || rawData.length === 0) {
      return [];
    }
    
    // Log sample record for debugging
    if (rawData.length > 0) {
      log.info('pivot-tables', 'Sample data point for transformation:', JSON.stringify(rawData[0], null, 2));
    }
    
    const transformedData: any[] = [];
    
    rawData.forEach(item => {
      // Check if labels dimension is included
      const hasLabelsInDimensions = dimensionIds.includes('labels');
      
      if (hasLabelsInDimensions) {
        // Extract reporting_ labels
        const campaignLabels = item.labels || [];
        const reportingLabels = campaignLabels
          .filter((label: string) => label.startsWith('reporting_'))
          .map((label: string) => label.replace('reporting_', ''));
        
        if (reportingLabels.length === 0) {
          // Create one row with "No Label"
          const result: any = { ...item };
          dimensionIds.forEach(dimId => {
            const extractedValue = this.extractDimensionValues(item, dimId, weekStartDay);
            result[dimId] = extractedValue;
          });
          transformedData.push(result);
        } else {
          // Create separate rows for each reporting label
          reportingLabels.forEach((labelValue: any) => {
            const result: any = { ...item };

            // For non-labels dimensions, extract normally
            dimensionIds.forEach(dimId => {
              if (dimId === 'labels') {
                result[dimId] = labelValue;
              } else {
                const extractedValue = this.extractDimensionValues(item, dimId, weekStartDay);
                result[dimId] = extractedValue;
              }
            });

            transformedData.push(result);
          });
        }
      } else {
        // No labels dimension, process normally
        const result: any = { ...item };

        dimensionIds.forEach(dimId => {
          const extractedValue = this.extractDimensionValues(item, dimId, weekStartDay);
          result[dimId] = extractedValue;
        });
        
        transformedData.push(result);
      }
    });
    
    log.info('pivot-tables', `Transformed ${rawData.length} original items to ${transformedData.length} pivot items`);
    return transformedData;
  }

  /**
   * Create a comparison data lookup map for easier access
   * FIXED: Modified to create separate keys for each dimension level to support hierarchy
   */
  public createComparisonMap(transformedData: any[], dimensionIds: string[]): Map<string, any> {
    const comparisonMap = new Map<string, any>();
    
    if (!transformedData || transformedData.length === 0) {
      return comparisonMap;
    }
    
    transformedData.forEach(item => {
      // For each possible dimension depth, create a separate key
      for (let level = 0; level < dimensionIds.length; level++) {
        // Get dimensions only up to this level
        const dimensionsToUse = dimensionIds.slice(0, level + 1);
        
        // Create a key based on dimension values up to this level only
        const keyParts: string[] = dimensionsToUse.map(dimId => {
          const value = item[dimId];
          return value !== undefined ? String(value) : '';
        });
        
        const key = keyParts.join('|');
        
        // If this key doesn't exist yet in the map, add it with this item
        if (!comparisonMap.has(key)) {
          // Create a new item with aggregate values
          const aggregatedItem = { ...item };
          comparisonMap.set(key, aggregatedItem);
        } else {
          // Existing key - merge the numeric values
          const existing = comparisonMap.get(key);
          
          // Sum numeric values
          Object.keys(item).forEach(prop => {
            if (typeof item[prop] === 'number') {
              existing[prop] = (existing[prop] || 0) + item[prop];
            }
          });
        }
      }
    });
    
    return comparisonMap;
  }
}