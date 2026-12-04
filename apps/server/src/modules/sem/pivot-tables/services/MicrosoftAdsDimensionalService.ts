import { AdPlatformFilters } from '@argos/types';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { DimensionUtils } from './DimensionUtils';
import { conversionLagService } from './ConversionLagService';
import { BingAdsApiService } from '../../../dev-tools/bing-ads-api/service';
import { log } from '../../../../utils/log';

// Interface for raw campaign data, now fetched live from the Bing Ads API
interface RawCampaignData {
  data_date: Date | string;
  account_id: number | string;
  campaign_id: number | string;
  campaign_name: string;
  campaign_type: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversion_value: number;
}

// Interface for data after initial processing and lag adjustment
interface ProcessedCampaignRow extends Omit<RawCampaignData, 'data_date' | 'campaign_type'> {
    data_date: Date;
    campaign_type: string; // Raw campaign type from the database
    site_id: any; // Could be number or string depending on source
    website: string; // Name of the website
    clientId?: any; // Added client ID
    clientName?: string | null; // Added client name
    lag?: number;
    Tier?: string; // Derived tier
}

// Interface for the final output structure - remains the same
interface FinalOutputRow {
  date: string; // Formatted as YYYY-MM-DD
  platform: 'microsoft';
  campaignId: string;
  campaignName: string;
  adGroupId: string | null;
  adGroupName: string | null;
  advertisingChannelType: string;
  tier: string;
  device: 'ALL';
  websiteId: string;
  websiteName: string;
  clientId: string;
  clientName: string;
  accountId: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number; // Lag adjusted
  conversionValue: number; // Lag adjusted
  ctr: number;
  cpc: number;
  cpa: number;
  roas: number;
}


export class MicrosoftAdsDimensionalService {
  private readonly dimensionUtils: DimensionUtils;
  private readonly bingAdsService: BingAdsApiService;

  constructor() {
    this.dimensionUtils = new DimensionUtils();
    this.bingAdsService = new BingAdsApiService();
  }

  // Main public method - Fetches data ONLY for the specified filter's date range
  public async fetchDimensionalData(filter: AdPlatformFilters): Promise<any[]> {
    try {
      log.info('MSAds', `Fetching data for website: ${filter.websiteId}, client: ${filter.clientId}, range: ${filter.startDate} to ${filter.endDate}`);

      const siteLabels = await this.getSiteLabels(filter.websiteId, filter.clientId);
      if (siteLabels.length === 0) {
        log.info('MSAds', 'No sites found. Returning empty.');
        return [];
      }
      log.info('MSAds', `Found ${siteLabels.length} site labels.`);

      const accounts = await this.getMicrosoftAdsAccounts(siteLabels);
      if (accounts.length === 0) {
        log.info('MSAds', 'No Microsoft Ads accounts found. Returning empty.');
        return [];
      }
      log.info('MSAds', `Found ${accounts.length} Microsoft Ads account(s) linked via b_account.`);
      const accountIds = accounts.map(account => account.id);

      // Step 1: Fetch Campaign Data for the requested range
      const campaignData: ProcessedCampaignRow[] = await this.fetchCampaignData(
        accountIds,
        filter,
        accounts,
        siteLabels
      );
      log.info('MSAds', `Step 1: fetchCampaignData returned ${campaignData.length} rows.`);

      if (campaignData.length === 0) {
        log.info('MSAds', 'No campaign data after fetch.');
        return [];
      }

      // Step 2: Fetch Lag Data Dependencies
      const googleAccounts = await this.getGoogleAccountsForClient(filter.clientId);
      const googleAccountIds = googleAccounts
          .map(account => account?.id ? String(account.id) : null)
          .filter(id => id !== null) as string[];
      const lagData = await this.fetchLagData(googleAccountIds, filter.clientId);

      // Step 3: Apply Lag Adjustments
      log.info('MSAds', `Step 3: Applying lag adjustments to ${campaignData.length} rows...`);
      const adjustedData: ProcessedCampaignRow[] = await this.applyLagAdjustments(
        campaignData,
        lagData,
        googleAccounts,
        siteLabels
      );
      log.info('MSAds', `Step 3: applyLagAdjustments returned ${adjustedData.length} rows.`);

      // Step 4: Process and Format Data - REMOVED: All filtering
      log.info('MSAds', `Step 4: Formatting ${adjustedData.length} rows...`);
      const processedData: any[] = this.formatDataForOutput(adjustedData, filter, siteLabels);
      log.info('MSAds', `Step 4: Formatting complete. Returning ${processedData.length} rows.`);

      return processedData;
    } catch (error) {
      log.error('MSAds', 'Error in fetchDimensionalData:', error);
      return [];
    }
  }

