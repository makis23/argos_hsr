// apps/server/src/modules/shared/data/MicrosoftAdsService.ts
import {
  AdPlatformFilters,
  AdMetrics,
  MicrosoftImpressionShareRow,
  MicrosoftProductDimensionResult,
  MicrosoftProductDimensionRow,
} from '@argos/types';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { BingAdsApiService } from '../../dev-tools/bing-ads-api/service';
import { SharedLagService } from './LagService';
import { log } from '../../../utils/log';

interface MicrosoftAdsDataOptions {
  includeDetail?: boolean;
  aggregateByDate?: boolean;
  enableCosTrendlineMode?: boolean;
  enableSemSummaryMode?: boolean;
  aggregationLevel?: 'Daily' | 'Hourly';
  specificAccountId?: string; 
}

interface ProcessedCampaignRow {
  data_date: Date;
  account_id: number | string;
  campaign_id: number | string;
  campaign_name: string;
  campaign_type: string;
  site_id: any;
  website: string;
  clientId?: any;
  clientName?: string | null;
  lag?: number;
  Tier?: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversion_value: number;
}

/**
 * The header pollAndDownloadReport emits when Bing reports Success with no data — it is
 * the campaign report's column list, regardless of which report was requested. Matching on
 * it lets a caller tell "the report ran and there were no rows" from "the payload was
 * unreadable", which are different facts about the account.
 */
const EMPTY_REPORT_SENTINEL = 'Time period,Campaign name,Campaign Labels';

// Add the new interface at the top of the file after the existing interfaces:
interface ProcessedCampaignRowWithLabels extends ProcessedCampaignRow {
  labels: string[];
  hour?: number | string;
  // Add these new optional fields
  conversionsByDate?: number;
  conversionValueByDate?: number;
}



export class SharedMicrosoftAdsService {
  private static instance: SharedMicrosoftAdsService;
  private bingAdsService: BingAdsApiService;

  private constructor() {
    this.bingAdsService = new BingAdsApiService();
  }

  public static getInstance(): SharedMicrosoftAdsService {
    if (!SharedMicrosoftAdsService.instance) {
      SharedMicrosoftAdsService.instance = new SharedMicrosoftAdsService();
    }
    return SharedMicrosoftAdsService.instance;
  }

