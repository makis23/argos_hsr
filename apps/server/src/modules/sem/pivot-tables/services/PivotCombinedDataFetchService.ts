// apps/server/src/modules/sem/pivot-tables/services/PivotCombinedDataFetchService.ts
import { AdPlatformFilters, AdMetrics } from '@argos/types';
import { googleAdsApiService } from '../../../../services/googleAdsService';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { BingAdsApiService } from '../../../dev-tools/bing-ads-api/service';
import { DimensionUtils } from './DimensionUtils';
import { log } from '../../../../utils/log';

/**
 * Service responsible for fetching and combining data from multiple ad platforms
 */
export class PivotCombinedDataFetchService {
  private readonly bingAdsService = new BingAdsApiService();
  private readonly dimensionUtils = new DimensionUtils();
  /**
   * Fetch combined data from both Google Ads API and Microsoft Ads database
   */
  public async fetchCombinedPlatformData(filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('pivot-tables', `Fetching combined platform data for date range: ${filter.startDate} to ${filter.endDate}`);
      
      // Fetch data from Microsoft Ads database first (this data already has website/client info)
      let microsoftAdsData: any[] = [];
      try {
        microsoftAdsData = await this.fetchMicrosoftAdsData(filter);
        log.info('pivot-tables', `Retrieved ${microsoftAdsData.length} records from Microsoft Ads database`);
      } catch (microsoftError) {
        log.error('pivot-tables', 'Error fetching Microsoft Ads data:', microsoftError);
        // Continue with empty Microsoft data if there's an error
      }
      
      // Fetch data from Google Ads API
      let googleAdsData: any[] = [];
      try {
        googleAdsData = await this.fetchGoogleAdsData(filter);
        log.info('pivot-tables', `Retrieved ${googleAdsData.length} records from Google Ads API`);
      } catch (googleError) {
        log.error('pivot-tables', 'Error fetching Google Ads data:', googleError);
        // Continue with empty Google data if there's an error
      }
      
      // Add platform/channel information to all data
      const enhancedGoogleData = googleAdsData.map(item => ({
        ...item,
        channel: 'Google Ads',
        platform: 'google'
      }));
      
      const enhancedMicrosoftData = microsoftAdsData.map(item => ({
        ...item,
        channel: 'Microsoft Ads',
        platform: 'microsoft'
      }));
      
      // Combine all data into one array
      const combinedData = [...enhancedGoogleData, ...enhancedMicrosoftData];
      
      // Log some combined data stats by platform
      const googleCount = enhancedGoogleData.length;
      const microsoftCount = enhancedMicrosoftData.length;
      const totalCount = combinedData.length;
      
      log.info('pivot-tables', `Combined data breakdown: ${googleCount} Google Ads + ${microsoftCount} Microsoft Ads = ${totalCount} total records`);
      
      // Filter out any data with missing client or website name
      const filteredData = combinedData.filter(item => {
        // Ensure we always have valid client and website data
        return item.clientName && item.clientName !== "Uncategorized Client" && 
               item.websiteName && item.websiteName !== "Uncategorized Website";
      });
      
      log.info('pivot-tables', `After filtering invalid data points: ${filteredData.length} of ${totalCount} remain`);
      
      // Return filtered data or an empty array if no data was found
      return filteredData;
    } catch (error) {
      log.error('pivot-tables', 'Error fetching combined platform data:', error);
      // In production, we want to provide a better error experience
      log.error('pivot-tables', 'Full error details:', error);
      // Return empty array instead of throwing
      return [];
    }
  }

  
/**
 * Fetch data from Google Ads API
 */