  // Fetches site labels, including client info
   private async getSiteLabels(websiteId?: string, clientId?: string): Promise<any[]> {
     // This function remains the same
     try {
       let query = `
         SELECT s.id, s.name, s.label_name, s.client_id, c.name as client_name
         FROM websites s
         LEFT JOIN clients c ON s.client_id = c.id
         WHERE 1=1
       `;
       const params: any[] = [];
       if (websiteId && websiteId !== 'ALL') { query += ' AND s.id = ?'; params.push(websiteId); }
       else if (clientId) { query += ' AND s.client_id = ?'; params.push(clientId); }
       else { log.warn('MSAds', 'getSiteLabels called without specific websiteId or clientId.'); }
       const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
       return rows;
     } catch (error) { log.error('MSAds', 'Error fetching site labels:', error); return []; }
   }


  private async getMicrosoftAdsAccounts(siteLabels: any[]): Promise<any[]> {
    // This function remains the same
    try {
      if (siteLabels.length === 0) { log.info('MSAds', 'getMicrosoftAdsAccounts called with empty siteLabels.'); return []; }
      const siteIds = [...new Set(siteLabels.map(site => site.id).filter(id => id != null))];
      if (siteIds.length === 0) { log.info('MSAds', 'No valid site IDs found in siteLabels.'); return []; }
      const siteIdsPlaceholder = siteIds.map(() => '?').join(',');
      const clientId = siteLabels[0]?.client_id;
      let query = `SELECT * FROM argos.bing_accounts WHERE site_id IN (${siteIdsPlaceholder}) AND start_date IS NOT NULL`;
      if (String(clientId) === '1327') { log.info('MSAds', 'Applying special query for client ID 1327.'); query = `SELECT * FROM argos.bing_accounts WHERE site_id IN (${siteIdsPlaceholder})`; }
      const [rows] = await argosPool.query<RowDataPacket[]>(query, siteIds);
      // Correct Log: Report the actual number of accounts found by the query
      log.info('MSAds', `getMicrosoftAdsAccounts query returned ${rows.length} account(s).`);
      return rows;
    } catch (error) { log.error('MSAds', 'Error fetching Microsoft Ads accounts:', error); return []; }
  }

  // fetchCampaignData - now fetched live from the Bing Ads API (b_campaign/b_campaign_metrics no longer exist)
  private async fetchCampaignData(
    accountIds: any[],
    filter: AdPlatformFilters,
    accounts: any[],
    siteLabels: any[]
  ): Promise<ProcessedCampaignRow[]> {
      try {
        if (accountIds.length === 0) { log.info('MSAds', 'fetchCampaignData called with empty accountIds.'); return []; }

        const accountMap = new Map(accounts.map(acc => [String(acc.id), acc]));
        const siteInfoMap = new Map(siteLabels.map(sl => [String(sl.id), { clientId: sl.client_id, clientName: sl.client_name, websiteName: sl.name }]));

        const rows: RawCampaignData[] = [];

        for (const accountId of accountIds) {
          try {
            const result = await this.bingAdsService.getCampaignPerformance(
              String(accountId),
              filter.startDate,
              filter.endDate
            );

            if (!result.success || !result.data) continue;

            const parsedRows = this.dimensionUtils.parseBingAdsCsv(result.data);
            for (const parsedRow of parsedRows) {
              const campaignName = parsedRow.CampaignName || '';
              rows.push({
                data_date: parsedRow.TimePeriod,
                account_id: accountId,
                campaign_id: parsedRow.CampaignId,
                campaign_name: campaignName,
                campaign_type: this.dimensionUtils.determineCampaignType(campaignName),
                impressions: Number(String(parsedRow.Impressions || '0').replace(/,/g, '')),
                clicks: Number(String(parsedRow.Clicks || '0').replace(/,/g, '')),
                cost: Number(String(parsedRow.Spend || '0').replace(/,/g, '')),
                conversions: Number(String(parsedRow.Conversions || '0').replace(/,/g, '')),
                conversion_value: Number(String(parsedRow.Revenue || '0').replace(/,/g, '')),
              });
            }
          } catch (accountError) {
            log.error('MSAds', `Error fetching campaign performance for account ${accountId}:`, accountError);
          }
        }

        log.info('MSAds', `Retrieved ${rows.length} raw campaign metric rows from the Bing Ads API.`);
        if (rows.length === 0) return [];

        const processedRows: ProcessedCampaignRow[] = rows.map((row: RawCampaignData) => {
          const dataDate = row.data_date instanceof Date ? row.data_date : new Date(row.data_date + 'T00:00:00.000Z');
          const account = accountMap.get(String(row.account_id));
          const siteId = account ? account.site_id : null;
          const siteInfo = siteId ? siteInfoMap.get(String(siteId)) : null;
          const websiteName = siteInfo ? siteInfo.websiteName : 'Unknown Website';

          return {
            ...row,
            data_date: dataDate,
            campaign_type: row.campaign_type || 'Unknown',
            site_id: siteId,
            website: websiteName,
            clientId: siteInfo?.clientId ?? null,
            clientName: siteInfo?.clientName ?? null,
            impressions: Number(row.impressions || 0),
            clicks: Number(row.clicks || 0),
            cost: Number(row.cost || 0),
            conversions: Number(row.conversions || 0),
            conversion_value: Number(row.conversion_value || 0),
            Tier: this.dimensionUtils.extractTierFromCampaignName(row.campaign_name),
          };
        });
        log.info('MSAds', `Initial processing done for ${processedRows.length} rows.`);

        log.info('MSAds', `fetchCampaignData returning ALL ${processedRows.length} rows with NO filtering applied.`);
        return processedRows;

      } catch (error) {
        log.error('MSAds', 'Error fetching Microsoft Ads campaign data:', error);
        return [];
      }
  }







