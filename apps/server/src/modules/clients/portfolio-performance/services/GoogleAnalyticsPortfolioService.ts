// apps/server/src/modules/clients/portfolio-performance/services/GoogleAnalyticsPortfolioService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { PortfolioDataPoint, SourceMediumFilter } from '@argos/types';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { GoogleAuth } from 'google-auth-library';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface PerformanceData {
  sessions: number;
  transactions: number;
  revenue: number;
  engagedSessions: number;
}

export class GoogleAnalyticsPortfolioService {
  private auth: GoogleAuth;
  private analyticsDataClient: BetaAnalyticsDataClient;

  constructor() {
    if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
      log.warn('portfolio-performance', 'GA4 API not fully configured - missing OAuth2 credentials');
      this.auth = new GoogleAuth({});
      this.analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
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
      this.analyticsDataClient = new BetaAnalyticsDataClient({ auth: this.auth });
    }
  }

  /**
   * Helper to prevent massive percentage spikes from near-zero values.
   * Treats any value with absolute value < 0.01 as 0.
   */
  private normalizeValue(value: number): number {
    return Math.abs(value) < 0.01 ? 0 : value;
  }

  /**
   * Get Google Analytics performance data by client (aggregating website data)
   */
  async getClientPerformance(
    metric: string,
    calculation: 'percentChange' | 'totalDifference',
    startDate: string,
    endDate: string,
    compStartDate: string,
    compEndDate: string,
    sourceMediumFilter?: SourceMediumFilter
  ): Promise<PortfolioDataPoint[]> {
    try {
      const clients = await this.getClients();
      const performanceData: PortfolioDataPoint[] = [];

      for (const client of clients) {
        const clientWebsites = await this.getClientWebsites(client.id);
        if (!clientWebsites || clientWebsites.length === 0) {
          continue;
        }

        let rawClientCurrentValue = 0;
        let rawClientComparisonValue = 0;

        for (const website of clientWebsites) {
          try {
            const propertyId = await this.getGA4PropertyId(website.id);
            if (!propertyId) {
              continue;
            }

            // Fetch current period data
            const currentData = await this.fetchGA4Data(
              propertyId,
              startDate,
              endDate,
              sourceMediumFilter
            );

            // Fetch comparison period data
            const comparisonData = await this.fetchGA4Data(
              propertyId,
              compStartDate,
              compEndDate,
              sourceMediumFilter
            );

            // Aggregate the metric values
            rawClientCurrentValue += this.getMetricValue(currentData, metric);
            rawClientComparisonValue += this.getMetricValue(comparisonData, metric);

          } catch (websiteError) {
            log.error('portfolio-performance', `Error processing website ${website.name} (ID: ${website.id}) for client ${client.name}:`, websiteError);
            continue;
          }
        }

        // Normalize values to handle near-zero fractions
        const clientCurrentValue = this.normalizeValue(rawClientCurrentValue);
        const clientComparisonValue = this.normalizeValue(rawClientComparisonValue);

        // Calculate the final value based on calculation type
        let finalValue: number | null = null;
        let status: 'no_previous_data' | null = null;

        if (clientComparisonValue === 0) {
           // Case: No previous data (comparison is 0 or near 0)
           status = 'no_previous_data';
           
           if (clientCurrentValue > 0) {
              finalValue = 100; // Capped growth for visualization (percent)
           } else {
              finalValue = 0;   // 0 vs 0 is 0 change
           }
        } else {
           // Normal calculation
           if (calculation === 'percentChange') {
              finalValue = ((clientCurrentValue - clientComparisonValue) / clientComparisonValue) * 100;
           } else {
              finalValue = clientCurrentValue - clientComparisonValue;
           }
        }

        performanceData.push({
          name: client.name,
          value: finalValue,
          status: status,
          // We pass raw normalized values for the table
          currentValue: clientCurrentValue,
          comparisonValue: clientComparisonValue
        } as any);
      }

      // SORTING: Yellow bars (no_previous_data) at bottom
      return performanceData.sort((a, b) => {
        const aIsNoPrev = a.status === 'no_previous_data';
        const bIsNoPrev = b.status === 'no_previous_data';

        if (aIsNoPrev && !bIsNoPrev) return 1;
        if (!aIsNoPrev && bIsNoPrev) return -1;

        const valueA = a.value !== null ? a.value : 0;
        const valueB = b.value !== null ? b.value : 0;
        return valueB - valueA;
      });

    } catch (error) {
      log.error('portfolio-performance', 'Error fetching client Google Analytics performance:', error);
      return [];
    }
  }

  /**
   * Get Google Analytics performance data by website
   */
  async getWebsitePerformance(
    metric: string,
    calculation: 'percentChange' | 'totalDifference',
    startDate: string,
    endDate: string,
    compStartDate: string,
    compEndDate: string,
    sourceMediumFilter?: SourceMediumFilter
  ): Promise<PortfolioDataPoint[]> {
    try {
      const websites = await this.getWebsites();
      const performanceData: PortfolioDataPoint[] = [];

      for (const website of websites) {
        try {
          const propertyId = await this.getGA4PropertyId(website.id);
          if (!propertyId) {
            continue;
          }

          // Fetch current period data
          const currentData = await this.fetchGA4Data(
            propertyId,
            startDate,
            endDate,
            sourceMediumFilter
          );

          // Fetch comparison period data
          const comparisonData = await this.fetchGA4Data(
            propertyId,
            compStartDate,
            compEndDate,
            sourceMediumFilter
          );

          const rawCurrentValue = this.getMetricValue(currentData, metric);
          const rawComparisonValue = this.getMetricValue(comparisonData, metric);

          // Normalize values
          const currentValue = this.normalizeValue(rawCurrentValue);
          const comparisonValue = this.normalizeValue(rawComparisonValue);

          // Calculate the final value based on calculation type
          let finalValue: number | null = null;
          let status: 'no_previous_data' | null = null;

          if (comparisonValue === 0) {
             // Case: No previous data
             status = 'no_previous_data';

             if (currentValue > 0) {
                finalValue = 100;
             } else {
                finalValue = 0;
             }
          } else {
             // Normal calculation
             if (calculation === 'percentChange') {
                finalValue = ((currentValue - comparisonValue) / comparisonValue) * 100;
             } else {
                finalValue = currentValue - comparisonValue;
             }
          }

          performanceData.push({
            name: website.name,
            value: finalValue,
            status: status,
            // We pass raw normalized values for the table
            currentValue: currentValue,
            comparisonValue: comparisonValue
          } as any);

        } catch (websiteError) {
          log.error('portfolio-performance', `Error processing website ${website.name}:`, websiteError);
          continue;
        }
      }

      // SORTING: Yellow bars at bottom
      return performanceData.sort((a, b) => {
        const aIsNoPrev = a.status === 'no_previous_data';
        const bIsNoPrev = b.status === 'no_previous_data';

        if (aIsNoPrev && !bIsNoPrev) return 1;
        if (!aIsNoPrev && bIsNoPrev) return -1;

        const valueA = a.value !== null ? a.value : 0;
        const valueB = b.value !== null ? b.value : 0;
        return valueB - valueA;
      });

    } catch (error) {
      log.error('portfolio-performance', 'Error fetching website Google Analytics performance:', error);
      return [];
    }
  }

  /**
   * Fetch GA4 data using the Data API
   */
  private async fetchGA4Data(
    propertyId: string,
    startDate: string,
    endDate: string,
    sourceMediumFilter?: SourceMediumFilter
  ): Promise<PerformanceData> {
    try {
      const request: any = {
        property: `properties/${propertyId}`,
        dateRanges: [{
          startDate,
          endDate
        }],
        metrics: [
          { name: 'sessions' },
          { name: 'ecommercePurchases' },
          { name: 'purchaseRevenue' },
          { name: 'engagedSessions' }
        ]
      };

      if (sourceMediumFilter?.value) {
        const stringFilter = {
          filter: {
            fieldName: 'sessionSourceMedium',
            stringFilter: {
              matchType: 'CONTAINS',
              value: sourceMediumFilter.value,
              caseSensitive: false
            }
          }
        };
        request.dimensionFilter = sourceMediumFilter.type === 'doesNotContain'
          ? { notExpression: stringFilter }
          : stringFilter;
      }

      const [response] = await this.analyticsDataClient.runReport(request);

      if (!response.rows || response.rows.length === 0) {
        return { sessions: 0, transactions: 0, revenue: 0, engagedSessions: 0 };
      }

      const row = response.rows[0]!;
      const sessions = parseFloat(row.metricValues?.[0]?.value || '0');
      const transactions = parseFloat(row.metricValues?.[1]?.value || '0');
      const revenue = parseFloat(row.metricValues?.[2]?.value || '0');
      const engagedSessions = parseFloat(row.metricValues?.[3]?.value || '0');

      return { sessions, transactions, revenue, engagedSessions };

    } catch (error: any) {
      if (error.message && (error.message.includes('not found') || error.message.includes('PERMISSION_DENIED') || error.code === 404)) {
        return { sessions: 0, transactions: 0, revenue: 0, engagedSessions: 0 };
      }
      log.error('portfolio-performance', `Error fetching GA4 data for property ${propertyId}:`, error);
      throw error;
    }
  }

  /**
   * Extract the specific metric value from performance data
   */
  private getMetricValue(data: PerformanceData, metric: string): number {
    switch (metric) {
      case 'sessions':
        return data.sessions;
      case 'transactions':
      case 'ecommercePurchases': 
        return data.transactions;
      case 'revenue':
        return data.revenue;
      case 'engagedSessions': 
        return data.engagedSessions;
      default:
        log.warn('portfolio-performance', `Unknown metric requested: ${metric}`);
        return 0;
    }
  }

  private async getGA4PropertyId(websiteId: string): Promise<string | null> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT ga4 FROM websites WHERE id = ?',
        [websiteId]
      );

      if (!rows.length || !rows[0]!.ga4) {
        return null;
      }

      const propertyId = String(rows[0]!.ga4);
      if (/^\d+$/.test(propertyId)) {
        return propertyId;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  private async getClients(): Promise<{ id: string; name: string }[]> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id, name FROM clients WHERE status = 'Active' ORDER BY name`
    );
    return rows.map(row => ({ id: String(row.id), name: String(row.name) }));
  }

  private async getWebsites(): Promise<{ id: string; name: string; client_id: string }[]> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id, name, client_id FROM websites WHERE ads_start IS NOT NULL AND ads_end IS NULL ORDER BY name`
    );
    return rows.map(row => ({
      id: String(row.id),
      name: String(row.name),
      client_id: String(row.client_id)
    }));
  }

  private async getClientWebsites(clientId: string): Promise<{ id: string; name: string }[]> {
    const [rows] = await argosPool.query<RowDataPacket[]>(
      `SELECT id, name FROM websites WHERE client_id = ? AND ads_start IS NOT NULL AND ads_end IS NULL ORDER BY name`,
      [clientId]
    );
    return rows.map(row => ({ id: String(row.id), name: String(row.name) }));
  }
}

export const googleAnalyticsPortfolioService = new GoogleAnalyticsPortfolioService();