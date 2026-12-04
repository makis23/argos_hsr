// apps/server/src/modules/sem/routes/SemDiagnosticsService.ts

import { Pool } from 'mysql2/promise';

export class SemDiagnosticsService {
  constructor(private pool: Pool) {}

  /**
   * Process waterfall components for diagnostics
   */
  public processWaterfallComponents(data: any[]): any {
    if (!data || data.length === 0) {
      return {
        current: [],
        comparison: [],
        combined: []
      };
    }

    const currentData = data.filter(row => row.Period === 'current');
    const comparisonData = data.filter(row => row.Period === 'comparison');

    return {
      current: currentData,
      comparison: comparisonData,
      combined: data
    };
  }

 /**
   * Filter waterfall data by labels (replaces filterByTiers)
   */
 public filterByLabels(data: any[], selectedLabels: string[]): any[] {
  if (!selectedLabels || selectedLabels.length === 0) {
    return data;
  }

  return data.filter(row => {
    if (!row.labels || !Array.isArray(row.labels)) {
      return false;
    }

    // Extract reporting_ labels from this campaign
    const campaignReportingLabels = row.labels
      .filter((label: string) => label.startsWith('reporting_'))
      .map((label: string) => label.replace('reporting_', ''));

    // Check if any of the campaign's reporting labels match the selected labels
    return campaignReportingLabels.some((label: string) => 
      selectedLabels.includes(label)
    );
  });
}

/**
 * Get distinct labels from waterfall data
 */
public getDistinctLabels(data: any[]): string[] {
  if (!data || data.length === 0) {
    return [];
  }

  const uniqueLabels = new Set<string>();
  
  data.forEach(item => {
    if (item.labels && Array.isArray(item.labels)) {
      item.labels.forEach((label: string) => {
        // Only include labels that start with 'reporting_'
        if (label.startsWith('reporting_')) {
          const processedLabel = label.replace('reporting_', '');
          uniqueLabels.add(processedLabel);
        }
      });
    }
  });

  return Array.from(uniqueLabels).sort();
}

/**
 * Get distinct ad types from waterfall data
 */
public getDistinctAdTypes(data: any[]): string[] {
  if (!data || data.length === 0) {
    return [];
  }

  const uniqueAdTypes = new Set<string>();
  
  data.forEach(item => {
    if (item.adType) {
      uniqueAdTypes.add(item.adType);
    }
  });

  return Array.from(uniqueAdTypes).sort();
}

  /**
   * Calculate waterfall metrics
   */
  public calculateWaterfallMetrics(data: any[]): any {
    if (!data || data.length === 0) {
      return {
        totalRevenue: 0,
        totalCost: 0,
        totalClicks: 0,
        totalConversions: 0,
        averageCOS: 0,
        averageConversionRate: 0
      };
    }

    const totals = data.reduce((acc, row) => {
      acc.revenue += Number(row.conversionValue || 0);
      acc.cost += Number(row.cost || 0);
      acc.clicks += Number(row.clicks || 0);
      acc.conversions += Number(row.conversions || 0);
      return acc;
    }, {
      revenue: 0,
      cost: 0,
      clicks: 0,
      conversions: 0
    });

    return {
      totalRevenue: totals.revenue,
      totalCost: totals.cost,
      totalClicks: totals.clicks,
      totalConversions: totals.conversions,
      averageCOS: totals.revenue > 0 ? totals.cost / totals.revenue : 0,
      averageConversionRate: totals.clicks > 0 ? totals.conversions / totals.clicks : 0
    };
  }
}