  private async getGoogleAccountsForClient(clientId?: string): Promise<any[]> {
    // This function remains the same
     try {
      if (!clientId) { log.info('MSAds', 'getGoogleAccountsForClient called without clientId.'); return []; }
      const query = ` SELECT gc.*, sc.id as website_id FROM google_accounts gc INNER JOIN websites sc ON gc.site_id = sc.id WHERE sc.client_id = ? AND gc.start_date IS NOT NULL `;
      const [rows] = await argosPool.query<RowDataPacket[]>(query, [clientId]);
      return rows;
    } catch (error) { log.error('MSAds', 'Error fetching Google accounts for client:', error); return []; }
  }

  // fetchLagData remains the same
  private async fetchLagData(accountIds: string[], clientId?: string): Promise<any[]> {
    // This function remains the same
    try {
      if (accountIds.length === 0) { log.info('MSAds', 'fetchLagData called with empty accountIds.'); return []; }
      if (!clientId) { log.info('MSAds', 'fetchLagData called without clientId.'); return []; }
      const googleAccountsPlaceholder = accountIds.map(() => '?').join(',');
      const query = ` SELECT * FROM argos.conversion_lag_automation WHERE account_id IN (${googleAccountsPlaceholder}) `;
      const [rows] = await argosPool.query<RowDataPacket[]>(query, accountIds);
      return rows.map(row => ({ ...row, account_id: String(row.account_id) }));
    } catch (error) { log.error('MSAds', 'Error fetching lag data:', error); return []; }
  }




