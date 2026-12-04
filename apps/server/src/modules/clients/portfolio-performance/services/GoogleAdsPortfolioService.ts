// apps/server/src/modules/clients/portfolio-performance/services/GoogleAdsPortfolioService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { PortfolioDataPoint } from '@argos/types';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

export class GoogleAdsPortfolioService {

  /**
   * Helper to prevent massive percentage spikes from near-zero values.
   * Treats any value with absolute value < 0.01 as 0.
   */
  private normalizeValue(value: number): number {
    return Math.abs(value) < 0.01 ? 0 : value;
  }

  /**
   * Get Google Ads performance data by client
   */
  async getClientPerformance(
    metric: string,
    calculation: string,
    startDate: string,
    endDate: string,
    compStartDate: string,
    compEndDate: string
  ): Promise<PortfolioDataPoint[]> {
    try {
      const clients = await this.getClients();
      
      const googleAdsAuth = GoogleAdsAuth.getInstance();
      await googleAdsAuth.refreshClient();
      
      const performanceData: PortfolioDataPoint[] = [];
      
      for (const client of clients) {
        try {
          const clientWebsites = await this.getClientWebsites(client.id);
          
          if (clientWebsites.length === 0) continue;
          
          let rawCurrentValue = 0;
          let rawComparisonValue = 0;
          let hasAccounts = false;
          const accountIds: string[] = [];

          for (const website of clientWebsites) {
            const [accountRows] = await argosPool.query<RowDataPacket[]>(
              `SELECT id as account_id FROM google_accounts WHERE site_id = ?`,
              [website.id]
            );

            if (accountRows.length === 0) continue;
            hasAccounts = true;

            for (const account of accountRows) {
              try {
                if (!account.account_id) {
                  log.warn('portfolio-performance', `Skipping account with no ID for website ${website.name}`);
                  continue;
                }
                const accountId = account.account_id.toString().replace(/-/g, '');
                accountIds.push(accountId);

                const currentQuery = this.buildGoogleAdsQuery(metric, startDate, endDate);
                const currentData = await googleAdsAuth.queryGoogleAds(
                  currentQuery,
                  accountId,
                  env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                  env.GOOGLE_ADS_REFRESH_TOKEN
                );

                const comparisonQuery = this.buildGoogleAdsQuery(metric, compStartDate, compEndDate);
                const comparisonData = await googleAdsAuth.queryGoogleAds(
                  comparisonQuery,
                  accountId,
                  env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                  env.GOOGLE_ADS_REFRESH_TOKEN
                );

                rawCurrentValue += this.sumGoogleAdsMetric(currentData, metric);
                rawComparisonValue += this.sumGoogleAdsMetric(comparisonData, metric);
              } catch (error) {
                log.error('portfolio-performance', `Error processing account ${account.account_id} for client ${client.name}:`, error);
                continue;
              }
            }
          }

          if (!hasAccounts) continue;

          // Normalize values (treat near-zero as zero)
          const currentValue = this.normalizeValue(rawCurrentValue);
          const comparisonValue = this.normalizeValue(rawComparisonValue);

          let value = 0;
          let status: 'no_previous_data' | null = null;
          let color = '';

          // Logic: Handle 0 Comparison Value
          if (comparisonValue === 0) {
             status = 'no_previous_data';
             color = '#EAB308'; // Yellow for no previous data

             // If we have current data > 0, we can show 100%. If current is also 0, value is 0.
             value = currentValue > 0 ? 100 : 0;
          } else {
             // Normal calculation
             if (calculation === 'percentChange') {
                value = ((currentValue - comparisonValue) / comparisonValue) * 100;
             } else {
                value = currentValue - comparisonValue;
             }

             // Determine color for normal data
             color = value > 0 ? '#4CAF50' : '#E91E63';
             if (value === 0) {
               color = '#808080';
             }
          }

          performanceData.push({
            name: client.name,
            value,
            color,
            status,
            currentValue,
            comparisonValue,
            accountIds
          } as any);
        } catch (error) {
          log.error('portfolio-performance', `Error processing client ${client.name}:`, error);
          continue;
        }
      }
      
      // Sorting: Yellow bars (status = 'no_previous_data') go to BOTTOM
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
      log.error('portfolio-performance', 'Error fetching client Google Ads performance:', error);
      return [];
    }
  }
  