  /**
   * Main method to fetch Microsoft Ads data for any feature
   */
  public async fetchMicrosoftAdsData(
    filter: AdPlatformFilters, 
    options: MicrosoftAdsDataOptions = {}
  ): Promise<any[]> {
    try {
      log.info('MSAds', `Fetching data for website: ${filter.websiteId}, client: ${filter.clientId}`);
  
      const siteLabels = await this.getSiteLabels(filter.websiteId, filter.clientId);
      if (siteLabels.length === 0) {
        log.info('MSAds', 'No sites found');
        return [];
      }

      const accounts = await this.getMicrosoftAdsAccounts(siteLabels);
      if (accounts.length === 0) {
        log.info('MSAds', 'No Microsoft Ads accounts found');
        return [];
      }

      log.info('MSAds', `Found ${accounts.length} Microsoft Ads accounts`);

      // Fetch campaign data from Bing Ads API for current period
      const campaignData = await this.fetchCampaignDataFromAPI(accounts, filter, siteLabels);
      log.info('MSAds', `Retrieved ${campaignData.length} campaign data rows from API`);






      // For SEM Summary, also fetch comparison period data
      let comparisonData: ProcessedCampaignRow[] = [];
      if (options.enableSemSummaryMode && filter.comparison) {
        const comparisonDates = this.calculateComparisonDates(filter.startDate, filter.endDate, filter.comparison);
        const comparisonFilter = {
          ...filter,
          startDate: comparisonDates.startDate,
          endDate: comparisonDates.endDate
        };
        
        log.info('MSAds', `Fetching comparison period data: ${comparisonDates.startDate} to ${comparisonDates.endDate}`);
        comparisonData = await this.fetchCampaignDataFromAPI(accounts, comparisonFilter, siteLabels);
        log.info('MSAds', `Retrieved ${comparisonData.length} comparison data rows from API`);
      }

      if (campaignData.length === 0 && comparisonData.length === 0) {
        return [];
      }

      // Combine current and comparison data for SEM Summary
      const allData = [...campaignData, ...comparisonData];



    // Apply MonkeySports filtering before formatting
    let filteredCampaignData = campaignData;
    if (filter.websiteId && filter.websiteId !== 'ALL') {
      // Check if this is MonkeySports client
      const isMonkeySports = campaignData.some(row => String(row.clientId) === '1318');
      
      if (isMonkeySports) {
        // Filter to only include campaigns for the selected website
        filteredCampaignData = campaignData.filter(row => String(row.site_id) === String(filter.websiteId));
        log.info('MSAds', `MonkeySports filtering: Filtered ${campaignData.length} -> ${filteredCampaignData.length} campaigns for website ${filter.websiteId}`);
      }
    }

    // Format data for output with original method signature
    const formattedData = this.formatDataForOutput(filteredCampaignData, filter, siteLabels);
    




      // Apply client-specific processing
      const processedData = this.applyClientSpecificProcessing(formattedData, filter);

      log.info('MSAds', `After client processing: ${processedData.length} data points`);





      return processedData;
    } catch (error) {
      log.error('MSAds', 'Error in fetchMicrosoftAdsData:', error);
      return [];
    }
  }

/**
   * Fetch campaign data from Bing Ads API
   */
private async fetchCampaignDataFromAPI(
  accounts: any[],
  filter: AdPlatformFilters,
  siteLabels: any[]
): Promise<ProcessedCampaignRow[]> {
  try {
    if (accounts.length === 0) return [];

    const accountMap = new Map(accounts.map(acc => [String(acc.id), acc]));
    const siteInfoMap = new Map(siteLabels.map(sl => [String(sl.id), { 
      clientId: sl.client_id, 
      clientName: sl.client_name, 
      websiteName: sl.name 
    }]));

    const allProcessedRows: ProcessedCampaignRow[] = [];

    // Fetch data for each account using Bing Ads API
    for (const account of accounts) {
      try {
        log.info('MSAds', `Fetching campaign performance for account ${account.id} from ${filter.startDate} to ${filter.endDate}`);
        
        // Use the updated method with date range
        const result = await this.bingAdsService.getCampaignPerformance(
          String(account.id), 
          filter.startDate, 
          filter.endDate
        );
        
        if (result.success && result.data) {
          const parsedData = this.parseCampaignPerformanceData(result.data);
          log.info('MSAds', `Parsed ${parsedData.length} rows for account ${account.id}`);
          
          // Process each row and convert to expected format
          for (const row of parsedData) {
            const rowDate = new Date(row.TimePeriod + 'T00:00:00.000Z'); // Parse as UTC to avoid timezone issues
            const filterStartDate = new Date(filter.startDate + 'T00:00:00.000Z');
            const filterEndDate = new Date(filter.endDate + 'T23:59:59.999Z');
            
            // Strict date filtering
            if (rowDate >= filterStartDate && rowDate <= filterEndDate) {
              // MonkeySports edge case - determine site from campaign name
              const determinedSiteId = this.determineSiteIdFromCampaignName(row.CampaignName, siteLabels[0]?.client_id);
              const siteId = determinedSiteId || account.site_id;
              
              const siteInfo = siteId ? siteInfoMap.get(String(siteId)) : null;
              const websiteName = determinedSiteId ? 
                this.getWebsiteNameFromSiteId(determinedSiteId) : 
                (siteInfo ? siteInfo.websiteName : 'Unknown Website');

              const processedRow: ProcessedCampaignRow = {
                data_date: rowDate,
                account_id: account.id,
              
                campaign_id: row.CampaignId,
                campaign_name: row.CampaignName,
                campaign_type: this.determineCampaignType(row.CampaignName),
                site_id: siteId,
                website: websiteName,
                clientId: siteInfo?.clientId ?? siteLabels[0]?.client_id ?? null,
                clientName: siteInfo?.clientName ?? siteLabels[0]?.client_name ?? null,
                impressions: Number(row.Impressions?.replace(/,/g, '') || 0),
                clicks: Number(row.Clicks?.replace(/,/g, '') || 0),
                cost: Number(row.Spend?.replace(/,/g, '') || 0),
                conversions: Number(row.Conversions?.replace(/,/g, '') || 0),
                conversion_value: Number(row.Revenue?.replace(/,/g, '') || 0),
                Tier: this.extractTierFromCampaignName(row.CampaignName),
              };

              allProcessedRows.push(processedRow);
            }
          }
        }
      } catch (accountError) {
        log.error('MSAds', `Error fetching data for account ${account.id}:`, accountError);
      }
    }
    
    log.info('MSAds', `fetchCampaignDataFromAPI processed ${allProcessedRows.length} total rows from API`);
    return allProcessedRows;
  } catch (error) {
    log.error('MSAds', 'Error fetching Microsoft Ads campaign data from API:', error);
    return [];
  }
}



private async fetchCampaignDataFromAPIWithLabels(
  accounts: any[],
  filter: AdPlatformFilters,
  siteLabels: any[],
  aggregationLevel: 'Daily' | 'Hourly' = 'Daily' 
): Promise<ProcessedCampaignRowWithLabels[]> {
  try {
    if (accounts.length === 0) return [];

    const accountMap = new Map(accounts.map(acc => [String(acc.id), acc]));
    const siteInfoMap = new Map(siteLabels.map(sl => [String(sl.id), { 
      clientId: sl.client_id, 
      clientName: sl.client_name, 
      websiteName: sl.name 
    }]));

    const allProcessedRows: ProcessedCampaignRowWithLabels[] = [];

    for (const account of accounts) {
      try {
        log.info('MSAds', `Fetching campaign performance with labels for account ${account.id} from ${filter.startDate} to ${filter.endDate} (Aggregation: ${aggregationLevel})`);
        
        const result = await this.bingAdsService.getCampaignPerformanceWithLabels(
          String(account.id), 
          filter.startDate, 
          filter.endDate,
          aggregationLevel
        );
        
        if (result.success && result.data) {
          const parsedData = this.parseCampaignPerformanceDataWithLabels(result.data);
          log.info('MSAds', `Parsed ${parsedData.length} rows with labels for account ${account.id}`);
          
          log.info('MSAds', `Filtering rows against date range: ${filter.startDate} to ${filter.endDate}`);
          let logCounter = 0;
          const MAX_DATE_LOGS = 5;

          for (const row of parsedData) {
            
            const rowDateStr = row.TimePeriod; // Can be '2024-11-05' OR '11/5/2024 12:00:00 AM|12'
            let comparableDateStr: string | null = null;
            let hourPart: string | undefined = undefined;

            // Check for HOURLY format first
            if (rowDateStr.includes('|')) {
              // Format is 'MM/DD/YYYY HH:MM:SS AM/PM|H'
              const parts = rowDateStr.split('|');
              const dateTimePart = parts[0]; // '11/5/2024 12:00:00 AM'
              hourPart = parts[1]; // '12'
              
              const datePart = dateTimePart.split(' ')[0]; // '11/5/2024'
              const dateParts = datePart.split('/');
              
              if (dateParts.length === 3) {
                comparableDateStr = `${dateParts[2]}-${dateParts[0].padStart(2, '0')}-${dateParts[1].padStart(2, '0')}`; // '2024-11-05'
              }

            } else if (rowDateStr.includes('-')) {
              // Format is DAILY 'YYYY-MM-DD'
              comparableDateStr = rowDateStr; // '2024-11-05'
            
            } else if (rowDateStr.includes('/')) {
              // Format is DAILY 'MM/DD/YYYY' (fallback just in case)
              const dateParts = rowDateStr.split('/');
              if (dateParts.length === 3) {
                comparableDateStr = `${dateParts[2]}-${dateParts[0].padStart(2, '0')}-${dateParts[1].padStart(2, '0')}`;
              }
            }
           
            if (!comparableDateStr) {
              if (logCounter < MAX_DATE_LOGS) {
                log.warn('MSAds', `Skipping row with unhandled date format: ${rowDateStr}`);
                logCounter++;
              }
              continue; // Skip this row
            }

            
            if (comparableDateStr >= filter.startDate && comparableDateStr <= filter.endDate) {
              
              if (logCounter < MAX_DATE_LOGS) {
                  log.info('MSAds', `Date MATCH: Row date '${comparableDateStr}' (Original: '${rowDateStr}') is in range [${filter.startDate}, ${filter.endDate}]`);
                  logCounter++;
              }

              const determinedSiteId = this.determineSiteIdFromCampaignName(row.CampaignName, siteLabels[0]?.client_id);
              const siteId = determinedSiteId || account.site_id;
              
              const siteInfo = siteId ? siteInfoMap.get(String(siteId)) : null;
              const websiteName = determinedSiteId ? 
                this.getWebsiteNameFromSiteId(determinedSiteId) : 
                (siteInfo ? siteInfo.websiteName : 'Unknown Website');

              const labels = this.parseCampaignLabels(row.CampaignLabels || '');
              
              // Use the correctly formatted YYYY-MM-DD string to create the Date object
              const rowDate = new Date(comparableDateStr + 'T00:00:00.00Z');

              const processedRow: ProcessedCampaignRowWithLabels = {
                data_date: rowDate,
                account_id: account.id,
                campaign_id: row.CampaignId,
                campaign_name: row.CampaignName,
                campaign_type: this.determineCampaignType(row.CampaignName),
                site_id: siteId,
                website: websiteName,
                clientId: siteInfo?.clientId ?? siteLabels[0]?.client_id ?? null,
                clientName: siteInfo?.clientName ?? siteLabels[0]?.client_name ?? null,
                impressions: Number(row.Impressions?.replace(/,/g, '') || 0),
                clicks: Number(row.Clicks?.replace(/,/g, '') || 0),
                cost: Number(row.Spend?.replace(/,/g, '') || 0),
                conversions: Number(row.Conversions?.replace(/,/g, '') || 0),
                conversion_value: Number(row.Revenue?.replace(/,/g, '') || 0),

                // NEW (Conversion Time) - Not available in MS Ads
                // We hardcode these to 0.
                conversionsByDate: 0,
                conversionValueByDate: 0,

                Tier: this.extractTierFromCampaignName(row.CampaignName),
                labels: labels,
                hour: hourPart 
              };

              allProcessedRows.push(processedRow);
            } else {
              // Date is not in range
              if (logCounter < MAX_DATE_LOGS) {
                log.info('MSAds', `Date NO MATCH: Row date '${comparableDateStr}' (Original: '${rowDateStr}') is NOT in range [${filter.startDate}, ${filter.endDate}]`);
                logCounter++;
              }
            }
          }
        }
      } catch (accountError) {
        log.error('MSAds', `Error fetching data for account ${account.id}:`, accountError);
      }
    }
    
    log.info('MSAds', `fetchCampaignDataFromAPIWithLabels processed ${allProcessedRows.length} total rows from API`);
    return allProcessedRows;
  } catch (error) {
    log.error('MSAds', 'Error fetching Microsoft Ads campaign data from API with labels:', error);
    return [];
  }
}