  private async applyLagAdjustments(
    campaignData: ProcessedCampaignRow[],
    lagData: any[],
    googleAccounts: any[],
    siteLabels: any[]
  ): Promise<ProcessedCampaignRow[]> {
      if (campaignData.length === 0) { log.info('MSAds', 'applyLagAdjustments: No campaign data to adjust.'); return []; }
      if (lagData.length === 0) { log.info('MSAds', 'applyLagAdjustments: No lag data provided. Skipping adjustments.'); campaignData.forEach(row => { row.lag = 1; }); return campaignData; }
      const googleAccountToSiteIdMap = new Map<string, any>();
      googleAccounts.forEach(gAccount => { const accountId = gAccount?.id ? String(gAccount.id) : null; const siteId = gAccount?.site_id; if (accountId && siteId) { googleAccountToSiteIdMap.set(accountId, siteId); } });
      const siteLagMap = new Map<any, any>();
      lagData.forEach(lag => { const googleAccountId = String(lag.account_id); const siteId = googleAccountToSiteIdMap.get(googleAccountId); if (siteId) { if (!siteLagMap.has(siteId)) { siteLagMap.set(siteId, lag); } } });
      const today = new Date();
      let adjustmentsApplied = 0; let defaultLagApplied = 0;
      campaignData.forEach(row => {
        const siteIdForRow = row.site_id; if (!siteIdForRow) { row.lag = 1; defaultLagApplied++; return; }
        const lagTemp = siteLagMap.get(siteIdForRow);
        if (lagTemp) {
          const dataDate = row.data_date; const dayDiff = Math.max(0, Math.floor((today.getTime() - dataDate.getTime()) / (1000 * 60 * 60 * 24)));
          let lagFactor = 1; let lagDaysSource = lagTemp.lag_days; let lagValuesSource: number[] | null = null;
          if (row.campaign_type === 'SHOPPING') { lagValuesSource = lagTemp.shopping_lag; } else { lagValuesSource = lagTemp.search_lag; }
          if (Array.isArray(lagDaysSource) && Array.isArray(lagValuesSource)) { const index = lagDaysSource.indexOf(dayDiff); if (index !== -1 && index < lagValuesSource.length) { lagFactor = lagValuesSource[index] ?? 1; } else { lagFactor = 1; } } else { lagFactor = 1; }
        
          if (lagFactor > 0) { row.lag = 1 / lagFactor; if (lagFactor !== 1) adjustmentsApplied++; else defaultLagApplied++; } else { row.lag = 1; defaultLagApplied++; }
        } else { row.lag = 1; defaultLagApplied++; }
      });
      log.info('MSAds', `applyLagAdjustments: Applied specific lag factors to ${adjustmentsApplied} rows, default lag to ${defaultLagApplied} rows.`);
      campaignData.forEach(row => { const effectiveLag = (row.lag && row.lag > 0) ? row.lag : 1; row.conversions = (typeof row.conversions === 'number' ? row.conversions : 0) / effectiveLag; row.conversion_value = (typeof row.conversion_value === 'number' ? row.conversion_value : 0) / effectiveLag; });
      
      log.info('MSAds', `applyLagAdjustments: Returning ALL ${campaignData.length} rows without final filtering.`);
      return campaignData;
  }




  // filterDataToDateRange remains the same
  private filterDataToDateRange(
      data: ProcessedCampaignRow[],
      startDate: string,
      endDate: string
  ): ProcessedCampaignRow[] {
      const filterStartDate = new Date(startDate);
      const filterEndDate = new Date(endDate);
      filterEndDate.setHours(23, 59, 59, 999); // Include the whole end day
      return data.filter(row => {
          return row.data_date && !isNaN(row.data_date.getTime()) &&
                 row.data_date >= filterStartDate && row.data_date <= filterEndDate;
      });
  }


  private formatDataForOutput(
    campaignData: ProcessedCampaignRow[], 
    filter: AdPlatformFilters,
    siteLabels: any[]
  ): FinalOutputRow[] {
    if (campaignData.length === 0) { 
      log.info('MSAds', 'formatDataForOutput: Received empty campaignData array.'); 
      return []; 
    }
    
    const nonSbClients = this.getNonSbClients();
    const finalOutput: FinalOutputRow[] = campaignData.map(row => {
      const advertisingChannelType: string = row.campaign_type || 'Unknown';
      let tier = row.Tier || 'Other';
      
      if (filter.clientId && !nonSbClients.includes(filter.clientId)) { 
        if (row.campaign_name && !row.campaign_name.includes('[SB]')) { 
          tier = 'Non StatBid'; 
        } 
      }
      
      const impressions = Number(row.impressions || 0); 
      const clicks = Number(row.clicks || 0); 
      const cost = Number(row.cost || 0); 
      const conversions = Number(row.conversions || 0); 
      const conversionValue = Number(row.conversion_value || 0);
      
      const derivedMetrics = this.dimensionUtils.calculateDerivedMetrics({
        impressions, clicks, cost, conversions, conversionValue
      });
      
      const formattedDate = this.dimensionUtils.formatDate(row.data_date);
      const finalClientId = String(row.clientId ?? 'UNKNOWN_CLIENT_ID'); 
      const finalClientName = row.clientName ?? 'Unknown Client';
      
      return {
        date: formattedDate, 
        platform: 'microsoft', 
        campaignId: String(row.campaign_id), 
        campaignName: row.campaign_name,
        adGroupId: null, 
        adGroupName: null, 
        advertisingChannelType: advertisingChannelType,
        tier: tier, 
        device: 'ALL', 
        websiteId: String(row.site_id),
        websiteName: row.website, 
        clientId: finalClientId, 
        clientName: finalClientName, 
        accountId: String(row.account_id),
        impressions: impressions, 
        clicks: clicks, 
        cost: cost, 
        conversions: conversions, 
        conversionValue: conversionValue,
        ctr: derivedMetrics.ctr, 
        cpc: derivedMetrics.cpc, 
        cpa: derivedMetrics.cpa, 
        roas: derivedMetrics.roas
      };
    });
    
    return finalOutput;
  }