  /**
   * Get Google Ads performance data by website
   */
  async getWebsitePerformance(
    metric: string,
    calculation: string,
    startDate: string,
    endDate: string,
    compStartDate: string,
    compEndDate: string
  ): Promise<PortfolioDataPoint[]> {
    try {
      const websites = await this.getWebsites();
      
      const googleAdsAuth = GoogleAdsAuth.getInstance();
      await googleAdsAuth.refreshClient();
      
      const performanceData: PortfolioDataPoint[] = [];
      
      for (const website of websites) {
        try {
          const [accountRows] = await argosPool.query<RowDataPacket[]>(
            `SELECT id as account_id FROM google_accounts WHERE site_id = ?`,
            [website.id]
          );
          
          if (accountRows.length === 0) continue;
          
          let rawCurrentValue = 0;
          let rawComparisonValue = 0;
          const accountIds: string[] = [];

          for (const account of accountRows) {
            try {
              if (!account.account_id) {
                log.warn('portfolio-performance', `Skipping account with no ID for website ${website.name}`);
                continue;
              }
              const accountId = account.account_id.toString().replace(/-/g, '');
              accountIds.push(accountId);

              const currentQuery = this.buildGoogleAdsQuery(metric, startDate, endDate);
              const currentData = await googleAdsAuth.queryGoogleAds(
                currentQuery,
                accountId,
                env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                env.GOOGLE_ADS_REFRESH_TOKEN
              );

              const comparisonQuery = this.buildGoogleAdsQuery(metric, compStartDate, compEndDate);
              const comparisonData = await googleAdsAuth.queryGoogleAds(
                comparisonQuery,
                accountId,
                env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                env.GOOGLE_ADS_REFRESH_TOKEN
              );

              rawCurrentValue += this.sumGoogleAdsMetric(currentData, metric);
              rawComparisonValue += this.sumGoogleAdsMetric(comparisonData, metric);
            } catch (error) {
              log.error('portfolio-performance', `Error processing account ${account.account_id} for website ${website.name}:`, error);
              continue;
            }
          }

          // Normalize
          const currentValue = this.normalizeValue(rawCurrentValue);
          const comparisonValue = this.normalizeValue(rawComparisonValue);

          let value = 0;
          let status: 'no_previous_data' | null = null;
          let color = '';

          // Logic: Handle 0 Comparison Value
          if (comparisonValue === 0) {
             status = 'no_previous_data';
             color = '#EAB308'; // Yellow

             value = currentValue > 0 ? 100 : 0;
          } else {
             // Normal calculation
             if (calculation === 'percentChange') {
                value = ((currentValue - comparisonValue) / comparisonValue) * 100;
             } else {
                value = currentValue - comparisonValue;
             }

             color = value > 0 ? '#4CAF50' : '#E91E63';
             if (value === 0) {
               color = '#808080';
             }
          }

          performanceData.push({
            name: website.name,
            value,
            color,
            status,
            currentValue,
            comparisonValue,
            accountIds
          } as any);
        } catch (error) {
          log.error('portfolio-performance', `Error processing website ${website.name}:`, error);
          continue;
        }
      }
      
      // Sorting: Yellow bars (status = 'no_previous_data') go to BOTTOM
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
      log.error('portfolio-performance', 'Error fetching website Google Ads performance:', error);
      return [];
    }
  }
  
  /**
   * Get all active clients
   */
  private async getClients(): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT id, name FROM clients WHERE status = 'Active' ORDER BY name`
      );
      
      return rows.map(row => ({
        id: row.id.toString(),
        name: row.name
      }));
    } catch (error) {
      log.error('portfolio-performance', 'Error fetching clients for portfolio performance:', error);
      throw error;
    }
  }

  /**
   * Get all active websites
   */
  private async getWebsites(): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT id, name, client_id FROM websites WHERE ads_start IS NOT NULL AND ads_end IS NULL ORDER BY name`
      );
      
      return rows.map(row => ({
        id: row.id ? row.id.toString() : null,
        name: row.name,
        client_id: row.client_id
      }));
    } catch (error) {
      log.error('portfolio-performance', 'Error fetching websites for portfolio performance:', error);
      throw error;
    }
  }

  /**
   * Get websites for a specific client
   */
  private async getClientWebsites(clientId: string): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(
        `SELECT id, name FROM websites WHERE client_id = ? AND ads_start IS NOT NULL AND ads_end IS NULL ORDER BY name`,
        [clientId]
      );
      
      return rows.map(row => ({
        id: row.id.toString(),
        name: row.name
      }));
    } catch (error) {
      log.error('portfolio-performance', 'Error fetching client websites:', error);
      throw error;
    }
  }
  
  /**
   * Build Google Ads query based on metric
   */
  private buildGoogleAdsQuery(metric: string, startDate: string, endDate: string): string {
    const metricMap: Record<string, string> = {
      'impressions': 'metrics.impressions',
      'clicks': 'metrics.clicks',
      'conversions': 'metrics.conversions',
      'convValue': 'metrics.conversions_value'
    };
    
    const gaqlMetric = metricMap[metric] || 'metrics.impressions';
    
    return `
      SELECT ${gaqlMetric}
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `;
  }
  
  /**
   * Sum Google Ads metric from API response
   */
  private sumGoogleAdsMetric(data: any[], metric: string): number {
    const responseFieldMap: Record<string, string[]> = {
      'impressions': ['metrics', 'impressions'],
      'clicks': ['metrics', 'clicks'],
      'conversions': ['metrics', 'conversions'],
      'convValue': ['metrics', 'conversions_value']
    };
    
    const fields = responseFieldMap[metric] || ['metrics', 'impressions'];
    
    return data.reduce((sum, item) => {
      let value = item;
      for (const field of fields) {
        value = value?.[field];
        if (value === undefined) break;
      }
      
      if (value === undefined) return sum;
      
      const numValue = Number(value);
      return sum + numValue;
    }, 0);
  }
}

export const googleAdsPortfolioService = new GoogleAdsPortfolioService();