private async fetchGoogleAdsData(filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('pivot-tables', `Fetching Google Ads data for date range: ${filter.startDate} to ${filter.endDate}`);
      
      // Use the Google Ads API service to fetch data
      const data = await googleAdsApiService.getGoogleAdsCampaignData(filter);
      
      // Account IDs for debug
      if (data && data.length > 0) {
        const accountIdsSet = new Set(data.map(item => item.accountId).filter(Boolean));
        log.info('pivot-tables', `Got data from ${accountIdsSet.size} accounts: ${Array.from(accountIdsSet).join(', ')}`);
      }
      
      // Add client and website information from our database using the modified method
      const enrichedData = await this.enrichWithClientWebsiteInfo(data, filter.websiteId);
      
      // Double check enriched data has proper client/website info
      if (enrichedData.length === 0) {
        log.info('pivot-tables', 'Warning: No data after enrichment with client/website info');
      } else {
        log.info('pivot-tables', `Successfully enriched ${enrichedData.length} data points with client/website info`);
        
        // Sample check
        const sample = enrichedData[0];
        if (sample) {
          log.info('pivot-tables', 'Sample enriched data:', {
            date: sample.date,
            clientName: sample.clientName,
            websiteName: sample.websiteName,
            cost: sample.cost,
            clicks: sample.clicks
          });
        }
      }
      
      return enrichedData;
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Google Ads data:', error);
      // Don't rethrow - we want to still try Microsoft Ads data even if Google fails
      return [];
    }
  }








  /**
   * Fetch data from Microsoft Ads, live from the Bing Ads API
   * (the legacy b_campaign/b_campaign_metrics tables no longer exist)
   */
  private async fetchMicrosoftAdsData(filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('pivot-tables', `Fetching Microsoft Ads data for date range: ${filter.startDate} to ${filter.endDate}`);

      // Resolve the Bing Ads accounts in scope, along with their website/client labels
      let accountQuery = `
        SELECT
          b.id as accountId,
          s.id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM argos.bing_accounts b
        JOIN argos.websites s ON b.site_id = s.id
        JOIN argos.clients c ON s.client_id = c.id
        WHERE b.start_date IS NOT NULL
      `;
      const accountParams: any[] = [];

      if (filter.websiteId && filter.websiteId !== 'ALL') {
        accountQuery += ' AND s.id = ?';
        accountParams.push(filter.websiteId);
      } else if (filter.clientId) {
        accountQuery += ' AND c.id = ?';
        accountParams.push(filter.clientId);
      }

      const [accountRows] = await argosPool.query<RowDataPacket[]>(accountQuery, accountParams);
      log.info('pivot-tables', `Found ${accountRows.length} Bing Ads account(s) in scope`);

      if (accountRows.length === 0) {
        return [];
      }

      // Fetch campaign performance for each account live from the Bing Ads API
      const allRows: any[] = [];
      for (const account of accountRows) {
        try {
          const result = await this.bingAdsService.getCampaignPerformance(
            String(account.accountId),
            filter.startDate,
            filter.endDate
          );

          if (!result.success || !result.data) continue;

          const parsedRows = this.dimensionUtils.parseBingAdsCsv(result.data);
          for (const row of parsedRows) {
            const campaignName = row.CampaignName || '';
            const impressions = Number(String(row.Impressions || '0').replace(/,/g, ''));
            const clicks = Number(String(row.Clicks || '0').replace(/,/g, ''));
            const cost = Number(String(row.Spend || '0').replace(/,/g, ''));
            const conversions = Number(String(row.Conversions || '0').replace(/,/g, ''));
            const conversionValue = Number(String(row.Revenue || '0').replace(/,/g, ''));
            const campaignType = this.dimensionUtils.determineCampaignType(campaignName);

            allRows.push({
              date: this.dimensionUtils.formatDate(row.TimePeriod),
              impressions,
              clicks,
              cost,
              conversions,
              conversionValue,
              campaignName,
              campaignType,
              advertisingChannelType: campaignType,
              websiteName: account.websiteName,
              clientName: account.clientName,
              websiteId: account.websiteId,
              clientId: account.clientId,
              ...this.dimensionUtils.calculateDerivedMetrics({ impressions, clicks, cost, conversions, conversionValue })
            });
          }
        } catch (accountError) {
          log.error('pivot-tables', `Error fetching Microsoft Ads data for account ${account.accountId}:`, accountError);
        }
      }

      log.info('pivot-tables', `Retrieved ${allRows.length} rows from Microsoft Ads API`);

      // Apply tier filtering if specified (previously done via SQL LIKE conditions)
      if (filter.labels && filter.labels.length > 0) {
        return allRows.filter(row =>
          filter.labels!.includes(this.dimensionUtils.extractTierFromCampaignName(row.campaignName, filter.clientId))
        );
      }

      return allRows;
    } catch (error) {
      log.error('pivot-tables', 'Error fetching Microsoft Ads data:', error);
      return [];
    }
  }





















/**
 * Enrich Google Ads data with client and website information from our database
 */
