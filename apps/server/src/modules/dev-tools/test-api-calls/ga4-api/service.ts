// apps/server/src/modules/dev-tools/test-api-calls/ga4-api/service.ts
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { GoogleAuth } from 'google-auth-library';
import env from '../../../../config/env';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

interface Ga4ApiParams {
  clientId: string;
  websiteId: string;
  propertyId?: string;
  [key: string]: any;
}

interface Ga4ApiResponse {
  success: boolean;
  data: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    propertyId: string;
    parameters: any;
    timestamp: string;
  };
}

interface ExecSummaryDataPoint {
  date: string;
  ecommercePurchases: number;
  purchaseRevenue: number;
}

interface ExecutiveSummaryMetrics {
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
  comparisonTotalUsers?: number;
  comparisonEngagedSessions?: number;
  comparisonAvgSessionDuration?: number;
}

interface DailyMetric {
  date: string;
  totalUsers: number;
  engagedSessions: number;
  avgSessionDuration: number;
}

class Ga4ApiService {
  private auth: GoogleAuth;

  constructor() {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('test-api-calls', 'GA4 API not fully configured - missing OAuth2 credentials');
      this.auth = new GoogleAuth({});
    } else {
      this.auth = new GoogleAuth({
        credentials: {
          client_id: env.GA4_CLIENT_ID,
          client_secret: env.GA4_CLIENT_SECRET,
          refresh_token: env.GA4_REFRESH_TOKEN,
          type: 'authorized_user',
        },
        scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
      });
    }
  }

  async runReport(params: Ga4ApiParams): Promise<Ga4ApiResponse> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
       return {
        success: false,
        data: null,
        error: {
          message: 'GA4 API is not configured on the server. Please set GA4_CLIENT_ID, GA4_CLIENT_SECRET, and GA4_REFRESH_TOKEN environment variables.',
          status: 500
        }
      };
    }
    
    try {
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
      
      const propertyId = await this.mapWebsiteToPropertyId(params.websiteId);
      
      const { clientId, websiteId, ...ga4ApiRequestBody } = params;

      const request = {
        property: `properties/${propertyId}`,
        ...ga4ApiRequestBody,
      };

      const [response] = await analyticsDataClient.runReport(request);

      return {
        success: true,
        data: response,
        meta: {
          propertyId,
          parameters: request,
          timestamp: new Date().toISOString(),
        },
      };

    } catch (error: any) {
      log.error('test-api-calls', 'GA4 API Error:', error);
      return {
        success: false,
        data: null,
        error: {
          message: `GA4 API Error: ${error.message}`,
          status: error.code || 500,
          details: error.details,
        },
        meta: {
            propertyId: 'unknown',
            parameters: params,
            timestamp: new Date().toISOString(),
        }
      };
    }
  }

  async getOrganicRevenueData(websiteId: string, startDate?: string, endDate?: string): Promise<ExecSummaryDataPoint[]> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('test-api-calls', 'GA4 API not configured for ExecSummary organic revenue data');
      return [];
    }

    try {
      const propertyId = await this.mapWebsiteToPropertyId(websiteId);

      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const defaultStartDate = new Date();
      defaultStartDate.setDate(defaultStartDate.getDate() - 1200);

      const formattedStartDate = startDate || defaultStartDate.toISOString().split('T')[0]!;
      const formattedEndDate = endDate || yesterday.toISOString().split('T')[0]!;

      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });

      const request = {
        property: `properties/${propertyId}`,
        dateRanges: [{
          startDate: formattedStartDate,
          endDate: formattedEndDate
        }],
        dimensions: [
          { name: "date" }
        ],
        metrics: [
          { name: "purchaseRevenue" },
          { name: "ecommercePurchases" }
        ],
        dimensionFilter: {
          filter: {
            fieldName: "sessionSourceMedium",
            stringFilter: {
              matchType: "CONTAINS" as const,
              value: "organic"
            }
          }
        },
        orderBys: [{
          dimension: {
            dimensionName: "date"
          },
          desc: true
        }],
        limit: 10000
      };

      log.info('GA4ApiService', `Fetching organic revenue data for property ${propertyId} from ${formattedStartDate} to ${formattedEndDate}`);

      const [response] = await analyticsDataClient.runReport(request);

      if (!response.rows || response.rows.length === 0) {
        log.info('GA4ApiService', `No organic revenue data found for property ${propertyId}`);
        return [];
      }

      const dataPoints: ExecSummaryDataPoint[] = response.rows.map((row: any) => {
        const date = row.dimensionValues?.[0]?.value || '';
        const purchaseRevenue = parseFloat(row.metricValues?.[0]?.value || '0');
        const ecommercePurchases = parseInt(row.metricValues?.[1]?.value || '0');

        const formattedDate = date.length === 8 
          ? `${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}`
          : date;

        return {
          date: formattedDate,
          ecommercePurchases,
          purchaseRevenue
        };
      });

      log.info('GA4ApiService', `Retrieved ${dataPoints.length} organic revenue data points`);

      this.logDataGaps(dataPoints, formattedStartDate, formattedEndDate);

      return dataPoints.sort((a, b) => a.date.localeCompare(b.date));

    } catch (error: any) {
      log.error('GA4ApiService', `Error fetching organic revenue data for website ${websiteId}:`, error);
      return [];
    }
  }

  async getExecutiveSummaryData(
    websiteId: string,
    startDate: string,
    endDate: string,
    comparison: string
  ): Promise<{ metrics: ExecutiveSummaryMetrics; dailyData: DailyMetric[] }> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('test-api-calls', 'GA4 API not configured for Executive Summary data');
      return {
        metrics: {
          totalUsers: 0,
          engagedSessions: 0,
          avgSessionDuration: 0
        },
        dailyData: []
      };
    }

    try {
      const propertyId = await this.mapWebsiteToPropertyId(websiteId);
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });

      // Calculate comparison date range
      const start = new Date(startDate);
      const end = new Date(endDate);
      const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      
      let comparisonStartDate: string;
      let comparisonEndDate: string;

      switch (comparison) {
        case 'year':
          comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
          break;
        case 'month':
          comparisonStartDate = new Date(start.getFullYear(), start.getMonth() - 1, start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate()).toISOString().split('T')[0]!;
          break;
        case 'week':
          comparisonStartDate = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          break;
        case 'prev_period':
          comparisonStartDate = new Date(start.getTime() - (daysDiff + 1) * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(start.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          break;
        default:
          comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
      }

      // Fetch current period data with daily breakdown
      const currentRequest = {
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "date" }],
        metrics: [
          { name: "totalUsers" },
          { name: "engagedSessions" },
          { name: "userEngagementDuration" },
          { name: "sessions" }
        ],
        orderBys: [{
          dimension: { dimensionName: "date" },
          desc: false
        }]
      };

      const [currentResponse] = await analyticsDataClient.runReport(currentRequest);

      // Fetch comparison period data (aggregated)
      const comparisonRequest = {
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: comparisonStartDate, endDate: comparisonEndDate }],
        metrics: [
          { name: "totalUsers" },
          { name: "engagedSessions" },
          { name: "userEngagementDuration" },
          { name: "sessions" }
        ]
      };

      const [comparisonResponse] = await analyticsDataClient.runReport(comparisonRequest);

      // Process current period data
      let totalUsers = 0;
      let totalEngagedSessions = 0;
      let totalEngagementDuration = 0;
      let totalSessions = 0;
      const dailyData: DailyMetric[] = [];

      if (currentResponse.rows) {
        currentResponse.rows.forEach((row: any) => {
          const date = row.dimensionValues?.[0]?.value || '';
          const users = parseInt(row.metricValues?.[0]?.value || '0');
          const engaged = parseInt(row.metricValues?.[1]?.value || '0');
          const duration = parseFloat(row.metricValues?.[2]?.value || '0');
          const sessions = parseInt(row.metricValues?.[3]?.value || '0');

          totalUsers += users;
          totalEngagedSessions += engaged;
          totalEngagementDuration += duration;
          totalSessions += sessions;

          const formattedDate = date.length === 8 
            ? `${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}`
            : date;

          const avgDurationForDay = sessions > 0 ? duration / sessions : 0;

          dailyData.push({
            date: formattedDate,
            totalUsers: users,
            engagedSessions: engaged,
            avgSessionDuration: avgDurationForDay
          });
        });
      }

      const avgSessionDuration = totalSessions > 0 ? totalEngagementDuration / totalSessions : 0;

      // Process comparison period data
      let comparisonTotalUsers = 0;
      let comparisonEngagedSessions = 0;
      let comparisonAvgSessionDuration = 0;

      if (comparisonResponse.rows && comparisonResponse.rows.length > 0) {
        const compRow = comparisonResponse.rows[0]!;
        comparisonTotalUsers = parseInt(compRow.metricValues?.[0]?.value || '0');
        comparisonEngagedSessions = parseInt(compRow.metricValues?.[1]?.value || '0');
        const compDuration = parseFloat(compRow.metricValues?.[2]?.value || '0');
        const compSessions = parseInt(compRow.metricValues?.[3]?.value || '0');
        comparisonAvgSessionDuration = compSessions > 0 ? compDuration / compSessions : 0;
      }

      log.info('GA4ApiService', `Retrieved executive summary data for property ${propertyId}`);
      log.info('test-api-calls', `Current: Users=${totalUsers}, Sessions=${totalEngagedSessions}, AvgDuration=${avgSessionDuration.toFixed(2)}s`);
      log.info('test-api-calls', `Comparison: Users=${comparisonTotalUsers}, Sessions=${comparisonEngagedSessions}, AvgDuration=${comparisonAvgSessionDuration.toFixed(2)}s`);

      return {
        metrics: {
          totalUsers,
          engagedSessions: totalEngagedSessions,
          avgSessionDuration,
          comparisonTotalUsers,
          comparisonEngagedSessions,
          comparisonAvgSessionDuration
        },
        dailyData
      };

    } catch (error: any) {
      log.error('GA4ApiService', `Error fetching executive summary data for website ${websiteId}:`, error);
      return {
        metrics: {
          totalUsers: 0,
          engagedSessions: 0,
          avgSessionDuration: 0
        },
        dailyData: []
      };
    }
  }

  private logDataGaps(dataPoints: ExecSummaryDataPoint[], startDate: string, endDate: string): void {
    if (dataPoints.length === 0) {
      log.warn('GA4ApiService', `No data points found in entire range ${startDate} to ${endDate}`);
      return;
    }

    const availableDates = new Set(dataPoints.map(point => point.date));
    
    const sortedDates = dataPoints.map(p => p.date).sort();
    const actualStartDate = sortedDates[0];
    const actualEndDate = sortedDates[sortedDates.length - 1];

    if (!actualStartDate || !actualEndDate) {
      log.warn('GA4ApiService', 'Invalid date range in data points');
      return;
    }

    log.info('GA4ApiService', `Data coverage: ${actualStartDate} to ${actualEndDate} (${dataPoints.length} days)`);

    const expectedStartDate = new Date(startDate);
    const expectedEndDate = new Date(endDate);
    const totalExpectedDays = Math.ceil((expectedEndDate.getTime() - expectedStartDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    log.info('GA4ApiService', `Expected ${totalExpectedDays} days, got ${dataPoints.length} days (${((dataPoints.length / totalExpectedDays) * 100).toFixed(1)}% coverage)`);

    if (actualStartDate !== startDate) {
      log.warn('GA4ApiService', `Missing data from ${startDate} to ${actualStartDate}`);
    }

    if (actualEndDate !== endDate) {
      log.warn('GA4ApiService', `Missing data from ${actualEndDate} to ${endDate}`);
    }

    let gapCount = 0;
    const currentDate = new Date(actualStartDate);
    const endDateObj = new Date(actualEndDate);

    while (currentDate <= endDateObj) {
      const dateString = currentDate.toISOString().split('T')[0]!;
      if (!availableDates.has(dateString)) {
        gapCount++;
      }
      currentDate.setDate(currentDate.getDate() + 1);
    }

    if (gapCount > 0) {
      log.warn('GA4ApiService', `Found ${gapCount} missing days within the data range`);
    }
  }

  private async mapWebsiteToPropertyId(websiteId: string): Promise<string> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT ga4 as ga4_id FROM websites WHERE id = ?',
        [websiteId]
      );
      
      const ga4Id = rows[0]?.ga4_id;

      if (!ga4Id) {
        throw new Error(`No GA4 Property ID found for websiteId: ${websiteId}`);
      }

      log.info('Ga4ApiService', `Mapped websiteId ${websiteId} to GA4 Property ID ${ga4Id}`);
      return ga4Id;

    } catch (error) {
      log.error('Ga4ApiService', `Error mapping websiteId ${websiteId} to GA4 ID:`, error);
      throw error;
    }
  }








  async getMarketingDashboardData(
    websiteId: string,
    startDate: string,
    endDate: string,
    comparison: string
  ): Promise<{
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagedSessions: number;
    comparisonTotalUsers?: number;
    comparisonNewUsers?: number;
    comparisonSessions?: number;
    comparisonEngagedSessions?: number;
  }> {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('test-api-calls', 'GA4 API not configured for Marketing Dashboard data');
      return {
        totalUsers: 0,
        newUsers: 0,
        sessions: 0,
        engagedSessions: 0
      };
    }
  
    try {
      const propertyId = await this.mapWebsiteToPropertyId(websiteId);
      const analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
  
      // Calculate comparison date range
      const start = new Date(startDate);
      const end = new Date(endDate);
      const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      
      let comparisonStartDate: string;
      let comparisonEndDate: string;
  
      switch (comparison) {
        case 'year':
          comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
          break;
        case 'month':
          comparisonStartDate = new Date(start.getFullYear(), start.getMonth() - 1, start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate()).toISOString().split('T')[0]!;
          break;
        case 'week':
          comparisonStartDate = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          break;
        case 'prev_period':
          comparisonStartDate = new Date(start.getTime() - (daysDiff + 1) * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(start.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
          break;
        default:
          comparisonStartDate = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate()).toISOString().split('T')[0]!;
          comparisonEndDate = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()).toISOString().split('T')[0]!;
      }
  
      // Fetch current period data
      const currentRequest = {
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate, endDate }],
        metrics: [
          { name: "totalUsers" },
          { name: "newUsers" },
          { name: "sessions" },
          { name: "engagedSessions" }
        ]
      };
  
      const [currentResponse] = await analyticsDataClient.runReport(currentRequest);
  
      // Fetch comparison period data
      const comparisonRequest = {
        property: `properties/${propertyId}`,
        dateRanges: [{ startDate: comparisonStartDate, endDate: comparisonEndDate }],
        metrics: [
          { name: "totalUsers" },
          { name: "newUsers" },
          { name: "sessions" },
          { name: "engagedSessions" }
        ]
      };
  
      const [comparisonResponse] = await analyticsDataClient.runReport(comparisonRequest);
  
      // Process current period
      let totalUsers = 0;
      let newUsers = 0;
      let sessions = 0;
      let engagedSessions = 0;
  
      if (currentResponse.rows && currentResponse.rows.length > 0) {
        const row = currentResponse.rows[0]!;
        totalUsers = parseInt(row.metricValues?.[0]?.value || '0');
        newUsers = parseInt(row.metricValues?.[1]?.value || '0');
        sessions = parseInt(row.metricValues?.[2]?.value || '0');
        engagedSessions = parseInt(row.metricValues?.[3]?.value || '0');
      }
  
      // Process comparison period
      let comparisonTotalUsers = 0;
      let comparisonNewUsers = 0;
      let comparisonSessions = 0;
      let comparisonEngagedSessions = 0;
  
      if (comparisonResponse.rows && comparisonResponse.rows.length > 0) {
        const row = comparisonResponse.rows[0]!;
        comparisonTotalUsers = parseInt(row.metricValues?.[0]?.value || '0');
        comparisonNewUsers = parseInt(row.metricValues?.[1]?.value || '0');
        comparisonSessions = parseInt(row.metricValues?.[2]?.value || '0');
        comparisonEngagedSessions = parseInt(row.metricValues?.[3]?.value || '0');
      }
  
      log.info('GA4ApiService', `Marketing Dashboard - Current: Users=${totalUsers}, NewUsers=${newUsers}, Sessions=${sessions}, Engaged=${engagedSessions}`);
      log.info('GA4ApiService', `Marketing Dashboard - Comparison: Users=${comparisonTotalUsers}, NewUsers=${comparisonNewUsers}, Sessions=${comparisonSessions}, Engaged=${comparisonEngagedSessions}`);
  
      return {
        totalUsers,
        newUsers,
        sessions,
        engagedSessions,
        comparisonTotalUsers,
        comparisonNewUsers,
        comparisonSessions,
        comparisonEngagedSessions
      };
  
    } catch (error: any) {
      log.error('GA4ApiService', `Error fetching marketing dashboard data for website ${websiteId}:`, error);
      return {
        totalUsers: 0,
        newUsers: 0,
        sessions: 0,
        engagedSessions: 0
      };
    }
  }
  
  
  
  
  
  
  











}

export const ga4ApiService = new Ga4ApiService();