  /**
   * Per-campaign, per-day search impression share for Microsoft Ads.
   *
   * Added for the SEM Weekly Recap. Values arrive from Bing as percentages and are
   * normalized to 0..1 here so callers can mix them with Google's fractions.
   * Unavailable values ('--', blank, non-numeric) become null and must never be
   * treated as zero — a zero would drag a weighted average downward and invent a signal.
   */
  public async fetchCampaignImpressionShare(
    websiteId: string | undefined,
    clientId: string | undefined,
    startDate: string,
    endDate: string
  ): Promise<MicrosoftImpressionShareRow[]> {
    const out: MicrosoftImpressionShareRow[] = [];

    try {
      const siteLabels = await this.getSiteLabels(websiteId, clientId);
      const accounts = await this.getMicrosoftAdsAccounts(siteLabels);
      if (accounts.length === 0) return out;

      for (const account of accounts) {
        try {
          const result = await this.bingAdsService.getCampaignPerformanceWithImpressionShare(
            String(account.id),
            startDate,
            endDate
          );
          if (!result.success || !result.data) {
            log.warn('MSAds', `No impression share data for account ${account.id}: ${result.error ?? 'empty response'}`);
            continue;
          }

          const lines = result.data.split(/\r?\n/);
          const headerIndex = lines.findIndex((line) => line.includes('TimePeriod'));
          if (headerIndex === -1) {
            log.warn('MSAds', `Impression share CSV for account ${account.id} has no header row`);
            continue;
          }

          const headers = lines[headerIndex]!.replace(/"/g, '').split(',').map((h) => h.trim());

          for (let i = headerIndex + 1; i < lines.length; i++) {
            const line = lines[i]!.trim();
            if (line === '' || line.startsWith('"@') || line.startsWith('©')) continue;

            const values = this.parseCsvRow(line);
            if (values.length !== headers.length) continue;

            const row: Record<string, string> = {};
            headers.forEach((header, index) => { row[header] = values[index] ?? ''; });

            const date = this.normalizeReportDate(row.TimePeriod ?? '');
            if (!date || date < startDate || date > endDate) continue;

            out.push({
              date,
              campaignId: String(row.CampaignId ?? ''),
              campaignName: String(row.CampaignName ?? ''),
              labels: this.parseCampaignLabels(row.CampaignLabels ?? ''),
              cost: Number(String(row.Spend ?? '0').replace(/[$,]/g, '')) || 0,
              searchImprShare: this.parsePercentOrNull(row.ImpressionSharePercent),
              searchLostIsRank: this.parsePercentOrNull(row.ImpressionLostToRankAggPercent),
              searchLostIsBudget: this.parsePercentOrNull(row.ImpressionLostToBudgetPercent),
            });
          }
        } catch (error) {
          log.error('MSAds', `Impression share fetch failed for account ${account.id}:`, error);
        }
      }
    } catch (error) {
      log.error('MSAds', 'Impression share fetch failed:', error);
    }

    return out;
  }

  /**
   * Per-day Microsoft product performance, broken out by one or more of the shopping
   * feed's own fields — ProductType1..5, ProductCategory1..5, CustomLabel0..4, Brand.
   *
   * Added for the SEM Weekly Recap so its product tables can cover both platforms.
   * Conversions and revenue carry the same conversion-lag treatment the Google
   * shopping figures already have — mixing lag-adjusted Google revenue with raw
   * Microsoft revenue in one COS cell would understate Microsoft.
   *
   * Per-account failures are counted, not swallowed: the caller needs to tell an
   * account with no shopping activity from a report request that failed, because
   * merging a partial fetch understates every category it touches.
   *
   * `dimensionColumns` reaches the Bing report request verbatim, so callers must pass
   * values from a fixed allow-list rather than anything user-supplied.
   */
  public async fetchProductDimensionPerformance(
    websiteId: string | undefined,
    clientId: string | undefined,
    startDate: string,
    endDate: string,
    dimensionColumns: string[]
  ): Promise<MicrosoftProductDimensionResult> {
    const rows: MicrosoftProductDimensionRow[] = [];
    let accountsQueried = 0;
    let accountsFailed = 0;

    try {
      const siteLabels = await this.getSiteLabels(websiteId, clientId);
      const accounts = await this.getMicrosoftAdsAccounts(siteLabels);
      if (accounts.length === 0) {
        return { rows, accountsQueried: 0, accountsFailed: 0 };
      }

      for (const account of accounts) {
        accountsQueried++;
        try {
          const result = await this.bingAdsService.getProductDimensionPerformance(
            String(account.id),
            startDate,
            endDate,
            dimensionColumns
          );
          if (!result.success || !result.data) {
            log.warn('MSAds', `No product dimension data for account ${account.id}: ${result.error ?? 'empty response'}`);
            accountsFailed++;
            continue;
          }

          const parsed = this.parseProductDimensionCsv(
            result.data, String(account.id), startDate, endDate, dimensionColumns
          );
          if (parsed === null) {
            accountsFailed++;
            continue;
          }
          rows.push(...parsed);
        } catch (error) {
          log.error('MSAds', `Product dimension fetch failed for account ${account.id}:`, error);
          accountsFailed++;
        }
      }

      if (rows.length > 0) {
        const accountIds = [...new Set(rows.map((r) => r.accountId))];
        const lagMap = await SharedLagService.getInstance().getMicrosoftLagAdjustments(accountIds);
        const adjusted = SharedLagService.getInstance().applyLagAdjustments(
          // adType is always Shopping here: this report only covers product ads, so
          // the shopping lag curve is the right one for every row.
          rows.map((r) => ({ ...r, adType: 'SHOPPING' })),
          lagMap,
          'accountId',
          'adType',
          'date'
        );
        return {
          rows: adjusted.map((r) => ({
            date: r.date,
            accountId: r.accountId,
            values: r.values,
            impressions: r.impressions,
            clicks: r.clicks,
            cost: r.cost,
            conversions: Number(r.conversions ?? 0),
            conversionValue: Number(r.conversionValue ?? 0),
          })),
          accountsQueried,
          accountsFailed,
        };
      }
    } catch (error) {
      log.error('MSAds', 'Product dimension fetch failed:', error);
      // The loop never ran, or account resolution failed. Report it as a failure so
      // callers do not read an empty result as "this account sells nothing".
      if (accountsQueried === 0) accountsFailed++;
    }

    return { rows, accountsQueried, accountsFailed };
  }

  /**
   * Parse a ProductDimensionPerformanceReport CSV.
   *
   * Returns null — not an empty array — when the payload has no recognizable header,
   * which means the request failed rather than returned nothing.
   */
  private parseProductDimensionCsv(
    csv: string,
    accountId: string,
    startDate: string,
    endDate: string,
    dimensionColumns: string[]
  ): MicrosoftProductDimensionRow[] | null {
    // A report that succeeded with no rows is not a failure. When Bing answers Success with
    // a nil download URL, pollAndDownloadReport fabricates a placeholder CSV carrying the
    // CAMPAIGN report's header — 'Time period,Campaign name,Campaign Labels,...' — which a
    // product report can never return. Reading that as a parse failure told clients with no
    // Microsoft product activity that their data "could not be retrieved".
    if (csv.includes(EMPTY_REPORT_SENTINEL)) {
      log.info('MSAds', `Product dimension report for account ${accountId} contains no rows`);
      return [];
    }

    const lines = csv.split(/\r?\n/);
    // The real header row carries TimePeriod AND a metric — the report preamble mentions
    // TimePeriod-like text, so matching on the metric too avoids latching onto it.
    const headerIndex = lines.findIndex((line) => line.includes('TimePeriod') && line.includes('Spend'));
    if (headerIndex === -1) {
      log.warn('MSAds', `Product dimension CSV for account ${accountId} has no header row`);
      return null;
    }

    const headers = lines[headerIndex]!.replace(/"/g, '').split(',').map((h) => h.trim());
    const out: MicrosoftProductDimensionRow[] = [];

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line === '' || line.startsWith('"@') || line.startsWith('©')) continue;

      const values = this.parseCsvRow(line);
      if (values.length !== headers.length) continue;

      const row: Record<string, string> = {};
      headers.forEach((header, index) => { row[header] = values[index] ?? ''; });

      const date = this.normalizeReportDate(row.TimePeriod ?? '');
      if (!date || date < startDate || date > endDate) continue;

      const dimensionValues: Record<string, string> = {};
      for (const column of dimensionColumns) {
        dimensionValues[column] = (row[column] ?? '').trim();
      }

      out.push({
        date,
        accountId,
        values: dimensionValues,
        impressions: this.parseReportNumber(row.Impressions),
        clicks: this.parseReportNumber(row.Clicks),
        cost: this.parseReportNumber(row.Spend),
        conversions: this.parseReportNumber(row.Conversions),
        conversionValue: this.parseReportNumber(row.Revenue),
      });
    }

    return out;
  }

