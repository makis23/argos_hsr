// apps/server/src/modules/dev-tools/meta/service.ts
import axios from 'axios';
import crypto from 'crypto';
import env from '../../../../config/env'; 
import { log } from '../../../../utils/log';

interface MetaApiParams {
  startDate: string;
  endDate: string;
  comparisonStartDate?: string;
  comparisonEndDate?: string;
}

interface DailyMetaData {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  revenue: number;
}

interface StoreMetaApiParams {
  startDate: string;
  endDate: string;
  comparisonStartDate?: string;
  comparisonEndDate?: string;
  storeFilter: string;
}

interface StoreMetaApiResponse {
  success: boolean;
  data?: {
    metrics: {
      impressions: number;
      clicks: number;
      cost: number;
      comparisonImpressions?: number;
      comparisonClicks?: number;
      comparisonCost?: number;
    };
    dailyData: Record<string, { impressions: number; clicks: number; cost: number }>;
  };
  error?: {
    message: string;
    status?: number;
  };
}

interface MetaMetrics {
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

interface MetaApiResponse {
  success: boolean;
  data?: {
    metrics: MetaMetrics;
    dailyData: Record<string, DailyMetaData>;
  };
  error?: {
    message: string;
    status?: number;
  };
}

class MetaApiService {
  private readonly accessToken: string;
  private readonly adAccountId: string;
  private readonly appSecret: string;
  private readonly baseUrl: string = 'https://graph.facebook.com/v19.0';

  constructor() {
    this.accessToken = env.META_ACCESS_TOKEN || '';
    this.adAccountId = '638515044010060';
    this.appSecret = env.META_APP_SECRET || '';

    if (!this.accessToken) log.warn('test-api-calls', 'META_ACCESS_TOKEN not configured');
    if (!this.adAccountId) log.warn('test-api-calls', 'META_AD_ACCOUNT_ID not configured');
  }

  private getAppSecretProof(): string {
    if (!this.appSecret || !this.accessToken) return '';
    return crypto.createHmac('sha256', this.appSecret).update(this.accessToken).digest('hex');
  }

  /**
   * Sums up values from the actions or action_values array.
   * Checks if the action_type matches any of our target types.
   */
  private getActionValue(actions: any[], actionTypes: string[]): number {
    if (!actions || !Array.isArray(actions)) return 0;
    
    return actions.reduce((total, action) => {
      if (actionTypes.includes(action.action_type)) {
        return total + parseFloat(action.value);
      }
      return total;
    }, 0);
  }

  private async fetchInsights(startDate: string, endDate: string, timeIncrement: number | 'all_days' = 'all_days'): Promise<any[]> {
    if (!this.accessToken || !this.adAccountId) {
      throw new Error('Meta configuration missing (Token or Ad Account ID)');
    }

    const proof = this.getAppSecretProof();
    const accountId = this.adAccountId.startsWith('act_') ? this.adAccountId : `act_${this.adAccountId}`;

    log.info('Meta API', `Fetching insights for ${accountId} from ${startDate} to ${endDate}`);

    try {
      const response = await axios.get(`${this.baseUrl}/${accountId}/insights`, {
        params: {
          access_token: this.accessToken,
          appsecret_proof: proof,
          level: 'account',
          time_range: JSON.stringify({ since: startDate, until: endDate }),
          // 'action_values' is where the revenue data lives
          fields: 'impressions,spend,inline_link_clicks,actions,action_values', 
          time_increment: timeIncrement,
          limit: 500
        }
      });

      const data = response.data.data || [];
      return data;
    } catch (error: any) {
      const msg = error.response?.data?.error?.message || error.message;
      log.error('Meta API', `Error: ${msg}`, error.response?.data);
      throw new Error(`Meta API Error: ${msg}`);
    }
  }








