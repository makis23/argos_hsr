import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { SameDaySpendFilters, SameDayHourlyData, SameDayCampaignData } from '@argos/types';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

export class SameDaySpendService {
  // We keep the Microsoft service, but Google's logic will be custom
  private readonly microsoftAdsService: SharedMicrosoftAdsService;

  constructor() {
    // Note: We no longer need SharedGoogleAdsService instance here
    this.microsoftAdsService = SharedMicrosoftAdsService.getInstance();
  }

  public async getSameDayData(filters: SameDaySpendFilters) {
    try {
      const comparisonDate = this.calculateComparisonDate(filters.selectedDay, filters.compareTo);
      
      // Calculate day status using the Pacific Time helper
      // This ensures the frontend gets a strict "True/False" based on Pacific Time
      const pacificTime = this.getCurrentPacificTime();
      const isToday = filters.selectedDay === pacificTime.dateStr;
      const maxCompletedHour = isToday ? pacificTime.hour - 1 : 23;

      const [currentData, comparisonData] = await Promise.all([
        this.fetchDayData(filters, filters.selectedDay, 'Hourly'), // Try hourly for current
        this.fetchDayData(filters, comparisonDate, 'Daily')      // Hint Daily for previous (MS respects this, Google ignores and gives Hourly)
      ]);

      // Process hourly data
      const hourlyData = this.processHourlyData(currentData, comparisonData, filters);
      
      // Process campaign data (now with Channel)
      const campaignData = this.processCampaignData(currentData, comparisonData, filters);

      return {
        hourlyData,
        campaignData,
        currentDay: filters.selectedDay,
        comparisonDay: comparisonDate,
        // NEW METADATA: Use these in frontend to control the label visibility
        isToday,
        maxCompletedHour
      };
    } catch (error) {
      log.error('same-day-spend', 'Error fetching same day data:', error);
      throw error;
    }
  }