private async enrichWithClientWebsiteInfo(data: any[], websiteId?: string): Promise<any[]> {
  try {
    // If no data, return empty array
    if (!data || data.length === 0) {
      return [];
    }
    
    // When filtering by specific website
    if (websiteId && websiteId !== 'ALL') {
      // Get the website and client info directly
      const websiteQuery = `
        SELECT
          s.id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName
        FROM websites s
        JOIN clients c ON s.client_id = c.id
        WHERE s.id = ?
      `;

      const [websiteRows] = await argosPool.query<RowDataPacket[]>(websiteQuery, [websiteId]);

      if (websiteRows.length > 0) {
        const websiteInfo = websiteRows[0]!;

        // Get all Google Ads accounts for this website

        const accountQuery = `
          SELECT
            g.id as googleAccountId
          FROM google_accounts g
          WHERE g.site_id = ? AND g.start_date IS NOT NULL
        `;

        const [accountRows] = await argosPool.query<RowDataPacket[]>(accountQuery, [websiteId]);
        
        // Filter out accounts with '<NA>' string in start_date after query
        const filteredAccountRows = accountRows.filter(row => {
          if (typeof row.start_date === 'string') {
            return row.start_date !== '<NA>';
          }
          return true;
        });
        
        // Create sets for faster lookup
        const accountIds = new Set(filteredAccountRows.map(row => row.googleAccountId));
        
        log.info('pivot-tables', `Found ${accountIds.size} Google Ads accounts for website ${websiteId}`);
        
        // For each data item, enrich with website and client info
        return data.map(item => {
          // Try to match the item to an account for this website
          const matchesAccount = item.accountId && accountIds.has(item.accountId);
          
          // For data from this website, enrich with website and client info
          if (matchesAccount || !item.websiteName) {
            return {
              ...item,
              websiteId: websiteInfo.websiteId,
              websiteName: websiteInfo.websiteName,
              clientId: websiteInfo.clientId,
              clientName: websiteInfo.clientName
            };
          }

          // If the item already has website and client info, keep it
          return item;
        });
      }
    }
    // If not filtering by website or website not found, get all accounts
   
    const allAccountsQuery = `
      SELECT
        g.id as googleAccountId,
        g.site_id as websiteId,
        s.name as websiteName,
        c.id as clientId,
        c.name as clientName,
        g.start_date as start_date
      FROM google_accounts g
      JOIN websites s ON g.site_id = s.id
      JOIN clients c ON s.client_id = c.id
      WHERE g.start_date IS NOT NULL
    `;

    const [allAccountRows] = await argosPool.query<RowDataPacket[]>(allAccountsQuery);
    
    // Filter out accounts with '<NA>' string in start_date after query
    const filteredAllAccountRows = allAccountRows.filter(row => {
      if (typeof row.start_date === 'string') {
        return row.start_date !== '<NA>';
      }
      return true;
    });
    
    // Create map for account ID lookups
    const accountMap = new Map<string, { 
      websiteId: string;
      websiteName: string;
      clientId: string;
      clientName: string;
    }>();
    
    filteredAllAccountRows.forEach(row => {
      const info = {
        websiteId: row.websiteId,
        websiteName: row.websiteName,
        clientId: row.clientId,
        clientName: row.clientName
      };
      
      if (row.googleAccountId) accountMap.set(row.googleAccountId, info);
    });
    
    log.info('pivot-tables', `Found ${accountMap.size} Google Ads accounts total`);
    
    // For each data item, try to match to an account
    const enrichedData = data.map(item => {
      // Try matching by accountId
      if (item.accountId && accountMap.has(item.accountId)) {
        const info = accountMap.get(item.accountId)!;
        return {
          ...item,
          websiteId: info.websiteId,
          websiteName: info.websiteName,
          clientId: info.clientId,
          clientName: info.clientName
        };
      }
      
      // If the item already has valid website and client info, keep it
      if (item.websiteName && item.clientName && 
          item.websiteName !== "Uncategorized Website" && 
          item.clientName !== "Uncategorized Client") {
        return item;
      }
      
      // Skip items we can't match to a valid client/website
      return null;
    });
    
    // Filter out nulls (unmatched items)
    return enrichedData.filter(item => item !== null);
  } catch (error) {
    log.error('pivot-tables', 'Error enriching data with client/website info:', error);
    // Only return items that already have client/website info
    return data.filter(item => 
      item.websiteName && item.clientName && 
      item.websiteName !== "Uncategorized Website" && 
      item.clientName !== "Uncategorized Client"
    );
  }
}

}

export const pivotCombinedDataFetchService = new PivotCombinedDataFetchService();