  /**
   * Fetch ad-level insights filtered by ad name (for store filtering)
   */
  private async fetchAdLevelInsights(startDate: string, endDate: string, timeIncrement: number | 'all_days' = 'all_days'): Promise<any[]> {
    if (!this.accessToken || !this.adAccountId) {
      throw new Error('Meta configuration missing (Token or Ad Account ID)');
    }

    const proof = this.getAppSecretProof();
    const accountId = this.adAccountId.startsWith('act_') ? this.adAccountId : `act_${this.adAccountId}`;

    log.info('Meta API', `Fetching ad-level insights for ${accountId} from ${startDate} to ${endDate}`);

    try {
      const response = await axios.get(`${this.baseUrl}/${accountId}/insights`, {
        params: {
          access_token: this.accessToken,
          appsecret_proof: proof,
          level: 'ad',
          time_range: JSON.stringify({ since: startDate, until: endDate }),
          fields: 'ad_name,impressions,spend,inline_link_clicks,date_start',
          time_increment: timeIncrement,
          limit: 1000
        }
      });

      const data = response.data.data || [];
      return data;
    } catch (error: any) {
      const msg = error.response?.data?.error?.message || error.message;
      log.error('Meta API', `Error fetching ad-level insights: ${msg}`, error.response?.data);
      throw new Error(`Meta API Error: ${msg}`);
    }
  }

  /**
   * Get analytics filtered by store name (matches ad names starting with store name)
   */
  async getStoreAnalytics(params: StoreMetaApiParams): Promise<StoreMetaApiResponse> {
    try {
      log.info('Meta Service', `Starting store analytics for: ${params.storeFilter}`);
      
      const storeNameLower = params.storeFilter.toLowerCase();
      
      // Fetch current period ad-level data with daily breakdown
      const currentAdData = await this.fetchAdLevelInsights(params.startDate, params.endDate, 1);
      
      // Fetch comparison period if provided
      let comparisonAdData: any[] = [];
      if (params.comparisonStartDate && params.comparisonEndDate) {
        comparisonAdData = await this.fetchAdLevelInsights(params.comparisonStartDate, params.comparisonEndDate, 'all_days');
      }

      // Filter and aggregate current period
      let impressions = 0;
      let clicks = 0;
      let cost = 0;
      const dailyData: Record<string, { impressions: number; clicks: number; cost: number }> = {};

      currentAdData.forEach((ad: any) => {
        const adName = (ad.ad_name || '').toLowerCase();
        // Check if ad name starts with store name
        if (adName.startsWith(storeNameLower)) {
          const adImpressions = parseInt(ad.impressions || '0');
          const adClicks = parseInt(ad.inline_link_clicks || '0');
          const adCost = parseFloat(ad.spend || '0');

          impressions += adImpressions;
          clicks += adClicks;
          cost += adCost;

          // Add to daily data
          const date = ad.date_start;
          if (date) {
            if (!dailyData[date]) {
              dailyData[date] = { impressions: 0, clicks: 0, cost: 0 };
            }
            dailyData[date]!.impressions += adImpressions;
            dailyData[date]!.clicks += adClicks;
            dailyData[date]!.cost += adCost;
          }
        }
      });

      // Filter and aggregate comparison period
      let comparisonImpressions = 0;
      let comparisonClicks = 0;
      let comparisonCost = 0;

      comparisonAdData.forEach((ad: any) => {
        const adName = (ad.ad_name || '').toLowerCase();
        if (adName.startsWith(storeNameLower)) {
          comparisonImpressions += parseInt(ad.impressions || '0');
          comparisonClicks += parseInt(ad.inline_link_clicks || '0');
          comparisonCost += parseFloat(ad.spend || '0');
        }
      });

      log.info('Meta Service', `Store "${params.storeFilter}" - Current: Impressions=${impressions}, Clicks=${clicks}, Cost=${cost}`);
      log.info('Meta Service', `Store "${params.storeFilter}" - Comparison: Impressions=${comparisonImpressions}, Clicks=${comparisonClicks}, Cost=${comparisonCost}`);

      return {
        success: true,
        data: {
          metrics: {
            impressions,
            clicks,
            cost,
            comparisonImpressions,
            comparisonClicks,
            comparisonCost
          },
          dailyData
        }
      };
    } catch (error: any) {
      log.error('Meta Service', 'Store analytics error:', error);
      return {
        success: false,
        error: {
          message: error.message || 'Failed to fetch store analytics'
        }
      };
    }
  }

























