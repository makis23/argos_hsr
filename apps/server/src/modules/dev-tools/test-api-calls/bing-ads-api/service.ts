// apps/server/src/modules/dev-tools/test-api-calls/bing-ads-api/service.ts

import { BingAdsApiService as CoreBingAdsApiService } from '../../bing-ads-api/service';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { log } from '../../../../utils/log';

export class BingAdsTestApiService {
  private bingAdsService: CoreBingAdsApiService;

  constructor() {
    this.bingAdsService = new CoreBingAdsApiService();
  }

  /**
   * Execute dynamic query with custom metrics and dimensions
   */
  async executeQuery(
    clientId: string,
    websiteId: string,
    startDate: string,
    endDate: string,
    metrics: string[],
    dimensions: string[]
  ): Promise<any> {
    try {
      log.info('BingAdsTestApi', `Executing query for clientId: ${clientId}, websiteId: ${websiteId}`);
      log.info('BingAdsTestApi', `Metrics: ${metrics.join(', ')}`);
      log.info('BingAdsTestApi', `Dimensions: ${dimensions.join(', ')}`);

      const accountsQuery = `
        SELECT
          m.id as accountId,
          m.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM bing_accounts m
        JOIN websites s ON m.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ? AND c.id = ?
        AND m.start_date IS NOT NULL'
      `;

      const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery, [websiteId, clientId]);

      if (!accounts || accounts.length === 0) {
        return {
          success: false,
          error: 'No Microsoft Ads accounts found for the selected client and website'
        };
      }

      log.info('BingAdsTestApi', `Found ${accounts.length} Microsoft Ads accounts`);

      const allResults = [];
      for (const account of accounts) {
        const accountId = String(account.accountId);
        log.info('BingAdsTestApi', `Fetching data for account ${accountId}`);
        
        const result = await this.bingAdsService.getPerformanceReport(
          accountId, 
          startDate, 
          endDate, 
          metrics, 
          dimensions
        );
        
        if (result.success && result.data) {
          allResults.push({
            accountId,
            websiteName: account.websiteName,
            data: result.data
          });
        }
      }

      return {
        success: true,
        data: allResults,
        meta: {
          accountsCount: accounts.length,
          clientId,
          websiteId,
          startDate,
          endDate,
          metrics,
          dimensions
        }
      };
    } catch (error) {
      log.error('BingAdsTestApi', 'Error executing query:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }

  /**
   * Get campaign performance using client and website IDs (Legacy - kept for compatibility)
   */
  async getCampaignPerformanceByWebsite(
    clientId: string,
    websiteId: string,
    startDate: string,
    endDate: string
  ): Promise<any> {
    try {
      log.info('BingAdsTestApi', `Fetching campaign performance for clientId: ${clientId}, websiteId: ${websiteId}`);

      const accountsQuery = `
        SELECT
          m.id as accountId,
          m.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM bing_accounts m
        JOIN websites s ON m.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ? AND c.id = ?
        AND m.start_date IS NOT NULL
     '
      `;

      const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery, [websiteId, clientId]);

      if (!accounts || accounts.length === 0) {
        return {
          success: false,
          error: 'No Microsoft Ads accounts found for the selected client and website'
        };
      }

      log.info('BingAdsTestApi', `Found ${accounts.length} Microsoft Ads accounts`);

      const allResults = [];
      for (const account of accounts) {
        const accountId = String(account.accountId);
        log.info('BingAdsTestApi', `Fetching data for account ${accountId}`);
        
        const result = await this.bingAdsService.getCampaignPerformance(accountId, startDate, endDate);
        
        if (result.success && result.data) {
          allResults.push({
            accountId,
            websiteName: account.websiteName,
            data: result.data
          });
        }
      }

      return {
        success: true,
        data: allResults,
        meta: {
          accountsCount: accounts.length,
          clientId,
          websiteId,
          startDate,
          endDate
        }
      };
    } catch (error) {
      log.error('BingAdsTestApi', 'Error fetching campaign performance by website:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }

  /**
   * Get geographic performance data (Legacy - kept for compatibility)
   */
  async getGeographicPerformance(
    clientId: string,
    websiteId: string,
    startDate: string,
    endDate: string,
    geoType: 'city' | 'state' | 'metro'
  ): Promise<any> {
    try {
      log.info('BingAdsTestApi', `Fetching geographic performance (${geoType}) for clientId: ${clientId}, websiteId: ${websiteId}`);
  
      const accountsQuery = `
        SELECT
          m.id as accountId,
          m.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM bing_accounts m
        JOIN websites s ON m.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ? AND c.id = ?
        AND m.start_date IS NOT NULL
         '
      `;
  
      const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery, [websiteId, clientId]);
  
      if (!accounts || accounts.length === 0) {
        return {
          success: false,
          error: 'No Microsoft Ads accounts found for the selected client and website'
        };
      }
  
      log.info('BingAdsTestApi', `Found ${accounts.length} Microsoft Ads accounts`);
  
      const allResults = [];
      for (const account of accounts) {
        const accountId = String(account.accountId);
        log.info('BingAdsTestApi', `Fetching geographic data for account ${accountId}`);
        
        const result = await this.bingAdsService.getGeographicPerformance(accountId, startDate, endDate, geoType);
        
        if (result.success && result.data) {
          allResults.push({
            accountId,
            websiteName: account.websiteName,
            data: result.data
          });
        }
      }
  
      return {
        success: true,
        data: allResults,
        meta: {
          accountsCount: accounts.length,
          clientId,
          websiteId,
          startDate,
          endDate,
          geoType
        }
      };
    } catch (error) {
      log.error('BingAdsTestApi', 'Error fetching geographic performance:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
  
  /**
   * Get campaign types (Legacy - kept for compatibility)
   */
  async getCampaignTypes(
    clientId: string,
    websiteId: string,
    startDate: string,
    endDate: string
  ): Promise<any> {
    try {
      log.info('BingAdsTestApi', `Fetching campaign types for clientId: ${clientId}, websiteId: ${websiteId}`);
  
      const accountsQuery = `
        SELECT
          m.id as accountId,
          m.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM bing_accounts m
        JOIN websites s ON m.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ? AND c.id = ?
        AND m.start_date IS NOT NULL
         '
      `;
  
      const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery, [websiteId, clientId]);
  
      if (!accounts || accounts.length === 0) {
        return {
          success: false,
          error: 'No Microsoft Ads accounts found for the selected client and website'
        };
      }
  
      log.info('BingAdsTestApi', `Found ${accounts.length} Microsoft Ads accounts`);
  
      const allResults = [];
      for (const account of accounts) {
        const accountId = String(account.accountId);
        log.info('BingAdsTestApi', `Fetching campaign types for account ${accountId}`);
        
        const result = await this.bingAdsService.getCampaignTypes(accountId, startDate, endDate);
        
        if (result.success && result.data) {
          allResults.push({
            accountId,
            websiteName: account.websiteName,
            data: result.data
          });
        }
      }
  
      return {
        success: true,
        data: allResults,
        meta: {
          accountsCount: accounts.length,
          clientId,
          websiteId,
          startDate,
          endDate
        }
      };
    } catch (error) {
      log.error('BingAdsTestApi', 'Error fetching campaign types:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
  
  /**
   * Get product performance data (Legacy - kept for compatibility)
   */
  async getProductPerformance(
    clientId: string,
    websiteId: string,
    startDate: string,
    endDate: string
  ): Promise<any> {
    try {
      log.info('BingAdsTestApi', `Fetching product performance for clientId: ${clientId}, websiteId: ${websiteId}`);
  
      const accountsQuery = `
        SELECT
          m.id as accountId,
          m.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM bing_accounts m
        JOIN websites s ON m.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ? AND c.id = ?
        AND m.start_date IS NOT NULL
         '
      `;
  
      const [accounts] = await argosPool.query<RowDataPacket[]>(accountsQuery, [websiteId, clientId]);
  
      if (!accounts || accounts.length === 0) {
        return {
          success: false,
          error: 'No Microsoft Ads accounts found for the selected client and website'
        };
      }
  
      log.info('BingAdsTestApi', `Found ${accounts.length} Microsoft Ads accounts`);
  
      const allResults = [];
      for (const account of accounts) {
        const accountId = String(account.accountId);
        log.info('BingAdsTestApi', `Fetching product performance for account ${accountId}`);
        
        const result = await this.bingAdsService.getProductPerformance(accountId, startDate, endDate);
        
        if (result.success && result.data) {
          allResults.push({
            accountId,
            websiteName: account.websiteName,
            data: result.data
          });
        }
      }
  
      return {
        success: true,
        data: allResults,
        meta: {
          accountsCount: accounts.length,
          clientId,
          websiteId,
          startDate,
          endDate
        }
      };
    } catch (error) {
      log.error('BingAdsTestApi', 'Error fetching product performance:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
}