  private getNonSbClients(): string[] { // Made synchronous for simplicity in mapping
    try { return ['1327', '1426']; }
    catch (error) { log.error('MSAds', 'Error fetching non-StatBid clients:', error); return []; }
  }

  // createPlaceholderData remains the same
  private createPlaceholderData(websiteName: string, site: any): FinalOutputRow[] {
    log.info('MSAds', `Creating placeholder data row for website: ${websiteName}, site ID: ${site?.id}`);
    const derivedMetrics = this.dimensionUtils.calculateDerivedMetrics({ 
      impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionValue: 0 
    });
    
    const finalClientId = String(site?.client_id ?? 'UNKNOWN_CLIENT_ID'); 
    const finalClientName = site?.client_name ?? 'Unknown Client';
    
    const placeholder: FinalOutputRow = {
      date: this.dimensionUtils.formatDate(new Date()), 
      platform: 'microsoft', 
      campaignId: '-', 
      campaignName: '-',
      adGroupId: null, 
      adGroupName: null, 
      advertisingChannelType: 'Unknown',
      tier: 'COS Tier B', 
      device: 'ALL',
      websiteId: String(site?.id || '0'), 
      websiteName: websiteName, 
      clientId: finalClientId, 
      clientName: finalClientName,
      accountId: '', 
      impressions: 0, 
      clicks: 0, 
      cost: 0, 
      conversions: 0, 
      conversionValue: 0,
      ctr: derivedMetrics.ctr, 
      cpc: derivedMetrics.cpc, 
      cpa: derivedMetrics.cpa, 
      roas: derivedMetrics.roas
    };
    
    return [placeholder];
  }


  // getComparisonDateRange remains the same
  private getComparisonDateRange(filter: AdPlatformFilters): { from: string, to: string } {
    // This function remains the same
    const fromDate = new Date(filter.startDate); const toDate = new Date(filter.endDate);
     if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) { log.error('MSAds', 'Invalid start or end date provided:', filter.startDate, filter.endDate); const today = new Date(); const lastYearToday = new Date(today); lastYearToday.setFullYear(today.getFullYear() - 1); return { from: lastYearToday.toISOString().split('T')[0]!, to: lastYearToday.toISOString().split('T')[0]! }; }
    const daysDiff = Math.floor((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
     if (daysDiff <= 0) { log.warn('MSAds', 'Start date is after end date.'); }
    let compFromDate: Date; let compToDate: Date;
    switch (filter.comparison) {
      case 'year': compToDate = new Date(toDate); compToDate.setFullYear(compToDate.getFullYear() - 1); compFromDate = new Date(compToDate); compFromDate.setDate(compFromDate.getDate() - (daysDiff - 1)); break;
      case 'month': compToDate = new Date(fromDate); compToDate.setDate(compToDate.getDate() - 1); compFromDate = new Date(compToDate); compFromDate.setDate(compFromDate.getDate() - (daysDiff - 1)); break;
      case 'week': compToDate = new Date(toDate); compToDate.setDate(compToDate.getDate() - 7); compFromDate = new Date(fromDate); compFromDate.setDate(compFromDate.getDate() - 7); break;
      case 'two_years': compToDate = new Date(toDate); compToDate.setFullYear(compToDate.getFullYear() - 2); compFromDate = new Date(compToDate); compFromDate.setDate(compFromDate.getDate() - (daysDiff - 1)); break;
      case 'prev_period': compToDate = new Date(fromDate); compToDate.setDate(compToDate.getDate() - 1); compFromDate = new Date(compToDate); compFromDate.setDate(compFromDate.getDate() - (daysDiff - 1)); break;
      default: compToDate = new Date(toDate); compToDate.setFullYear(compToDate.getFullYear() - 1); compFromDate = new Date(compToDate); compFromDate.setDate(compFromDate.getDate() - (daysDiff - 1));
    }
    const safeFormat = (date: Date): string => { try { if (isNaN(date.getTime())) { log.error('MSAds', 'Invalid date object in safeFormat:', date); return new Date().toISOString().split('T')[0]!; } return date.toISOString().split('T')[0]!; } catch (e) { log.error('MSAds', 'Error formatting date in safeFormat:', date, e); return new Date().toISOString().split('T')[0]!; } };
    return { from: safeFormat(compFromDate), to: safeFormat(compToDate) };
  }
}