  async getAnalytics(params: MetaApiParams): Promise<MetaApiResponse> {
    try {
      log.info('Meta Service', 'Starting analytics calculation...');
      
      const currentDailyRaw = await this.fetchInsights(params.startDate, params.endDate, 1);

      let comparisonRaw: any[] = [];
      if (params.comparisonStartDate && params.comparisonEndDate) {
        comparisonRaw = await this.fetchInsights(params.comparisonStartDate, params.comparisonEndDate, 'all_days');
      }

      // 1. CONVERSIONS: Events that count as a "Conversion"
      const CONVERSION_EVENTS = [
        'purchase',
        'omni_purchase',
        'lead',
        'submit_application',
        'contact',
        'schedule',
        'subscribe',
        'donate',
        'onsite_conversion.messaging_block',
        'onsite_conversion.messaging_conversation_started_7d',
        'onsite_conversion.flow_complete',
        'mobile_app_install',
        'onsite_conversion.post_save',
        'offsite_conversion.fb_pixel_custom'
      ];

      // 2. REVENUE: Events that contain monetary value
      // "Purchases conversion value" in UI usually maps to 'omni_purchase' or 'offsite_conversion.fb_pixel_purchase' in action_values
      const REVENUE_EVENTS = [
        'purchase', 
        'omni_purchase', 
        'offsite_conversion.fb_pixel_purchase', 
        'offsite_conversion.custom'
      ];

      // --- Processing Current Data ---
      let totalImpressions = 0;
      let totalClicks = 0;
      let totalCost = 0;
      let totalConversions = 0;
      let totalRevenue = 0;
      
      const dailyData: Record<string, DailyMetaData> = {};

      currentDailyRaw.forEach((day: any) => {
        const imp = parseInt(day.impressions || '0', 10);
        const clicks = parseInt(day.inline_link_clicks || '0', 10);
        const cost = parseFloat(day.spend || '0');
        
        // Count Conversions from 'actions'
        const conversions = this.getActionValue(day.actions, CONVERSION_EVENTS);
        
        // Sum Revenue from 'action_values' (Real data only)
        const revenue = this.getActionValue(day.action_values, REVENUE_EVENTS);

        totalImpressions += imp;
        totalClicks += clicks;
        totalCost += cost;
        totalConversions += conversions;
        totalRevenue += revenue;

        const dateKey = day.date_start;
        dailyData[dateKey] = {
            impressions: imp,
            clicks: clicks,
            cost: cost,
            conversions,
            revenue
        };
      });

      // --- Processing Comparison Data ---
      const comparisonRow = comparisonRaw[0] || {};
      const comparisonImpressions = parseInt(comparisonRow.impressions || '0', 10);
      const comparisonClicks = parseInt(comparisonRow.inline_link_clicks || '0', 10);
      const comparisonCost = parseFloat(comparisonRow.spend || '0');
      const comparisonConversions = this.getActionValue(comparisonRow.actions, CONVERSION_EVENTS);
      const comparisonRevenue = this.getActionValue(comparisonRow.action_values, REVENUE_EVENTS);

      const result = {
        success: true,
        data: {
          metrics: {
            impressions: totalImpressions,
            clicks: totalClicks,
            cost: totalCost,
            conversions: totalConversions,
            revenue: totalRevenue,
            comparisonImpressions,
            comparisonClicks,
            comparisonCost,
            comparisonConversions,
            comparisonRevenue
          },
          dailyData
        }
      };

      log.info('Meta Service', 'Final Metrics:', JSON.stringify(result.data?.metrics));
      return result;

    } catch (error: any) {
      log.error('Meta Service', 'Failed:', error);
      return {
        success: false,
        error: {
          message: error.message || 'Failed to fetch Meta analytics'
        }
      };
    }
  }






}

export const metaApiService = new MetaApiService();