  private calculateComparisonDate(selectedDay: string, compareTo: string): string {
    const currentDate = new Date(selectedDay);
    const currentWeekday = currentDate.getDay(); // 0 = Sunday, 1 = Monday, etc.
    let comparisonDate: Date;

    switch (compareTo) {
      case 'previous_day':
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 1);
        break;
      case '2_days_ago':
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 2);
        break;
      case '3_days_ago':
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 3);
        break;
      case 'previous_week':
        // Find the same weekday last week
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 7);
        break;
      case '2_weeks_ago':
        // Find the same weekday 2 weeks ago
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 14);
        break;
      case 'previous_year':
        // Find the same weekday in the previous year
        comparisonDate = this.findSameWeekdayLastYear(currentDate);
        break;
      case '2_years_ago':
        // Find the same weekday 2 years ago
        comparisonDate = this.findSameWeekday2YearsAgo(currentDate);
        break;
      default:
        comparisonDate = new Date(currentDate);
        comparisonDate.setDate(currentDate.getDate() - 1);
    }

    return comparisonDate.toISOString().split('T')[0]!;
  }

  private findSameWeekdayLastYear(date: Date): Date {
    const targetWeekday = date.getDay();
    const lastYear = date.getFullYear() - 1;
  
    const jan1LastYear = new Date(lastYear, 0, 1);
    const daysFromJan1 = Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 1).getTime()) / (1000 * 60 * 60 * 24));
  
    let comparisonDate = new Date(jan1LastYear);
    comparisonDate.setDate(comparisonDate.getDate() + daysFromJan1);
  
    while (comparisonDate.getDay() !== targetWeekday) {
      comparisonDate.setDate(comparisonDate.getDate() + 1);
    }
  
    return comparisonDate;
  }
  
  private findSameWeekday2YearsAgo(date: Date): Date {
    const targetWeekday = date.getDay();
    const twoYearsAgo = date.getFullYear() - 2;
  
    const jan1TwoYearsAgo = new Date(twoYearsAgo, 0, 1);
    const daysFromJan1 = Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 1).getTime()) / (1000 * 60 * 60 * 24));
  
    let comparisonDate = new Date(jan1TwoYearsAgo);
    comparisonDate.setDate(comparisonDate.getDate() + daysFromJan1);
  
    while (comparisonDate.getDay() !== targetWeekday) {
      comparisonDate.setDate(comparisonDate.getDate() + 1);
    }
  
    return comparisonDate;
  }

  private async fetchDayData(filters: SameDaySpendFilters, date: string, aggregationHint: 'Hourly' | 'Daily' = 'Hourly') {
    if (filters.platform === 'google') {
      // Use our new hourly fetcher for Google
      // For 'Daily' hint (comparison), we still fetch hourly and let the processor aggregate it.
      // This is because the 'reporting_' and 'site_' logic is built into this hourly fetcher.
      return await this.fetchGoogleAdsHourlyDataWithLabelLogic(filters, date);
    } else if (filters.platform === 'microsoft') {
        return await this.fetchMicrosoftAdsHourlyData(filters, date, aggregationHint);
    } else if (filters.platform === 'both') {
      // Fetch from both platforms and merge the results
      log.info('SameDaySpend', `Fetching data from BOTH platforms for ${date}`);
      
    
      const googleFilters = { ...filters, platform: 'google' as const };
      const microsoftFilters = { ...filters, platform: 'microsoft' as const };
      
    
      const googleLabels = filters.labels
        .filter(label => label.includes('(Google Ads)'))
        .map(label => label.replace(' (Google Ads)', ''));
      
      const microsoftLabels = filters.labels
        .filter(label => label.includes('(Microsoft Ads)'))
        .map(label => label.replace(' (Microsoft Ads)', ''));
      
      googleFilters.labels = googleLabels;
      microsoftFilters.labels = microsoftLabels;
      
      
      const googleAdFormats = filters.adFormats
        .map(format => {
          if (format === 'SHOPPING_GOOGLE') return 'SHOPPING';
          if (format === 'SHOPPING_MICROSOFT') return null;
          // Keep other Google-specific formats
          if (['SEARCH', 'DISPLAY', 'VIDEO', 'PERFORMANCE_MAX'].includes(format)) return format;
          return null;
        })
        .filter(format => format !== null) as string[];
      
      const microsoftAdFormats = filters.adFormats
        .map(format => {
          if (format === 'SHOPPING_MICROSOFT') return 'SHOPPING';
          if (format === 'SHOPPING_GOOGLE') return null;
          if (format === 'TEXT/OTHER') return 'TEXT/OTHER';
          return null;
        })
        .filter(format => format !== null) as string[];
      
      googleFilters.adFormats = googleAdFormats;
      microsoftFilters.adFormats = microsoftAdFormats;
      
      // Fetch data from both platforms in parallel
      const [googleData, microsoftData] = await Promise.all([
        googleLabels.length > 0 && googleAdFormats.length > 0 
          ? this.fetchGoogleAdsHourlyDataWithLabelLogic(googleFilters, date)
          : Promise.resolve([]),
        microsoftLabels.length > 0 && microsoftAdFormats.length > 0
          ? this.fetchMicrosoftAdsHourlyData(microsoftFilters, date, aggregationHint)
          : Promise.resolve([])
      ]);
      
      log.info('SameDaySpend', `Google data: ${googleData.length} records`);
      log.info('SameDaySpend', `Microsoft data: ${microsoftData.length} records`);
      
      // Merge the results
      const mergedData = [...googleData, ...microsoftData];
      
      log.info('SameDaySpend', `Merged data: ${mergedData.length} records`);
      
      return mergedData;
    }
    
    return [];
  }
  
  private async fetchMicrosoftAdsHourlyData(filters: SameDaySpendFilters, date: string, aggregationHint: 'Hourly' | 'Daily') {
    const platformFilter = {
      websiteId: filters.websiteId,
      clientId: filters.clientId,
      startDate: date,
      endDate: date,
      platform: filters.platform,
      comparison: 'year' as const,
      metrics: ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'],
      labels: filters.labels,
      adFormats: filters.adFormats
    };

    let rawData: any[] = [];
    let fellBackToDaily = false;

    // 1. If the hint is 'Hourly' (for current day), try to get hourly data first.
    if (aggregationHint === 'Hourly') {
      try {
        log.info('SameDaySpend', `Attempting to fetch HOURLY Microsoft Ads data for ${date}`);
        const hourlyResults = await this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(platformFilter, {
          includeDetail: true,
          aggregateByDate: false,
          aggregationLevel: 'Hourly' // Request hourly
        });

        // Check if we actually got hourly data (row.hour will exist)
        if (hourlyResults.length > 0 && hourlyResults[0].hour !== undefined) {
          log.info('SameDaySpend', `Successfully fetched ${hourlyResults.length} HOURLY Microsoft Ads records.`);
          rawData = hourlyResults;
        } else {
          log.info('SameDaySpend', 'Hourly Microsoft Ads data request returned no/non-hourly data. Falling back to daily.');
          fellBackToDaily = true;
        }
      } catch (error) {
        log.error('SameDaySpend', 'Error fetching HOURLY Microsoft Ads data. Falling back to daily. Error:', error);
        fellBackToDaily = true;
      }
    }

    // 2. Fallback to DAILY if:
    //    - The hint was 'Hourly' but it failed (fellBackToDaily = true)
    //    - The original hint was 'Daily' (for the comparison date)
    if (fellBackToDaily || aggregationHint === 'Daily') {
      log.info('SameDaySpend', `Fetching DAILY Microsoft Ads data for ${date} (Hint: ${aggregationHint}, Fallback: ${fellBackToDaily}).`);
      try {
        rawData = await this.microsoftAdsService.fetchMicrosoftAdsDataWithLabels(platformFilter, {
          includeDetail: true,
          aggregateByDate: false,
          aggregationLevel: 'Daily' // Explicitly request daily
        });
        log.info('SameDaySpend', `Successfully fetched ${rawData.length} DAILY Microsoft Ads records.`);
      } catch (dailyError) {
        log.error('SameDaySpend', `CRITICAL: Failed to fetch Microsoft Ads data for ${date}.`, dailyError);
        return []; // Return empty if both fail
      }
    }
    
    // 3. Filter data
    const filteredData = rawData.filter(item => {
      const hasMatchingLabel = filters.labels.includes(item.processedLabel);
      
      // Handle ad format matching
      let adTypeMatch = false;
      if (item.adType === 'Shopping') {
        adTypeMatch = filters.adFormats.includes('SHOPPING');
      } else {
        adTypeMatch = filters.adFormats.includes('TEXT/OTHER');
      }
      
      return hasMatchingLabel && adTypeMatch;
    });
    
    log.info('SameDaySpend', `Microsoft Ads: ${rawData.length} records before adFormat/label filtering, ${filteredData.length} after`);
    
    // 4. Standardize adType and add channel
    const standardizedData = filteredData.map(item => {
      if (item.adType !== 'Shopping') {
        item.adType = 'TEXT/OTHER';
      }
      item.platform = 'microsoft';
      item.channel = 'Microsoft Ads';
      return item;
    });

    return standardizedData;
  }
  
  
  /**
   * NEW Google Ads fetcher that replicates SharedGoogleAdsService logic
   * but uses HOURLY segmentation.
   */
  private async fetchGoogleAdsHourlyDataWithLabelLogic(filters: SameDaySpendFilters, date: string) {
    try {
      // Check for site filtering
      const requiresSiteFiltering = filters.clientId === '1389';
      let websiteMap = new Map<string, string>();

      if (requiresSiteFiltering && filters.clientId) {
        log.info('SameDaySpend-Google', `Pre-fetching website map for client ${filters.clientId}`);
        const [rows] = await argosPool.query<RowDataPacket[]>(
          `SELECT id, name FROM websites WHERE client_id = ?`,
          [filters.clientId]
        );
        websiteMap = new Map<string, string>(rows.map(r => [String(r.id), r.name]));
      }

      // Get Google Ads accounts
      const accounts = await this.getGoogleAdsAccounts(filters.websiteId, filters.clientId);
      if (accounts.length === 0) {
        log.info('SameDaySpend-Google', 'No Google Ads accounts found');
        return [];
      }
      
      log.info('SameDaySpend-Google', `Found ${accounts.length} accounts. Fetching hourly data...`);
      const allData: any[] = [];
      
      for (const account of accounts) {
        try {
          const googleAdsAuthInstance = GoogleAdsAuth.getInstance();
          await googleAdsAuthInstance.refreshClient();
          
          const customer = googleAdsAuthInstance.getClient().Customer({
            customer_id: account.googleAccountId,
            login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
            refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
          });
          
          // 1. Fetch Label Map
          const labelsQuery = `SELECT label.id, label.name FROM label`;
          const labelsResults = await customer.query(labelsQuery).catch((error: any) => {
            log.error('SameDaySpend-Google', 'Error fetching labels:', error);
            return [];
          });
          
          const labelMap = new Map<string, string>();
          labelsResults.forEach((row: any) => {
            if (row.label) {
              labelMap.set(String(row.label.id), row.label.name);
            }
          });
          
          const shoppingQuery = `
          SELECT campaign.id, segments.date, segments.hour,
          metrics.cost_micros, metrics.impressions, metrics.clicks, 
          metrics.conversions, metrics.conversions_value,
          metrics.conversions_by_conversion_date, 
          metrics.conversions_value_by_conversion_date
          FROM shopping_performance_view
          WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
          AND segments.date = '${date}'
        `;


          const shoppingData = await customer.query(shoppingQuery).catch((error: any) => {
            log.error('SameDaySpend-Google', 'Error fetching hourly shopping view:', error.message);
            return [];
          });

          // Create a lookup map for PMax shopping data: 'date_hour_campaignId' -> metrics
          const shoppingMap = new Map<string, any>();
          shoppingData.forEach((row: any) => {
            const key = `${row.segments.date}_${row.segments.hour}_${row.campaign.id}`;
            shoppingMap.set(key, row.metrics);
          });
          
          // 3. Fetch All Campaign Data (Hourly)
         const campaignQuery = `
            SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.labels,
            segments.date, segments.hour, 
            metrics.cost_micros, metrics.impressions, metrics.clicks, 
            metrics.conversions, metrics.conversions_value,
            metrics.conversions_by_conversion_date, 
            metrics.conversions_value_by_conversion_date
            FROM campaign 
            WHERE segments.date = '${date}'
          `;


          const campaignResults = await customer.query(campaignQuery).catch((error: any) => {
            log.error('SameDaySpend-Google', `Error executing hourly campaign query: ${error.message}`);
            return [];
          });
          
          log.info('SameDaySpend-Google', `Acct ${account.googleAccountId}: ${campaignResults.length} hourly campaign records, ${shoppingData.length} hourly shopping records.`);

          // 4. Process Campaign Results (Split PMax, assign labels)
          campaignResults.forEach((row: any) => {
            const campaignType = row.campaign?.advertising_channel_type;
            const adType = this.getAdTypeFromChannelType(campaignType);
            const key = `${row.segments.date}_${row.segments.hour}_${row.campaign.id}`;

            // Translate label resource names to actual names
            const campaignLabelResources = row.campaign?.labels || [];
            const labelNames = campaignLabelResources
              .map((resource: string) => labelMap.get(resource.split('/').pop()!) || '')
              .filter((name: string) => name && name.trim() !== '');

            const baseRow = {
              date: row.segments?.date,
              hour: row.segments?.hour,
              campaignId: row.campaign?.id,
              campaignName: row.campaign?.name || '',
              labels: labelNames, // Raw labels
              clientId: account.clientId,
              clientName: account.clientName,
              websiteId: account.websiteId,
              websiteName: account.websiteName,
              accountId: account.googleAccountId,
              platform: 'google',
              channel: 'Google Ads',
            };

            if (campaignType === 'PERFORMANCE_MAX' && shoppingMap.has(key)) {
              // PMax campaign with shopping data for this hour. Split it.
              const allMetrics = row.metrics;
              const shopMetrics = shoppingMap.get(key);

              // 1. Create Shopping Component
              allData.push({
                ...baseRow,
                adType: 'SHOPPING',
                campaignType: 'SHOPPING',
                impressions: Number(shopMetrics.impressions || 0),
                clicks: Number(shopMetrics.clicks || 0),
                cost: Number(shopMetrics.cost_micros || 0) / 1000000,
            
              conversions: Number(shopMetrics.conversions || 0),
                conversionValue: Number(shopMetrics.conversions_value || 0),
                // By Date
                conversionsByDate: Number(shopMetrics.conversions_by_conversion_date || 0),
                conversionValueByDate: Number(shopMetrics.conversions_value_by_conversion_date || 0),
              });

              // 2. Create PMax (non-PLA) Component
              allData.push({
                ...baseRow,
                adType: 'PERFORMANCE_MAX',
                campaignType: 'PERFORMANCE_MAX',
                impressions: Number(allMetrics.impressions || 0) - Number(shopMetrics.impressions || 0),
                clicks: Number(allMetrics.clicks || 0) - Number(shopMetrics.clicks || 0),
                cost: (Number(allMetrics.cost_micros || 0) - Number(shopMetrics.cost_micros || 0)) / 1000000,
                conversions: Number(allMetrics.conversions || 0) - Number(shopMetrics.conversions || 0),
                conversionValue: Number(allMetrics.conversions_value || 0) - Number(shopMetrics.conversions_value || 0),
                // By Date Diff
                conversionsByDate: Number(allMetrics.conversions_by_conversion_date || 0) - Number(shopMetrics.conversions_by_conversion_date || 0),
                conversionValueByDate: Number(allMetrics.conversions_value_by_conversion_date || 0) - Number(shopMetrics.conversions_value_by_conversion_date || 0),              });

            } else {
              // Not a PMax campaign
              allData.push({
                ...baseRow,
                adType: adType,
                campaignType: campaignType,
                impressions: Number(row.metrics?.impressions || 0),
                clicks: Number(row.metrics?.clicks || 0),
                cost: Number(row.metrics?.cost_micros || 0) / 1000000,
                // CHANGE: Map from the new field names
                conversions: Number(row.metrics?.conversions || 0),
                conversionValue: Number(row.metrics?.conversions_value || 0),
                // By Date
                conversionsByDate: Number(row.metrics?.conversions_by_conversion_date || 0),
                conversionValueByDate: Number(row.metrics?.conversions_value_by_conversion_date || 0),
              
              });
            }
          });
          
        } catch (error) {
          log.error('SameDaySpend-Google', `Error fetching hourly data for account ${account.googleAccountId}:`, error);
        }
      }
      
      log.info('SameDaySpend-Google', `Total hourly records before filtering: ${allData.length}`);
      
      // 5. Apply Label Filtering (reporting_ and exclude_)
      const categorizedData = this.filterAndCategorizeCampaignsByLabels(allData, false);
      
      // 6. Apply Site Filtering (client '1389' logic)
      const siteFilteredData = await this.applySiteLabelFilter(
        categorizedData, 
        filters.websiteId, 
        filters.clientId, 
        'strict'
      );

      // 7. Correct websiteId and websiteName based on siteLabel for site-filtered clients
      if (requiresSiteFiltering) {
        siteFilteredData.forEach(row => {
          if (row.siteLabel) {
            const websiteName = websiteMap.get(row.siteLabel);
            if (websiteName) {
              row.websiteId = row.siteLabel;
              row.websiteName = websiteName;
            }
          }
        });
      }

      // 8. Apply User's Selected Label and Ad Format Filters
      log.info('SameDaySpend-Google', "Filtering by user's selected labels:", filters.labels);
      log.info('SameDaySpend-Google', "Filtering by user's selected ad formats:", filters.adFormats);

      const finalFilteredData = siteFilteredData.filter(item => {
        // The 'labels' from the frontend are the 'processedLabel's
        const hasMatchingLabel = filters.labels.includes(item.processedLabel);
        const adTypeMatch = filters.adFormats.includes(item.adType);
        
        return hasMatchingLabel && adTypeMatch;
      });
      
      log.info('SameDaySpend-Google', `Total hourly records after all filtering: ${finalFilteredData.length}`);
      
      if (finalFilteredData.length === 0 && siteFilteredData.length > 0) {
        log.info('SameDaySpend-Google', "WARNING: All data was filtered out by user's label/ad format selection.");
      }
      
      return finalFilteredData;
      
    } catch (error) {
      log.error('SameDaySpend-Google', 'Error fetching Google Ads hourly data:', error);
      return [];
    }
  }
  








  /**
   * Helper - Aligns with frontend selector values
   */
  private getAdTypeFromChannelType(channelType: any): string {
    if (!channelType) return 'SEARCH'; // Default to SEARCH
    const channelTypeStr = channelType.toString();
    
    if (channelTypeStr === 'SHOPPING') {
      return 'SHOPPING';
    } else if (channelTypeStr === 'PERFORMANCE_MAX') {
      return 'PERFORMANCE_MAX';
    } else if (channelTypeStr === 'SEARCH') {
      return 'SEARCH';
    } else if (channelTypeStr === 'DISPLAY') {
      return 'DISPLAY';
    } else if (channelTypeStr === 'VIDEO') {
      return 'VIDEO';
    } else {
      // Default for UNKNOWN, APP_CAMPAIGN, etc.
      return 'SEARCH'; 
    }
  }

  /**
   * Helper - Copied from SharedGoogleAdsService
   */
  private async getGoogleAdsAccounts(websiteId?: string, clientId?: string): Promise<any[]> {
    try {
      let query = `
        SELECT
          g.id as googleAccountId,
          g.site_id as websiteId,
          s.name as websiteName,
          c.id as clientId,
          c.name as clientName,
          g.start_date
        FROM google_accounts g
        JOIN websites s ON g.site_id = s.id
        JOIN clients c ON s.client_id = c.id
        WHERE g.start_date IS NOT NULL AND g.end_date IS NULL
      `;

      const params: any[] = [];

      if (websiteId && websiteId !== 'ALL') {
        query += ' AND s.id = ?';
        params.push(websiteId);
      } else if (clientId) {
        query += ' AND c.id = ?';
        params.push(clientId);
      }

      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);

      const validRows = rows.filter((row: any) => {
        if (typeof row.start_date === 'string') {
          return row.start_date !== '<NA>';
        }
        return true;
      });

      // Deduplicate for 'ALL' websites
      if (websiteId === 'ALL' && clientId) {
        const uniqueAccounts = new Map<string, any>();
        validRows.forEach(row => {
          if (!uniqueAccounts.has(row.googleAccountId)) {
            uniqueAccounts.set(row.googleAccountId, row);
          }
        });
        return Array.from(uniqueAccounts.values());
      }
      return validRows;

    } catch (error) {
      log.error('same-day-spend', 'Error fetching Google Ads accounts:', error);
      return [];
    }
  }

  /**
   * Helper - Copied from SharedGoogleAdsService
   */
  private filterAndCategorizeCampaignsByLabels(data: any[], forLabelManagement: boolean = false): any[] {
    log.info('SameDaySpend-Google', `Filtering ${data.length} campaigns by labels`);
    
    const result: any[] = [];
    let excludedCount = 0;
    let reportingCount = 0;
    let uncategorizedCount = 0;

    data.forEach(item => {
      const campaignLabels = item.labels || [];
      
      const hasExcludeLabel = campaignLabels.some((label: string) => 
        label.startsWith('exclude')
      );
      
      if (hasExcludeLabel && !forLabelManagement) {
        excludedCount++;
        return;
      }

      const reportingLabels = campaignLabels
        .filter((label: string) => label.startsWith('reporting_'))
        .map((label: string) => label.replace('reporting_', ''));

      const siteLabels = campaignLabels
        .filter((label: string) => label.startsWith('site_'))
        .map((label: string) => label.replace('site_', ''));

      const siteLabel = siteLabels.length > 0 ? siteLabels[0] : null;

      if (reportingLabels.length > 0) {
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
        uncategorizedCount++;
        result.push({
          ...item,
          processedLabel: 'Uncategorized',
          siteLabel: siteLabel,
          isUncategorized: true
        });
      }
    });

    log.info('SameDaySpend-Google', `Label filtering complete: Excluded=${excludedCount}, Reporting=${reportingCount}, Uncategorized=${uncategorizedCount}, TotalOut=${result.length}`);
    return result;
  }

  /**
   * Helper - Copied from SharedGoogleAdsService
   */
  private async applySiteLabelFilter(data: any[], websiteId?: string, clientId?: string, mode: 'strict' | 'inclusive' = 'strict'): Promise<any[]> {
    const requiresSiteFiltering = clientId === '1389';
    
    if (!requiresSiteFiltering) {
      return data;
    }

    log.info('SameDaySpend-Google', `Client ${clientId} requires site label filtering (Mode: ${mode})`);

    if (!websiteId || websiteId === 'ALL') {
      log.info('SameDaySpend-Google', `Filtering for ALL websites of client ${clientId}`);
      
      const query = `SELECT id FROM websites WHERE client_id = ?`;
      const [rows] = await argosPool.query<RowDataPacket[]>(query, [clientId]);
      const clientWebsiteIds = rows.map(row => String(row.id));
      
      const filtered = data.filter(item => {
        const siteLabel = item.siteLabel;
        return siteLabel && clientWebsiteIds.includes(siteLabel);
      });
      
      log.info('SameDaySpend-Google', `Site filtering for ALL websites: ${data.length} -> ${filtered.length} campaigns`);
      return filtered;
    }

    log.info('SameDaySpend-Google', `Applying site label filter for websiteId: ${websiteId}`);
    
    const filtered = data.filter(item => {
      const siteLabel = item.siteLabel;
      
      if (mode === 'inclusive') {
        return !siteLabel || siteLabel === websiteId;
      } else {
        return siteLabel === websiteId;
      }
    });

    log.info('SameDaySpend-Google', `Site filtering: ${data.length} -> ${filtered.length} campaigns`);
    return filtered;
  }



  
  private processHourlyData(
    currentData: any[], 
    comparisonData: any[], 
    filters: SameDaySpendFilters
  ): SameDayHourlyData[] {
    log.info('SameDaySpend', `Processing hourly data for metric: ${filters.metric}`);
    log.info('SameDaySpend', `Current data length: ${currentData.length}`);
    log.info('SameDaySpend', `Comparison data length: ${comparisonData.length}`);
  
    const isCalculatedMetric = filters.metric === 'cpc';
    
    const hourlyMap = new Map<number, { 
      current: number; 
      previous: number;
      currentCost?: number;
      currentClicks?: number;
      previousCost?: number;
      previousClicks?: number;
    }>();
  
    // Initialize all 24 hours
    for (let hour = 0; hour < 24; hour++) {
      if (isCalculatedMetric) {
        hourlyMap.set(hour, { 
          current: 0, 
          previous: 0,
          currentCost: 0,
          currentClicks: 0,
          previousCost: 0,
          previousClicks: 0
        });
      } else {
        hourlyMap.set(hour, { current: 0, previous: 0 });
      }
    }
  
    // --- TIMEZONE FIX ---
    // Use the helper to get simple strings/numbers independent of server timezone
    const pacificTime = this.getCurrentPacificTime();
    const currentHourPacific = pacificTime.hour;
    const todayPacificStr = pacificTime.dateStr;
    const isCurrentDayToday = filters.selectedDay === todayPacificStr;
  
    log.info('SameDaySpend', `Server Time (Raw): ${new Date().toISOString()}`);
    log.info('SameDaySpend', `Pacific Time (Calc): ${pacificTime.fullStr}`);
    log.info('SameDaySpend', `Current hour (PT): ${currentHourPacific}`);
    log.info('SameDaySpend', `Selected day: ${filters.selectedDay}, Today (PT): ${todayPacificStr}, Is today: ${isCurrentDayToday}`);
  
    // --- 1. PROCESS CURRENT DATA ---
    // MODIFIED: Support Mixed Data (Google Hourly + MS Daily if fallback happened)
    let totalCurrentDaily = 0;
    let totalCurrentCostDaily = 0;
    let totalCurrentClicksDaily = 0;
    let anyHourlyCurrentData = false;

    currentData.forEach(item => {
        if (item.hour !== undefined && item.hour !== null) {
            // Real Hourly
            anyHourlyCurrentData = true;
            const hour = Number(item.hour);
            if (hour >= 0 && hour < 24) {
                const existing = hourlyMap.get(hour)!;
                if (isCalculatedMetric) {
                    existing.currentCost = (existing.currentCost || 0) + (item.cost || 0);
                    existing.currentClicks = (existing.currentClicks || 0) + (item.clicks || 0);
                } else {
                    existing.current += this.getMetricValue(item, filters.metric);
                }
            }
        } else {
            // Daily (Simulation fallback)
            if (isCalculatedMetric) {
                totalCurrentCostDaily += (item.cost || 0);
                totalCurrentClicksDaily += (item.clicks || 0);
            } else {
                totalCurrentDaily += this.getMetricValue(item, filters.metric);
            }
        }
    });

    // If we have mixed daily data for current (e.g. MS fallback), distribute it
    if ((isCalculatedMetric && totalCurrentClicksDaily > 0) || (!isCalculatedMetric && totalCurrentDaily > 0)) {
        log.info('SameDaySpend', 'Distributing partial CURRENT daily data (likely Microsoft fallback).');
        
        let valToDistribute = totalCurrentDaily;
        if (isCalculatedMetric) {
             valToDistribute = totalCurrentClicksDaily > 0 
                ? totalCurrentCostDaily / totalCurrentClicksDaily 
                : 0;
        }

        const googleDistribution = this.getGoogleAdsHourlyDistribution();
        const hoursToDistribute = isCurrentDayToday ? currentHourPacific + 1 : 24;
        
        let activeDistributionSum = googleDistribution
            .slice(0, hoursToDistribute)
            .reduce((sum, val) => sum + val, 0);

        if (activeDistributionSum === 0) activeDistributionSum = 1;

        for (let hour = 0; hour < hoursToDistribute; hour++) {
            const existing = hourlyMap.get(hour)!;
            const normalizedPercentage = (googleDistribution[hour]! || 0) / activeDistributionSum;
            existing.current += valToDistribute * normalizedPercentage;
        }
    }
    
    // Finalize Current CPC calculation
    if (isCalculatedMetric) {
        for (let hour = 0; hour < 24; hour++) {
            const data = hourlyMap.get(hour)!;
            // Only calc if not already set by fallback
            if (data.current === 0) {
                 data.current = (data.currentClicks || 0) > 0 
                ? (data.currentCost || 0) / (data.currentClicks || 0) 
                : 0;
            }
        }
    }
  
    // --- 2. PROCESS COMPARISON DATA ---
    // MODIFIED: Support Mixed Data (Google Hourly + MS Daily)
    log.info('SameDaySpend', 'Processing comparison data.');

    let totalPreviousDaily = 0;
    let totalPreviousCostDaily = 0;
    let totalPreviousClicksDaily = 0;
    let anyHourlyPreviousData = false;

    comparisonData.forEach(item => {
        if (item.hour !== undefined && item.hour !== null) {
            // Real Hourly
            anyHourlyPreviousData = true;
            const hour = Number(item.hour);
            if (hour >= 0 && hour < 24) {
                const existing = hourlyMap.get(hour)!;
                if (isCalculatedMetric) {
                    existing.previousCost = (existing.previousCost || 0) + (item.cost || 0);
                    existing.previousClicks = (existing.previousClicks || 0) + (item.clicks || 0);
                } else {
                    existing.previous += this.getMetricValue(item, filters.metric);
                }
            }
        } else {
            // Daily (needs sim)
            if (isCalculatedMetric) {
                totalPreviousCostDaily += (item.cost || 0);
                totalPreviousClicksDaily += (item.clicks || 0);
            } else {
                totalPreviousDaily += this.getMetricValue(item, filters.metric);
            }
        }
    });

    if (anyHourlyPreviousData) {
        log.info('SameDaySpend', 'Found REAL hourly data for comparison period.');
    }

    // Distribute any daily-only data (Simulation Part)
    let valToDistributePrevious = totalPreviousDaily;
    if (isCalculatedMetric) {
        valToDistributePrevious = totalPreviousClicksDaily > 0 
           ? totalPreviousCostDaily / totalPreviousClicksDaily 
           : 0;
    }

    if (valToDistributePrevious > 0) {
        log.info('SameDaySpend', `Distributing daily-only comparison data (Simulation): ${valToDistributePrevious}`);
        
        let distribution: number[] = [];
        let distributionSource: string = 'STATIC';
        
        // Use Dynamic Shape from Current Data if possible
        const canUseDynamicShape = anyHourlyCurrentData && !isCurrentDayToday;
      
        if (canUseDynamicShape) {
          log.info('SameDaySpend', 'Using DYNAMIC hourly shape from currentData for simulation.');
          let currentTotalFromMap = 0;
          for (let i = 0; i < 24; i++) {
            currentTotalFromMap += hourlyMap.get(i)!.current;
          }
      
          if (currentTotalFromMap === 0) {
            distribution = this.getGoogleAdsHourlyDistribution();
            distributionSource = 'STATIC (failsafe)';
          } else {
            for (let i = 0; i < 24; i++) {
              distribution.push(hourlyMap.get(i)!.current / currentTotalFromMap);
            }
            distributionSource = 'DYNAMIC';
          }
        } else {
          distribution = this.getGoogleAdsHourlyDistribution();
          distributionSource = 'STATIC';
        }
        
        const totalDistributionSum = distribution.reduce((sum, val) => sum + val, 0) || 1;
      
        for (let hour = 0; hour < 24; hour++) {
          const existing = hourlyMap.get(hour)!;
          const normalizedPercentage = (distribution[hour]! || 0) / totalDistributionSum;
          existing.previous += valToDistributePrevious * normalizedPercentage;
        }
    }

    // Finalize Previous CPC calculation
    if (isCalculatedMetric) {
        for (let hour = 0; hour < 24; hour++) {
            const data = hourlyMap.get(hour)!;
            // Only calc if not already set by fallback
            if (data.previous === 0) {
                data.previous = (data.previousClicks || 0) > 0 
                    ? (data.previousCost || 0) / (data.previousClicks || 0) 
                    : 0;
            }
        }
    }
  
    // --- 3. CONVERT TO ARRAY ---
    const result: SameDayHourlyData[] = [];
    for (let hour = 0; hour < 24; hour++) {
      const data = hourlyMap.get(hour)!;
      result.push({
        hour,
        current: data.current,
        previous: data.previous,
        date: filters.selectedDay,
        comparisonDate: this.calculateComparisonDate(filters.selectedDay, filters.compareTo)
      });
    }
  
    log.info('SameDaySpend', 'Hourly data processing complete.');
    return result;
  }
  
  
  
  
  
  
  





  
  private getGoogleAdsHourlyDistribution(): number[] {
    // Static distribution pattern for a full day
    return [
      0.01, 0.005, 0.005, 0.005, 0.005, 0.01, 0.02, 0.04, 
      0.06, 0.08, 0.09, 0.09, 0.08, 0.09, 0.09, 0.08,
      0.07, 0.06, 0.05, 0.04, 0.03, 0.025, 0.02, 0.015
    ];
  }




  private processCampaignData(
    currentData: any[],
    comparisonData: any[],
    filters: SameDaySpendFilters
  ): SameDayCampaignData[] {
    
    const isCalculatedMetric = filters.metric === 'cpc';
    
    // --- TIMEZONE FIX ---
    // Use the helper to get simple strings/numbers independent of server timezone
    const pacificTime = this.getCurrentPacificTime();
    const currentHourPacific = pacificTime.hour;
    const todayPacificStr = pacificTime.dateStr;
    const isCurrentDayToday = filters.selectedDay === todayPacificStr;
    
    // Most recent completed hour in Pacific time
    const maxCompletedHour = isCurrentDayToday ? currentHourPacific - 1 : 23;
    
    log.info('SameDaySpend', `Pacific Time (Calc): ${pacificTime.fullStr}`);
    log.info('SameDaySpend', `Processing campaign data - comparing up to completed hour (PT): ${maxCompletedHour}`);
    log.info('SameDaySpend', `Selected day: ${filters.selectedDay}, Today (PT): ${todayPacificStr}, Is today: ${isCurrentDayToday}`);
    
    // Filter data to only include completed hours (0 to maxCompletedHour)
    const filterToCompletedHours = (data: any[]) => {
      return data.filter(item => {
        // If item has hour property, filter by it
        if (item.hour !== undefined) {
          return item.hour <= maxCompletedHour;
        }
        // If no hour property, include it (it's daily data, we'll handle it differently)
        return true;
      });
    };
    
    const filteredCurrentData = filterToCompletedHours(currentData);
    const filteredComparisonData = filterToCompletedHours(comparisonData);
    
    log.info('SameDaySpend', `Filtered current data: ${currentData.length} -> ${filteredCurrentData.length} records`);
    log.info('SameDaySpend', `Filtered comparison data: ${comparisonData.length} -> ${filteredComparisonData.length} records`);
    
    // L0: Website -> L1: Channel -> L2: Type -> L3: Campaign
    const websiteMap = new Map<string, {
      website: string;
      channels: Map<string, {
        channel: string;
        types: Map<string, {
          type: string;
          campaigns: Map<string, {
            campaign: string;
            current: number;
            previous: number;
            currentCost?: number;
            currentClicks?: number;
            previousCost?: number;
            previousClicks?: number;
            accountId: string;
            campaignId: string;
          }>;
          current: number;
          previous: number;
          currentCost?: number;
          currentClicks?: number;
          previousCost?: number;
          previousClicks?: number;
        }>;
        current: number;
        previous: number;
        currentCost?: number;
        currentClicks?: number;
        previousCost?: number;
        previousClicks?: number;
      }>;
      current: number;
      previous: number;
      currentCost?: number;
      currentClicks?: number;
      previousCost?: number;
      previousClicks?: number;
    }>();
  
    // Helper function to ensure campaign exists in the map
    const ensureCampaignExists = (websiteName: string, channelName: string, adType: string, campaignName: string, accountId: string, campaignId: string) => {
      if (!websiteMap.has(websiteName)) {
        websiteMap.set(websiteName, { 
          website: websiteName, 
          channels: new Map(), 
          current: 0, 
          previous: 0,
          ...(isCalculatedMetric && { currentCost: 0, currentClicks: 0, previousCost: 0, previousClicks: 0 })
        });
      }
      const website = websiteMap.get(websiteName)!;
  
      if (!website.channels.has(channelName)) {
        website.channels.set(channelName, { 
          channel: channelName, 
          types: new Map(), 
          current: 0, 
          previous: 0,
          ...(isCalculatedMetric && { currentCost: 0, currentClicks: 0, previousCost: 0, previousClicks: 0 })
        });
      }
      const channel = website.channels.get(channelName)!;
  
      if (!channel.types.has(adType)) {
        channel.types.set(adType, { 
          type: adType, 
          campaigns: new Map(), 
          current: 0, 
          previous: 0,
          ...(isCalculatedMetric && { currentCost: 0, currentClicks: 0, previousCost: 0, previousClicks: 0 })
        });
      }
      const type = channel.types.get(adType)!;
      
      if (!type.campaigns.has(campaignName)) {
        type.campaigns.set(campaignName, { 
          campaign: campaignName, 
          current: 0, 
          previous: 0,
          accountId: accountId || '', 
          campaignId: campaignId || '',
          ...(isCalculatedMetric && { currentCost: 0, currentClicks: 0, previousCost: 0, previousClicks: 0 })
        });
      }
    };
  
    // Process current data (filtered to completed hours)
    filteredCurrentData.forEach(item => {
      const websiteName = item.websiteName || 'Unknown Website';
      const channelName = item.channel || (item.platform === 'google' ? 'Google Ads' : 'Microsoft Ads');
      const adType = item.adType || 'Unknown Type';
      const campaignName = item.campaignName || 'Unknown Campaign';
      
      ensureCampaignExists(websiteName, channelName, adType, campaignName, item.accountId, item.campaignId);
      
      const campaign = websiteMap.get(websiteName)!.channels.get(channelName)!.types.get(adType)!.campaigns.get(campaignName)!;
      const type = websiteMap.get(websiteName)!.channels.get(channelName)!.types.get(adType)!;
      const channel = websiteMap.get(websiteName)!.channels.get(channelName)!;
      const website = websiteMap.get(websiteName)!;
      
      if (isCalculatedMetric) {
        const cost = item.cost || 0;
        const clicks = item.clicks || 0;
        
        campaign.currentCost = (campaign.currentCost || 0) + cost;
        campaign.currentClicks = (campaign.currentClicks || 0) + clicks;
        
        type.currentCost = (type.currentCost || 0) + cost;
        type.currentClicks = (type.currentClicks || 0) + clicks;
        
        channel.currentCost = (channel.currentCost || 0) + cost;
        channel.currentClicks = (channel.currentClicks || 0) + clicks;
        
        website.currentCost = (website.currentCost || 0) + cost;
        website.currentClicks = (website.currentClicks || 0) + clicks;
      } else {
        const value = this.getMetricValue(item, filters.metric);
        
        campaign.current += value;
        type.current += value;
        channel.current += value;
        website.current += value;
      }
    });
  
    // Process comparison data (filtered to completed hours)
    filteredComparisonData.forEach(item => {
      const websiteName = item.websiteName || 'Unknown Website';
      const channelName = item.channel || (item.platform === 'google' ? 'Google Ads' : 'Microsoft Ads');
      const adType = item.adType || 'Unknown Type';
      const campaignName = item.campaignName || 'Unknown Campaign';
      
      ensureCampaignExists(websiteName, channelName, adType, campaignName, item.accountId, item.campaignId);
  
      const campaign = websiteMap.get(websiteName)!.channels.get(channelName)!.types.get(adType)!.campaigns.get(campaignName)!;
      const type = websiteMap.get(websiteName)!.channels.get(channelName)!.types.get(adType)!;
      const channel = websiteMap.get(websiteName)!.channels.get(channelName)!;
      const website = websiteMap.get(websiteName)!;
      
      if (isCalculatedMetric) {
        const cost = item.cost || 0;
        const clicks = item.clicks || 0;
        
        campaign.previousCost = (campaign.previousCost || 0) + cost;
        campaign.previousClicks = (campaign.previousClicks || 0) + clicks;
        
        type.previousCost = (type.previousCost || 0) + cost;
        type.previousClicks = (type.previousClicks || 0) + clicks;
        
        channel.previousCost = (channel.previousCost || 0) + cost;
        channel.previousClicks = (channel.previousClicks || 0) + clicks;
        
        website.previousCost = (website.previousCost || 0) + cost;
        website.previousClicks = (website.previousClicks || 0) + clicks;
      } else {
        const value = this.getMetricValue(item, filters.metric);
        
        campaign.previous += value;
        type.previous += value;
        channel.previous += value;
        website.previous += value;
      }
    });
  
    // Calculate CPC values after aggregation
    if (isCalculatedMetric) {
      websiteMap.forEach(website => {
        website.current = (website.currentClicks || 0) > 0 
          ? (website.currentCost || 0) / (website.currentClicks || 0) 
          : 0;
        website.previous = (website.previousClicks || 0) > 0 
          ? (website.previousCost || 0) / (website.previousClicks || 0) 
          : 0;
        
        website.channels.forEach(channel => {
          channel.current = (channel.currentClicks || 0) > 0 
            ? (channel.currentCost || 0) / (channel.currentClicks || 0) 
            : 0;
          channel.previous = (channel.previousClicks || 0) > 0 
            ? (channel.previousCost || 0) / (channel.previousClicks || 0) 
            : 0;
          
          channel.types.forEach(type => {
            type.current = (type.currentClicks || 0) > 0 
              ? (type.currentCost || 0) / (type.currentClicks || 0) 
              : 0;
            type.previous = (type.previousClicks || 0) > 0 
              ? (type.previousCost || 0) / (type.previousClicks || 0) 
              : 0;
            
            type.campaigns.forEach(campaign => {
              campaign.current = (campaign.currentClicks || 0) > 0 
                ? (campaign.currentCost || 0) / (campaign.currentClicks || 0) 
                : 0;
              campaign.previous = (campaign.previousClicks || 0) > 0 
                ? (campaign.previousCost || 0) / (campaign.previousClicks || 0) 
                : 0;
            });
          });
        });
      });
    }
  
    // Convert to flat array for hierarchical display
    const result: SameDayCampaignData[] = [];
    
    Array.from(websiteMap.values()).forEach(website => {
      result.push({
        website: website.website,
        channel: '',
        type: '',
        campaign: '',
        current: website.current,
        previous: website.previous,
        difference: website.current - website.previous,
        change: website.previous > 0 ? (website.current - website.previous) / website.previous : 0,
        accountId: '',
        campaignId: '',
        level: 0,
        isExpanded: false,
        hasChildren: website.channels.size > 0,
        children: Array.from(website.channels.values()).map(channel => ({
          website: '',
          channel: channel.channel,
          type: '',
          campaign: '',
          current: channel.current,
          previous: channel.previous,
          difference: channel.current - channel.previous,
          change: channel.previous > 0 ? (channel.current - channel.previous) / channel.previous : 0,
          accountId: '',
          campaignId: '',
          level: 1,
          isExpanded: false,
          hasChildren: channel.types.size > 0,
          children: Array.from(channel.types.values()).map(type => ({
            website: '',
            channel: '',
            type: type.type,
            campaign: '',
            current: type.current,
            previous: type.previous,
            difference: type.current - type.previous,
            change: type.previous > 0 ? (type.current - type.previous) / type.previous : 0,
            accountId: '',
            campaignId: '',
            level: 2,
            isExpanded: false,
            hasChildren: type.campaigns.size > 0,
            children: Array.from(type.campaigns.values()).map(campaign => ({
              website: '',
              channel: '',
              type: '',
              campaign: campaign.campaign,
              current: campaign.current,
              previous: campaign.previous,
              difference: campaign.current - campaign.previous,
              change: campaign.previous > 0 ? (campaign.current - campaign.previous) / campaign.previous : 0,
              accountId: campaign.accountId,
              campaignId: campaign.campaignId,
              level: 3,
              isExpanded: false,
              hasChildren: false,
              children: []
            }))
          }))
        }))
      } as any);
    });
  
    return result.sort((a, b) => b.current - a.current);
  }



  private getMetricValue(item: any, metric: string): number {
    let val = 0;
    switch (metric) {
      case 'cost':
        return item.cost || 0;
      case 'impressions':
        return item.impressions || 0;
      case 'clicks':
        return item.clicks || 0;
      case 'cpc':
        return 0; // Calculated separately
        
      // Standard (Interaction Time)
      case 'conversions':
        val = item.conversions || 0;
        break;
      case 'conversionValue':
        return item.conversionValue || item.conversion_value || 0;
        
      // NEW: Conversion Time
      case 'conversionsByDate':
        val = item.conversionsByDate || 0;
        break;
      case 'conversionValueByDate':
        return item.conversionValueByDate || 0;
        
      default:
        return item.cost || 0;
    }

    // Apply strict rounding for conversion metrics
    // If decimal part >= 0.99, round to nearest integer. Otherwise, floor it.
    // e.g. 0.99 -> 1, 1.99 -> 2, 0.09 -> 0, 1.5 -> 1
    const decimal = val - Math.floor(val);
    if (decimal >= 0.99) {
        return Math.round(val);
    }
    return Math.floor(val);
  }

  /**
   * Helper to get Current Pacific Time components reliably across environments (Local vs Cloud).
   * This ignores the server's local timezone and calculates strict "America/Los_Angeles" values.
   */
  private getCurrentPacificTime() {
    // 1. Get explicit parts for Pacific Time
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit', 
      day: '2-digit',   
      hour: 'numeric',
      hour12: false
    });
    
    const parts = formatter.formatToParts(new Date());
    const getPart = (type: string) => parts.find(p => p.type === type)?.value || '';

    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    
    // Handle the "24" hour edge case (some environments might return 24 for midnight)
    let hourStr = getPart('hour');
    if (hourStr === '24') hourStr = '0';
    
    return {
        dateStr: `${year}-${month}-${day}`, // YYYY-MM-DD
        hour: parseInt(hourStr, 10),
        fullStr: `${year}-${month}-${day} ${hourStr}:00 (PT)`
    };
  }

}