// apps/server/src/modules/reports/service.ts
import { SharedGoogleAdsService } from '../shared/data/GoogleAdsService';
import { log } from '../../utils/log';

interface GoogleAdsApiParams {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  comparisonStartDate?: string;
  comparisonEndDate?: string;
}

interface GoogleAdsMetrics {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  revenue: number;
  comparisonImpressions?: number;
  comparisonClicks?: number;
  comparisonCost?: number;
  comparisonConversions?: number;
  comparisonRevenue?: number;
}

interface GoogleAdsApiResponse {
  success: boolean;
  data?: GoogleAdsMetrics;
  error?: {
    message: string;
    status?: number;
  };
}

class GoogleAdsApiService {
  private googleAdsService: SharedGoogleAdsService;

  constructor() {
    this.googleAdsService = SharedGoogleAdsService.getInstance();
  }

  async getMarketingDashboardMetrics(params: GoogleAdsApiParams): Promise<GoogleAdsApiResponse> {
    try {
      log.info('GoogleAds Marketing Dashboard', 'Fetching data with params:', params);

      // Fetch current period data
      const currentData = await this.googleAdsService.fetchGoogleAdsData(
        {
            clientId: params.clientId,
            websiteId: params.websiteId,
            startDate: params.startDate,
            endDate: params.endDate,
            comparison: 'year',
            platform: 'google'
        },
        { aggregateByDate: false }
      );

      // Fetch comparison period data if provided
      let comparisonData: any[] = [];
      if (params.comparisonStartDate && params.comparisonEndDate) {
        comparisonData = await this.googleAdsService.fetchGoogleAdsData(
          {
              clientId: params.clientId,
              websiteId: params.websiteId,
              startDate: params.comparisonStartDate,
              endDate: params.comparisonEndDate,
              comparison: 'year',
              platform: 'google'
          },
          { aggregateByDate: false }
        );
      }

      // Aggregate current period metrics
      const currentMetrics = this.aggregateMetrics(currentData);
      const comparisonMetrics = this.aggregateMetrics(comparisonData);

      log.info('GoogleAds Marketing Dashboard', 'Current metrics:', currentMetrics);
      log.info('GoogleAds Marketing Dashboard', 'Comparison metrics:', comparisonMetrics);

      return {
        success: true,
        data: {
          impressions: currentMetrics.impressions,
          clicks: currentMetrics.clicks,
          cost: currentMetrics.cost,
          conversions: currentMetrics.conversions,
          revenue: currentMetrics.revenue,
          comparisonImpressions: comparisonMetrics.impressions,
          comparisonClicks: comparisonMetrics.clicks,
          comparisonCost: comparisonMetrics.cost,
          comparisonConversions: comparisonMetrics.conversions,
          comparisonRevenue: comparisonMetrics.revenue
        }
      };
    } catch (error: any) {
      log.error('GoogleAds Marketing Dashboard', 'Error:', error);
      return {
        success: false,
        error: {
          message: error.message || 'Failed to fetch Google Ads metrics'
        }
      };
    }
  }

  private aggregateMetrics(data: any[]): GoogleAdsMetrics {
    const metrics: GoogleAdsMetrics = {
      impressions: 0,
      clicks: 0,
      cost: 0,
      conversions: 0,
      revenue: 0
    };

    data.forEach(item => {
      metrics.impressions += item.impressions || 0;
      metrics.clicks += item.clicks || 0;
      metrics.cost += item.cost || 0;
      metrics.conversions += item.conversions || 0;
      metrics.revenue += item.conversionValue || 0;
    });

    return metrics;
  }
}

export const googleAdsApiService = new GoogleAdsApiService();