  /**
   * Bing writes money with thousands separators inside the quoted field
   * ("13,565.78"), so the separators must come out before Number().
   */
  private parseReportNumber(raw: string | undefined): number {
    if (raw === undefined) return 0;
    const cleaned = raw.replace(/[$,%\s]/g, '');
    if (cleaned === '' || cleaned === '--') return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  /** Bing reports percentages; convert to a 0..1 fraction, or null when unavailable. */
  private parsePercentOrNull(raw: string | undefined): number | null {
    if (raw === undefined) return null;
    const cleaned = raw.replace(/[%,\s]/g, '');
    if (cleaned === '' || cleaned === '--') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n / 100 : null;
  }

  /** Bing TimePeriod arrives as 'YYYY-MM-DD' or 'M/D/YYYY'; normalize to ISO. */
  private normalizeReportDate(raw: string): string | null {
    const value = raw.trim();
    if (value === '') return null;
    if (value.includes('-')) return value.split(' ')[0] ?? null;
    if (value.includes('/')) {
      const parts = value.split(' ')[0]!.split('/');
      if (parts.length !== 3) return null;
      return `${parts[2]}-${parts[0]!.padStart(2, '0')}-${parts[1]!.padStart(2, '0')}`;
    }
    return null;
  }


async fetchMicrosoftAdsDataWithLabels(filter: AdPlatformFilters, options: MicrosoftAdsDataOptions = {}): Promise<any[]> {
  try {
    log.info('MSAds', `Fetching Microsoft Ads data with labels for clientId: ${filter.clientId}, websiteId: ${filter.websiteId}`);
    
    // Destructure specificAccountId from options
    const { aggregationLevel = 'Daily', specificAccountId } = options;

    const siteLabels = await this.getSiteLabels(filter.websiteId, filter.clientId);
    if (siteLabels.length === 0) {
      log.info('MSAds', 'No sites found');
      return [];
    }

    let accounts = await this.getMicrosoftAdsAccounts(siteLabels);

    // Apply specific account filtering if provided (used for connection testing)
    if (specificAccountId) {
      log.info('MSAds', `Filtering for specific account ID: ${specificAccountId}`);
      accounts = accounts.filter(acc => String(acc.id) === String(specificAccountId));
    }

    if (accounts.length === 0) {
      log.info('MSAds', 'No Microsoft Ads accounts found');
      return [];
    }

    log.info('MSAds', `Found ${accounts.length} Microsoft Ads accounts`);

    const campaignData = await this.fetchCampaignDataFromAPIWithLabels(
      accounts, 
      filter, 
      siteLabels,
      aggregationLevel
    );
    log.info('MSAds', `Retrieved ${campaignData.length} campaign data rows from API with labels`);

    if (campaignData.length === 0) {
      return [];
    }

    const formattedData = this.formatDataForOutputWithLabels(campaignData, filter, siteLabels);

    log.info('MSAds', `Formatted data count: ${formattedData.length}`);
    
    const filteredResults = this.filterAndCategorizeCampaignsByLabels(
      formattedData, 
    );
    
    log.info('MSAds', `After label filtering: ${filteredResults.length} data points`);


    const siteFilteredResults = await this.applySiteLabelFilter(
      filteredResults, 
      filter.websiteId,
      filter.clientId,
    );
    
    log.info('MSAds', `Final results after site filtering: ${siteFilteredResults.length}`);

    return siteFilteredResults;
  } catch (error) {
    log.error('MSAds', 'Error in fetchMicrosoftAdsDataWithLabels:', error);
    return [];
  }
}









/**
 * Parse campaign labels from a comma-separated string
 */
private parseCampaignLabels(labelsString: string): string[] {
  if (!labelsString || labelsString.trim() === '') {
    return [];
  }
  
  return labelsString
    .split(';')
    .map(label => label.trim())
    .filter(label => label.length > 0);
}

/**
 * Parse CSV campaign performance data from Bing Ads API with labels
 */
private parseCampaignPerformanceDataWithLabels(csvData: string): any[] {
  try {
    const lines = csvData.split(/\r?\n/);
    let headerIndex = -1;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      // Look for TimePeriod
      if (line.includes('TimePeriod')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      log.error('MSAds', 'Could not find header row in CSV data');
      return [];
    }

    
    const headers = lines[headerIndex]!.replace(/"/g, '').split(',').map(h => h.trim());

    const rows: any[] = [];

    log.info('MSAds', 'Found headers:', headers);
    
    for (let i = headerIndex + 1; i < lines.length; i++) {
      const trimmedLine = lines[i]!.trim();
      if (trimmedLine.startsWith('"@') || trimmedLine.startsWith('©') || trimmedLine === '') continue;

      const values = this.parseCsvRow(trimmedLine);

      if (values.length === headers.length) {
        const row = headers.reduce((obj: any, header: string, index: number) => {
          obj[header] = values[index] || '';
          return obj;
        }, {});
        rows.push(row);
      } else if (trimmedLine) {
        log.warn('MSAds', `Skipping row with mismatched column count. Expected ${headers.length}, got ${values.length}. Row: ${trimmedLine}`);
      }
    }

    log.info('MSAds', `Parsed ${rows.length} rows from CSV data with labels`);
    
    if (rows.length > 0) {
      const sampleWithLabels = rows.filter(row => row.CampaignLabels && row.CampaignLabels.trim() !== '').slice(0, 3);
      log.info('MSAds', 'Sample rows with labels:', sampleWithLabels.map(row => ({
        campaign: row.CampaignName,
        labels: row.CampaignLabels,
        
        date: row.TimePeriod // Log the raw date
      })));
    }
    
    return rows;
  } catch (error) {
    log.error('MSAds', 'Error parsing CSV data with labels:', error);
    return [];
  }
}

  /**
   * Parse CSV campaign performance data from Bing Ads API
   */
  private parseCampaignPerformanceData(csvData: string): any[] {
    try {
        const lines = csvData.split(/\r?\n/);
        let headerIndex = -1;

        // Find the header row
        for (let i = 0; i < lines.length; i++) {
            if (lines[i]!.trim().startsWith('"TimePeriod"')) {
                headerIndex = i;
                break;
            }
        }

        if (headerIndex === -1) {
            log.error('MSAds', 'Could not find header row in CSV data');
            return [];
        }

        const headers = lines[headerIndex]!.replace(/"/g, '').split(',');
        const rows: any[] = [];

        for (let i = headerIndex + 1; i < lines.length; i++) {
            const trimmedLine = lines[i]!.trim();
            if (trimmedLine.startsWith('"@') || trimmedLine.startsWith('©') || trimmedLine === '') continue;

            const values = this.parseCsvRow(trimmedLine); // Use robust CSV row parser

            if (values.length === headers.length) {
                const row = headers.reduce((obj: any, header: string, index: number) => {
                    obj[header] = values[index];
                    return obj;
                }, {});
                rows.push(row);
            } else if (trimmedLine) {
                log.warn('MSAds', `Skipping row with mismatched column count. Expected ${headers.length}, got ${values.length}. Row: ${trimmedLine}`);
            }
        }

        log.info('MSAds', `Parsed ${rows.length} rows from CSV data`);
        return rows;
    } catch (error) {
        log.error('MSAds', 'Error parsing CSV data:', error);
        return [];
    }
}





/**
 * Robustly parse a single row of a CSV file, handling commas inside quotes.
 */
private parseCsvRow(rowString: string): string[] {
    const values: string[] = [];
    let currentVal = '';
    let inQuotes = false;

    for (let i = 0; i < rowString.length; i++) {
        const char = rowString[i];

        if (char === '"') {
            inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
            values.push(currentVal);
            currentVal = '';
        } else {
            currentVal += char;
        }
    }
    values.push(currentVal); // Add the last value

    return values;
}

  /**
   * Generate a consistent campaign ID from campaign name and account ID
   */
  private generateCampaignId(campaignName: string, accountId: string): string {
    // Create a simple hash-like ID from campaign name and account
    const combined = `${accountId}_${campaignName}`;
    let hash = 0;
    for (let i = 0; i < combined.length; i++) {
      const char = combined.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString();
  }

  /**
   * Determine campaign type from campaign name
   */
  private determineCampaignType(campaignName: string): string {
    if (campaignName.toLowerCase().includes('shopping')) {
      return 'SHOPPING';
    }
    return 'TEXT/OTHER';
  }

  /**
   * Apply client-specific data processing logic
   */
  private applyClientSpecificProcessing(data: any[], filter: AdPlatformFilters): any[] {
    // Client 1389 (Weaver Leather) special handling
    if (filter.clientId === '1389') {
      return this.processWeaverLeatherData(data, filter.websiteId);
    }
    
    return data;
  }




/**
   * Determine site ID from campaign name for MonkeySports edge case
   */
private determineSiteIdFromCampaignName(campaignName: string, clientId: any): number | null {
  // MonkeySports edge case - single Microsoft Ads account serving multiple sites
  if (String(clientId) === '1318') {
    const campaignLower = campaignName.toLowerCase();
    
    if (campaignLower.includes('hockeymonkey.ca')) {
      return 4509; // HockeyMonkey.CA
    }
    if (campaignLower.includes('baseballmonkey')) {
      return 4507; // BaseballMonkey
    }
    if (campaignLower.includes('goaliemonkey')) {
      return 4506; // GoalieMonkey
    }
    if (campaignLower.includes('hockeymonkey')) {
      return 4505; // HockeyMonkey
    }
    if (campaignLower.includes('lacrossemonkey')) {
      return 4508; // LacrosseMonkey
    }
  }
  


  return null;
}

/**
 * Get website name from site ID for MonkeySports edge case
 */
private getWebsiteNameFromSiteId(siteId: number): string {
  const siteMapping: { [key: number]: string } = {
    4507: 'BaseballMonkey',
    4506: 'GoalieMonkey', 
    4505: 'HockeyMonkey',
    4509: 'HockeyMonkey CA',
    4508: 'LacrosseMonkey'
  };
  
  return siteMapping[siteId] || 'Unknown Website';
}


  /**
   * Process Weaver Leather data with website filtering
   */
  private processWeaverLeatherData(data: any[], websiteId?: string): any[] {
    log.info('MSAds', `Processing Weaver Leather data for websiteId: ${websiteId}, data count: ${data.length}`);
    
    const isWeaverLeatherClient = data.some(item => {
      const campaignName = item.campaignName || item.campaign_name || '';
      return campaignName.includes('(LC)') || campaignName.includes('(LS)') || 
             campaignName.includes(': LC ') || campaignName.includes(': LS ');
    });

    log.info('MSAds', `Is Weaver Leather client detected: ${isWeaverLeatherClient}`);

    if (!isWeaverLeatherClient) {
      return data;
    }

    // For Weaver Leather, we need to filter each record based on its campaign pattern and assign correct websiteId
    let filteredData = data.map(item => {
      const campaignName = item.campaignName || item.campaign_name || '';
      
      // Determine which website this campaign belongs to based on pattern
      if (campaignName.includes('(LC)') || campaignName.includes(': LC ')) {
        // This is a Leather Supply campaign
        return {
          ...item,
          websiteId: 4553,
          websiteName: 'Weaver Leather Supply'
        };
      } else if (campaignName.includes('(LS)') || campaignName.includes(': LS ')) {
        // This is a Livestock campaign
        return {
          ...item,
          websiteId: 4609,
          websiteName: 'Weaver Livestock'
        };
      }
      
      // If no pattern matches, keep original
      return item;
    }).filter(item => {
      // If a specific website is selected, only return campaigns for that website
      if (websiteId && websiteId !== 'ALL') {
        return String(item.websiteId) === String(websiteId);
      }
      
      // For 'ALL', return all campaigns (they now have correct websiteId assigned)
      return true;
    });

    // If 'ALL' is selected, halve all metrics to avoid double-counting
    if (websiteId === 'ALL') {
      log.info('MSAds', 'Halving metrics for ALL websites view');
      
      filteredData = filteredData.map(item => ({
        ...item,
        cost: (item.cost || 0) / 2,
        clicks: (item.clicks || 0) / 2,
        conversions: (item.conversions || 0) / 2,
        conversionValue: (item.conversionValue || 0) / 2,
        conversion_value: (item.conversion_value || 0) / 2,
        impressions: (item.impressions || 0) / 2
      }));
      
      log.info('MSAds', 'Halved all metrics for ALL view');
    }

    log.info('MSAds', `After Weaver Leather processing: ${filteredData.length} records`);
    
    return filteredData;
  }

  /**
   * Aggregate data by date for metrics & vitals
   */
  private aggregateByDate(data: any[]): AdMetrics[] {
    const dateMap = new Map<string, AdMetrics>();

    data.forEach(item => {
      const date = item.date;
      if (!dateMap.has(date)) {
        dateMap.set(date, {
          date,
          impressions: 0,
          clicks: 0,
          cost: 0,
          conversions: 0,
          conversionValue: 0,
          accountId: undefined
        });
      }

      const existing = dateMap.get(date)!;
      existing.impressions += item.impressions || 0;
      existing.clicks += item.clicks || 0;
      existing.cost += item.cost || 0;
      existing.conversions += item.conversions || 0;
      existing.conversionValue += item.conversion_value || item.conversionValue || 0;
    });

    // Calculate derived metrics for each date
    const results = Array.from(dateMap.values());
    results.forEach(metric => {
      const derivedMetrics = this.calculateDerivedMetrics(metric);
      Object.assign(metric, derivedMetrics);
    });

    return results.sort((a, b) => a.date.localeCompare(b.date));
  }




  
  /**
   * Get site labels
   */
  private async getSiteLabels(websiteId?: string, clientId?: string): Promise<any[]> {
    try {
      let query = `
        SELECT s.id, s.name, s.label_name, s.client_id, c.name as client_name
        FROM websites s
        LEFT JOIN clients c ON s.client_id = c.id
        WHERE 1=1
      `;
      const params: any[] = [];
      
      if (websiteId && websiteId !== 'ALL') { 
        query += ' AND s.id = ?'; 
        params.push(websiteId); 
      } else if (clientId) { 
        query += ' AND s.client_id = ?'; 
        params.push(clientId); 
      }
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
      return rows;
    } catch (error) { 
      log.error('MSAds', 'Error fetching site labels:', error); 
      return []; 
    }
  }

  /**
   * Get Microsoft Ads accounts
   */
  
  private async getMicrosoftAdsAccounts(siteLabels: any[]): Promise<any[]> {
    try {
      if (siteLabels.length === 0) {
        log.info('MSAds', 'getMicrosoftAdsAccounts called with empty siteLabels');
        return [];
      }
      
      const siteIds = [...new Set(siteLabels.map(site => site.id).filter(id => id != null))];
      if (siteIds.length === 0) {
        log.info('MSAds', 'No valid site IDs found in siteLabels');
        return [];
      }
      
      const siteIdsPlaceholder = siteIds.map(() => '?').join(',');
      const clientId = siteLabels[0]?.client_id;
      
      let query = `SELECT * FROM bing_accounts WHERE site_id IN (${siteIdsPlaceholder}) AND start_date IS NOT NULL AND CAST(start_date AS CHAR) != '<NA>'`;
      if (String(clientId) === '1327') { 
        query = `SELECT * FROM bing_accounts WHERE site_id IN (${siteIdsPlaceholder})`;
      }
      
      const [rows] = await argosPool.query<RowDataPacket[]>(query, siteIds);
      
      const uniqueAccounts = new Map<string, any>();
      
      rows.forEach(row => {
        const accountId = String(row.id);
        if (!uniqueAccounts.has(accountId)) {
          uniqueAccounts.set(accountId, row);
        }
      });
      
      const dedupedAccounts = Array.from(uniqueAccounts.values());
      log.info('MSAds', `Found ${rows.length} account-site combinations, deduplicated to ${dedupedAccounts.length} unique accounts`);
      
      return dedupedAccounts;
    } catch (error) { 
      log.error('MSAds', 'Error fetching Microsoft Ads accounts:', error); 
      return []; 
    }
  }




   /**
   * Extract tier from campaign name
   */
   private extractTierFromCampaignName(campaignName: string): string {
    if (!campaignName) return 'COS Tier B';
    
        
    // Updated Brand detection to look for the exact string "[SB] Tier Brand:"
    // as requested, to avoid matching other variations of "Brand".
    const isBrand = /\[SB\] Tier Brand:/i.test(campaignName);

    if (isBrand) {
           return 'Brand';
    }

    // The rest of the tier detection logic remains the same.
    if (campaignName.includes('Tier A:')) {
           return 'COS Tier A';
    } 
    if (campaignName.includes('Tier B:')) {
            return 'COS Tier B';
    } 
    if (campaignName.includes('Tier C:')) {
          return 'COS Tier C';
    } 
    if (
      campaignName.includes('Tier ExCOS:') || 
      campaignName.includes('Tier Test:') || 
      campaignName.includes('Tier NoCOS:')
    ) {
       return 'ExCOS';
    } 
    
    if (!campaignName.includes('[SB]')) {
        return 'Non StatBid';
    } 
    
       return 'COS Tier B'; // Default
  }



  /**
   * Calculate derived metrics
   */
  private calculateDerivedMetrics(baseMetrics: {
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    conversionValue: number;
  }): any {
    const { impressions, clicks, cost, conversions, conversionValue } = baseMetrics;
    
    const ctr = impressions > 0 ? clicks / impressions : 0;
    const cpc = clicks > 0 ? cost / clicks : 0;
    const cpm = impressions > 0 ? (cost / impressions) * 1000 : 0;
    const convRate = clicks > 0 ? conversions / clicks : 0;
    const aov = conversions > 0 ? conversionValue / conversions : 0;
    const vpc = clicks > 0 ? conversionValue / clicks : 0;
    const cpa = conversions > 0 ? cost / conversions : 0;
    const cos = conversionValue > 0 ? cost / conversionValue : 0;
    const roas = cost > 0 ? conversionValue / cost : 0;
    
    return { ctr, cpc, cpm, convRate, aov, vpc, cpa, cos, roas };
  }

  /**
   * Calculate comparison dates based on current period and comparison type
   */
  private calculateComparisonDates(startDate: string, endDate: string, comparison: string): { startDate: string; endDate: string } {
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    let comparisonStartDate: Date;
    let comparisonEndDate: Date;
    
    switch (comparison) {
      case 'month':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setMonth(start.getMonth() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setMonth(end.getMonth() - 1);
        break;
        
      case 'week':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setDate(start.getDate() - 7);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setDate(end.getDate() - 7);
        break;
        
      case 'two_years':
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 2);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 2);
        break;
        
      case 'prev_period':
        const duration = end.getTime() - start.getTime();
        comparisonEndDate = new Date(start.getTime() - 24 * 60 * 60 * 1000);
        comparisonStartDate = new Date(comparisonEndDate.getTime() - duration);
        break;
        
      default: // year
        comparisonStartDate = new Date(start);
        comparisonStartDate.setFullYear(start.getFullYear() - 1);
        comparisonEndDate = new Date(end);
        comparisonEndDate.setFullYear(end.getFullYear() - 1);
    }

    return {
      startDate: comparisonStartDate.toISOString().split('T')[0]!,
      endDate: comparisonEndDate.toISOString().split('T')[0]!
    };
  }

  /**
   * Format date
   */
  private formatDate(date: Date | string): string {
    if (date instanceof Date) {
      return date.toISOString().split('T')[0]!;
    }
    
    if (typeof date === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return date;
      }
      
      try {
        const dateObj = new Date(date);
        return dateObj.toISOString().split('T')[0]!;
      } catch (e) {
        log.error('data', `Error formatting date: ${date}`, e);
        return date;
      }
    }
    
    return String(date);
  }

/**
 * Filter and categorize campaigns based on labels
 * - Campaigns with exclude: completely excluded
 * - Campaigns with reporting_: included with prefix stripped
 * - Campaigns without either: categorized as "Uncategorized"
 * - Extracts site_ labels for site-based filtering
 */
private filterAndCategorizeCampaignsByLabels(data: any[], forLabelManagement: boolean = false): any[] {
  log.info('MSAds', `Filtering ${data.length} campaigns by labels (forLabelManagement: ${forLabelManagement})`);
  
  const result: any[] = [];
  let excludedCount = 0;
  let reportingCount = 0;
  let uncategorizedCount = 0;

  data.forEach(item => {
    const campaignLabels = item.labels || [];
    
    // Check for exclude labels
    const hasExcludeLabel = campaignLabels.some((label: string) => 
      label.startsWith('exclude')
    );
    
    // For label management, DO NOT skip excluded campaigns
    if (hasExcludeLabel && !forLabelManagement) {
      excludedCount++;
      return; // Skip this campaign only for reporting, not for label management
    }

    // Extract reporting_ labels
    const reportingLabels = campaignLabels
      .filter((label: string) => label.startsWith('reporting_'))
      .map((label: string) => label.replace('reporting_', ''));

    // Extract site_ labels
    const siteLabels = campaignLabels
      .filter((label: string) => label.startsWith('site_'))
      .map((label: string) => label.replace('site_', ''));

    // Determine the primary site label (take first one if multiple)
    const siteLabel = siteLabels.length > 0 ? siteLabels[0] : null;

    if (reportingLabels.length > 0) {
      // Campaign has reporting labels - create entry for each label
      reportingLabels.forEach((processedLabel: string) => {
        reportingCount++;
        result.push({
          ...item,
          processedLabel: processedLabel,
          siteLabel: siteLabel,
          isUncategorized: false
        });
      });
    } else {
      // Campaign has no reporting labels - categorize as Uncategorized
      uncategorizedCount++;
      result.push({
        ...item,
        processedLabel: 'Uncategorized',
        siteLabel: siteLabel,
        isUncategorized: true
      });
    }
  });

  log.info('MSAds', 'Label filtering complete:');
  log.info('data', `  - Excluded (exclude): ${excludedCount}`);
  log.info('data', `  - Reporting campaigns: ${reportingCount}`);
  log.info('data', `  - Uncategorized campaigns: ${uncategorizedCount}`);
  log.info('data', `  - Total output records: ${result.length}`);

  return result;
}

/**
 * Apply site label filtering based on selected website
 * Filters campaigns to match the selected website's ID via site_ labels
 * ONLY applies to specific clients: 1389 (Weaver) and 1318 (MonkeySports)
 */
private async applySiteLabelFilter(data: any[], websiteId?: string, clientId?: string, mode: 'strict' | 'inclusive' = 'strict'): Promise<any[]> {
  // Check if this client requires site label filtering
  const requiresSiteFiltering = clientId === '1389' || clientId === '1318';
  
  if (!requiresSiteFiltering) {
    log.info('MSAds', `Client ${clientId} does not require site label filtering, returning all data`);
    return data;
  }

  log.info('MSAds', `Client ${clientId} requires site label filtering`);

  // Handle "ALL" websites case
  if (!websiteId || websiteId === 'ALL') {
    log.info('MSAds', `Filtering for ALL websites of client ${clientId}`);
    
    // Get all website IDs for this client
    const query = `
      SELECT id FROM websites WHERE client_id = ?
    `;
    const [rows] = await argosPool.query<RowDataPacket[]>(query, [clientId]);
    const clientWebsiteIds = rows.map(row => String(row.id));
    
    log.info('MSAds', `Found ${clientWebsiteIds.length} websites for client ${clientId}:`, clientWebsiteIds);
    
    // Filter campaigns that have site_ labels matching any of the client's websites
    const filtered = data.filter(item => {
      const siteLabel = item.siteLabel;
      
      if (siteLabel) {
         return clientWebsiteIds.includes(siteLabel);
      }
      
      // Fallback: If siteLabel is missing (historical data), check if we derived a valid websiteId from campaign name
      if (item.websiteId) {
         return clientWebsiteIds.includes(String(item.websiteId));
      }
      
      return false;
    });
    
    log.info('MSAds', `Site filtering for ALL websites: ${data.length} -> ${filtered.length} campaigns`);
    return filtered;
  }

  // Handle specific website
  log.info('MSAds', `Applying site label filter for websiteId: ${websiteId} in '${mode}' mode`);
  
  const campaignsWithSiteLabel = data.filter(item => item.siteLabel).length;
  const campaignsWithoutSiteLabel = data.length - campaignsWithSiteLabel;
  
  log.info('MSAds', `Campaigns with site_ label: ${campaignsWithSiteLabel}`);
  log.info('MSAds', `Campaigns without site_ label: ${campaignsWithoutSiteLabel}`);
  
  const filtered = data.filter(item => {
    const siteLabel = item.siteLabel;
    
    if (mode === 'inclusive') {
      // For label management: include if it has no site label OR the label matches
      return !siteLabel || siteLabel === websiteId;
    } else {
      // Strict mode for reporting: must have a site label AND it must match
      if (siteLabel) {
        return siteLabel === websiteId;
      }
      
      // Fallback: If siteLabel is missing (historical data), check if we derived a valid websiteId from campaign name
      // This ensures we don't drop historical data that lost its labels
      if (item.websiteId) {
        return String(item.websiteId) === String(websiteId);
      }
      
      return false;
    }
  });

  log.info('MSAds', `Site filtering: ${data.length} -> ${filtered.length} campaigns`);
  
  return filtered;
}



/**
 * Format data for output with labels
 */
private formatDataForOutputWithLabels(campaignData: ProcessedCampaignRowWithLabels[], filter: AdPlatformFilters, siteLabels: any[]): any[] {
  
  log.info('MSAds', `formatDataForOutputWithLabels: Processing ${campaignData.length} input rows`);
  
  if (campaignData.length === 0) {
    log.info('MSAds', 'formatDataForOutputWithLabels: No data to process');
    return [];
  }
  
  // Log input totals
  const inputTotalCost = campaignData.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const inputTotalClicks = campaignData.reduce((sum, row) => sum + (Number(row.clicks) || 0), 0);
  const inputTotalConversions = campaignData.reduce((sum, row) => sum + (Number(row.conversions) || 0), 0);
  const inputTotalRevenue = campaignData.reduce((sum, row) => sum + (Number(row.conversion_value) || 0), 0);
  
  log.info('MSAds', `formatDataForOutputWithLabels input totals: Cost=${inputTotalCost.toFixed(2)}, Clicks=${inputTotalClicks}, Conversions=${inputTotalConversions.toFixed(2)}, Revenue=${inputTotalRevenue.toFixed(2)}`);
  
  // Track Brand campaigns specifically
  let brandCampaignCount = 0;
  let brandTotalCost = 0;
  let brandTotalRevenue = 0;
  
  // Process ALL rows without any filtering
  const results = campaignData.map((row, index) => {
    // Log any rows that might have issues
    if (!row.campaign_name || !row.data_date) {
      log.info('MSAds', `Row ${index} has missing data: campaign_name=${row.campaign_name}, data_date=${row.data_date}`);
    }
    
    const adType = row.campaign_type === 'SHOPPING' ? 'Shopping' : 'Text';
    // The tier is already correctly set in row.Tier from the fetchCampaignDataFromAPIWithLabels method.
    // This avoids redundant or conflicting logic here.
    const tier = row.Tier || 'COS Tier B';
    
    // Track Brand campaigns
    if (tier === 'Brand') {
      brandCampaignCount++;
      brandTotalCost += row.cost || 0;
      brandTotalRevenue += row.conversion_value || 0;
    }
    
    // Ensure all numeric values are properly converted
    const impressions = Number(row.impressions || 0); 
    const clicks = Number(row.clicks || 0); 
    const cost = Number(row.cost || 0); 
    const conversions = Number(row.conversions || 0); 
    const conversionValue = Number(row.conversion_value || 0);
    
    const derivedMetrics = this.calculateDerivedMetrics({
      impressions, clicks, cost, conversions, conversionValue
    });
    
    const formattedDate = this.formatDate(row.data_date);
    
    return {
      date: formattedDate, 
      hour: row.hour ? Number(row.hour) : undefined,
      platform: 'microsoft',
      channel: 'Microsoft Ads', 
      campaignId: String(row.campaign_id), 
      campaignName: row.campaign_name,
      labels: row.labels || [],
      adGroupId: null, 
      adGroupName: null, 
      adType: adType, 
      tier: tier, 
      device: 'ALL', 
      websiteId: String(row.site_id),
      websiteName: row.website, 
      clientId: String(row.clientId ?? 'UNKNOWN_CLIENT_ID'), 
      clientName: row.clientName ?? 'Unknown Client', 
      accountId: String(row.account_id),
      impressions, 
      clicks, 
      cost, 
      conversions, 
      conversionValue,
      ...derivedMetrics
    };
  });
  
  // Log output totals
  const outputTotalCost = results.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const outputTotalClicks = results.reduce((sum, row) => sum + (Number(row.clicks) || 0), 0);
  const outputTotalConversions = results.reduce((sum, row) => sum + (Number(row.conversions) || 0), 0);
  const outputTotalRevenue = results.reduce((sum, row) => sum + (Number(row.conversionValue) || 0), 0);
  
  // Log by tier for output debugging
  const outputTierTotals = results.reduce((acc, row) => {
    const tier = row.tier || 'Unknown';
    if (!acc[tier]) {
      acc[tier] = { cost: 0, clicks: 0, conversions: 0, revenue: 0, count: 0 };
    }
    acc[tier].cost += row.cost || 0;
    acc[tier].clicks += row.clicks || 0;
    acc[tier].conversions += row.conversions || 0;
    acc[tier].revenue += row.conversionValue || 0;
    acc[tier].count += 1;
    return acc;
  }, {} as any);
  
  log.info('MSAds', `formatDataForOutputWithLabels output totals: Cost=${outputTotalCost.toFixed(2)}, Clicks=${outputTotalClicks}, Conversions=${outputTotalConversions.toFixed(2)}, Revenue=${outputTotalRevenue.toFixed(2)}`);
  log.info('MSAds', 'Output totals by tier:', outputTierTotals);
  log.info('MSAds', `formatDataForOutputWithLabels processed ${results.length} rows without filtering`);
  
  return results;
}

/**
 * Format data for output
 */
private formatDataForOutput(campaignData: ProcessedCampaignRow[], filter: AdPlatformFilters, siteLabels: any[]): any[] {
  log.info('MSAds', `formatDataForOutput: Processing ${campaignData.length} input rows`);
  
  if (campaignData.length === 0) {
    log.info('MSAds', 'formatDataForOutput: No data to process');
    return [];
  }
  
  // Log input totals
  const inputTotalCost = campaignData.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const inputTotalClicks = campaignData.reduce((sum, row) => sum + (Number(row.clicks) || 0), 0);
  const inputTotalConversions = campaignData.reduce((sum, row) => sum + (Number(row.conversions) || 0), 0);
  const inputTotalRevenue = campaignData.reduce((sum, row) => sum + (Number(row.conversion_value) || 0), 0);
  
  log.info('MSAds', `formatDataForOutput input totals: Cost=${inputTotalCost.toFixed(2)}, Clicks=${inputTotalClicks}, Conversions=${inputTotalConversions.toFixed(2)}, Revenue=${inputTotalRevenue.toFixed(2)}`);
  
  // Track Brand campaigns specifically
  let brandCampaignCount = 0;
  let brandTotalCost = 0;
  let brandTotalRevenue = 0;
  
  // Process ALL rows without any filtering
  const results = campaignData.map((row, index) => {
    // Log any rows that might have issues
    if (!row.campaign_name || !row.data_date) {
      log.info('MSAds', `Row ${index} has missing data: campaign_name=${row.campaign_name}, data_date=${row.data_date}`);
    }
    
    const adType = row.campaign_type === 'SHOPPING' ? 'Shopping' : 'Text';
    // The tier is already correctly set in row.Tier from the fetchCampaignDataFromAPI method.
    // This avoids redundant or conflicting logic here.
    const tier = row.Tier || 'COS Tier B';
    
    // Track Brand campaigns
    if (tier === 'Brand') {
      brandCampaignCount++;
      brandTotalCost += row.cost || 0;
      brandTotalRevenue += row.conversion_value || 0;
    }
    
    // Ensure all numeric values are properly converted
    const impressions = Number(row.impressions || 0); 
    const clicks = Number(row.clicks || 0); 
    const cost = Number(row.cost || 0); 
    const conversions = Number(row.conversions || 0); 
    const conversionValue = Number(row.conversion_value || 0);
    
    const derivedMetrics = this.calculateDerivedMetrics({
      impressions, clicks, cost, conversions, conversionValue
    });
    
    const formattedDate = this.formatDate(row.data_date);
    
    return {
      date: formattedDate, 
      platform: 'microsoft',
      channel: 'Microsoft Ads', 
      campaignId: String(row.campaign_id), 
      campaignName: row.campaign_name,
      labels: [], // Regular method doesn't include labels
      adGroupId: null, 
      adGroupName: null, 
      adType: adType, 
      tier: tier, 
      device: 'ALL', 
      websiteId: String(row.site_id),
      websiteName: row.website, 
      clientId: String(row.clientId ?? 'UNKNOWN_CLIENT_ID'), 
      clientName: row.clientName ?? 'Unknown Client', 
      accountId: String(row.account_id),
      impressions, 
      clicks, 
      cost, 
      conversions, 
      conversionValue,
      ...derivedMetrics
    };
  });
  
  // Log output totals
  const outputTotalCost = results.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const outputTotalClicks = results.reduce((sum, row) => sum + (Number(row.clicks) || 0), 0);
  const outputTotalConversions = results.reduce((sum, row) => sum + (Number(row.conversions) || 0), 0);
  const outputTotalRevenue = results.reduce((sum, row) => sum + (Number(row.conversionValue) || 0), 0);
  
  // Log by tier for output debugging
  const outputTierTotals = results.reduce((acc, row) => {
    const tier = row.tier || 'Unknown';
    if (!acc[tier]) {
      acc[tier] = { cost: 0, clicks: 0, conversions: 0, revenue: 0, count: 0 };
    }
    acc[tier].cost += row.cost || 0;
    acc[tier].clicks += row.clicks || 0;
    acc[tier].conversions += row.conversions || 0;
    acc[tier].revenue += row.conversionValue || 0;
    acc[tier].count += 1;
    return acc;
  }, {} as any);
  
  log.info('MSAds', `formatDataForOutput output totals: Cost=${outputTotalCost.toFixed(2)}, Clicks=${outputTotalClicks}, Conversions=${outputTotalConversions.toFixed(2)}, Revenue=${outputTotalRevenue.toFixed(2)}`);
  log.info('MSAds', 'Output totals by tier:', outputTierTotals);
  log.info('MSAds', `formatDataForOutput processed ${results.length} rows without filtering`);
  
  return results;
}
}