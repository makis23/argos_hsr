// apps/server/src/modules/dev-tools/conversion-lag/DevToolsGoogleAdsService.ts
import { GoogleAdsAuth } from '../../../config/googleAdsAuth';
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../config/env';
import type { ConversionLagProcessedWebsite } from '@argos/types';
import { log } from '../../../utils/log';

export class DevToolsGoogleAdsService {
  private static instance: DevToolsGoogleAdsService;

  private constructor() {}

  public static getInstance(): DevToolsGoogleAdsService {
    if (!DevToolsGoogleAdsService.instance) {
      DevToolsGoogleAdsService.instance = new DevToolsGoogleAdsService();
    }
    return DevToolsGoogleAdsService.instance;
  }

  /**
   * Process conversion lag data for all websites automatically
   */
  public async processAllWebsites(date: string): Promise<any> {
    try {
      log.info('ConversionLag', 'Starting processing for all websites');
      
      // Get all websites with Google Ads accounts
      const websites = await this.getAllWebsitesWithGoogleAds();
      log.info('ConversionLag', `Found ${websites.length} websites with Google Ads accounts`);
      
      if (websites.length === 0) {
        return {
          success: true,
          processedWebsites: [],
          totalProcessed: 0,
          successCount: 0,
          failureCount: 0,
          message: 'No websites with Google Ads accounts found'
        };
      }

      const processedWebsites: ConversionLagProcessedWebsite[] = [];
      let successCount = 0;
      let failureCount = 0;

      // Process each website
      for (const website of websites) {
        try {
          log.info('ConversionLag', `Processing website: ${website.name} (ID: ${website.id})`);
          
          const result = await this.getConversionLagData(website.id, date);
          
          if (result.success) {
            processedWebsites.push({
              websiteId: website.id,
              websiteName: website.name,
              success: true,
              message: 'Successfully processed conversion lag data',
              data: result.data
            });
            successCount++;
          } else {
            processedWebsites.push({
              websiteId: website.id,
              websiteName: website.name,
              success: false,
              message: result.message || 'Failed to process conversion lag data'
            });
            failureCount++;
          }
        } catch (error) {
          log.error('ConversionLag', `Error processing website ${website.id}:`, error);
          processedWebsites.push({
            websiteId: website.id,
            websiteName: website.name,
            success: false,
            message: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`
          });
          failureCount++;
        }
      }

      log.info('ConversionLag', `Processing complete. Success: ${successCount}, Failures: ${failureCount}`);

      return {
        success: true,
        processedWebsites,
        totalProcessed: websites.length,
        successCount,
        failureCount,
        message: `Processed ${websites.length} websites. ${successCount} successful, ${failureCount} failed.`
      };

    } catch (error) {
      log.error('ConversionLag', 'Error in processAllWebsites:', error);
      return {
        success: false,
        message: 'Failed to process websites',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Get all websites that have Google Ads accounts
   */
  private async getAllWebsitesWithGoogleAds(): Promise<any[]> {
    try {
      const [rows] = await argosPool.query<RowDataPacket[]>(`
   SELECT DISTINCT
  w.id as id,
  w.name as name,
  w.client_id
FROM websites w
INNER JOIN google_accounts g ON w.id = g.site_id
WHERE g.start_date IS NOT NULL 
  AND g.end_date IS NULL
ORDER BY w.name
    `);
      return rows.map(row => ({
        id: (row as any).id.toString(),
        name: (row as any).name,
        client_id: (row as any).client_id
      }));
    } catch (error) {
      log.error('ConversionLag', 'Error fetching websites with Google Ads:', error);
      throw error;
    }
  }

  public async getConversionLagData(websiteId: string, date?: string): Promise<any> {
    try {
        const endDate = date ? new Date(date) : new Date();
        const startDate = new Date(endDate);
        startDate.setFullYear(startDate.getFullYear() - 1);

        // Convert dates to Pacific timezone strings
        const startDateStr = this.formatDateForPacificTimezone(startDate);
        const endDateStr = this.formatDateForPacificTimezone(endDate);

        log.info('ConversionLag', `Getting conversion lag data for website: ${websiteId}, date snapshot: ${endDateStr}, 3-year range (Pacific timezone)`);

        const account = await this.getGoogleAdsAccount(websiteId);
        if (!account) {
            return {
                success: false,
                message: 'No Google Ads account found for this website',
                data: null
            };
        }

        const googleAdsAuth = GoogleAdsAuth.getInstance();
        await googleAdsAuth.refreshClient();
        const customer = googleAdsAuth.getClient().Customer({
            customer_id: account.googleAccountId,
            login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
            refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
        });

        // Query 1: Conversion lag buckets
        const lagQuery = `
            SELECT
              segments.conversion_lag_bucket,
              metrics.conversions,
              metrics.conversions_value
            FROM campaign
            WHERE segments.date BETWEEN '${startDateStr}' AND '${endDateStr}'
          `;
        log.info('DevToolsGoogleAds', 'Executing conversion lag query (Pacific timezone):', lagQuery);
        const lagResults = await customer.query(lagQuery);
        log.info('DevToolsGoogleAds', 'Raw conversion lag buckets:', lagResults.map((r: any) => String(r.segments?.conversion_lag_bucket)));

        // This map correctly applies the 2-day offset during the initial aggregation.
        const enumBucketMap: { [key: string]: string } = {
            'LESS_THAN_ONE_DAY': '0', 'ONE_TO_TWO_DAYS': '0', 'TWO_TO_THREE_DAYS': '0',
            'THREE_TO_FOUR_DAYS': '1', 'FOUR_TO_FIVE_DAYS': '2', 'FIVE_TO_SIX_DAYS': '3',
            'SIX_TO_SEVEN_DAYS': '4', 'SEVEN_TO_EIGHT_DAYS': '5', 'EIGHT_TO_NINE_DAYS': '6',
            'NINE_TO_TEN_DAYS': '7', 'TEN_TO_ELEVEN_DAYS': '8', 'ELEVEN_TO_TWELVE_DAYS': '9',
            'TWELVE_TO_THIRTEEN_DAYS': '10', 'THIRTEEN_TO_FOURTEEN_DAYS': '11',
            'FOURTEEN_TO_TWENTY_ONE_DAYS': '12+', 'TWENTY_ONE_TO_THIRTY_DAYS': '12+',
            'THIRTY_TO_FORTY_FIVE_DAYS': '12+', 'FORTY_FIVE_TO_SIXTY_DAYS': '12+',
            'SIXTY_TO_NINETY_DAYS': '12+', 'NINETY_TO_ONE_HUNDRED_AND_TWENTY_DAYS': '12+',
            'ONE_HUNDRED_AND_TWENTY_TO_ONE_HUNDRED_AND_FIFTY_DAYS': '12+',
            'ONE_HUNDRED_AND_FIFTY_TO_ONE_HUNDRED_AND_EIGHTY_DAYS': '12+',
            'ONE_HUNDRED_AND_EIGHTY_TO_THREE_HUNDRED_AND_SIXTY_FIVE_DAYS': '12+',
        };
        const skipBuckets = new Set(['UNSPECIFIED', 'UNKNOWN']);
        const aggregatedData: { [key: string]: { lagBucket: string; conversions: number; conversionValue: number } } = {};
        for (const result of lagResults) {
            const lagBucketRaw = String(result.segments?.conversion_lag_bucket);
            if (skipBuckets.has(lagBucketRaw)) continue;
            let mappedBucket: string = '';
            const mapped = enumBucketMap[lagBucketRaw];
            if (typeof mapped === 'string') {
                mappedBucket = mapped;
            } else if (/^\d+$/.test(lagBucketRaw)) {
                const num = parseInt(lagBucketRaw, 10);
                if (num <= 2) mappedBucket = '0';
                else if (num >= 14) mappedBucket = '12+';
                else mappedBucket = (num - 2).toString();
            } else {
                mappedBucket = '12+';
            }
            const currentConversions = result.metrics?.conversions || 0;
            const currentConversionValue = result.metrics?.conversions_value || 0;
            if (aggregatedData[mappedBucket]) {
                aggregatedData[mappedBucket]!.conversions += currentConversions;
                aggregatedData[mappedBucket]!.conversionValue += currentConversionValue;
            } else {
                aggregatedData[mappedBucket] = {
                    lagBucket: mappedBucket,
                    conversions: currentConversions,
                    conversionValue: currentConversionValue
                };
            }
        }
        for (let i = 0; i < 12; i++) {
            if (!aggregatedData[i]) {
                aggregatedData[i] = { lagBucket: i.toString(), conversions: 0, conversionValue: 0 };
            }
        }
        if (!aggregatedData['12+']) {
            aggregatedData['12+'] = { lagBucket: '12+', conversions: 0, conversionValue: 0 };
        }

        const lagData = Object.values(aggregatedData).sort((a, b) => {
            if (a.lagBucket === '12+') return 1;
            if (b.lagBucket === '12+') return -1;
            return parseInt(a.lagBucket) - parseInt(b.lagBucket);
        });

        const lagSum = lagData.reduce((acc, item) => acc + item.conversionValue, 0);
        log.info('DevToolsGoogleAds', `SUM of lag bucket conversion values: ${lagSum}`);

        // Calculate matrix arrays
        const matrixResults = this.calculateMatrixArrays(lagData);

        // Save Array A to database only when there is real conversion data.
        // lagSum === 0 means no conversions in the query window; writing zeros would
        // zero-out the lag coefficient and suppress revenue in the daily COS alert.
        if (lagSum === 0) {
            log.warn('DevToolsGoogleAds', `No conversion data for account ${account.googleAccountId} in window ${startDateStr}–${endDateStr}; skipping lag data save to avoid overwriting valid records.`);
        } else {
            await this.saveArrayAToDatabase(account.googleAccountId, matrixResults.A);
        }

        return {
            success: true,
            data: {
                websiteId,
                dateRange: `${startDateStr} to ${endDateStr}`,
                accountId: account.googleAccountId,
                conversionLagData: lagData,
                lagBucketSum: lagSum,
                matrixCalculations: matrixResults
            }
        };
    } catch (error) {
        log.error('DevToolsGoogleAds', `Error getting conversion lag data for ${websiteId}:`, error);
        return {
            success: false,
            message: `Error retrieving Google Ads conversion lag data: ${error instanceof Error ? error.message : 'Unknown error'}`,
            data: null
        };
    }
  }

  private async saveArrayAToDatabase(accountId: string, arrayA: number[]): Promise<void> {
    try {
        log.info('DevToolsGoogleAds', `Saving Array A to database for account: ${accountId}`);
        await argosPool.query('DELETE FROM conversion_lag_automation WHERE account_id = ?', [accountId]);
        const insertPromises = arrayA.map((lagValue: number, index: number) => {
            return argosPool.query(
                `INSERT INTO conversion_lag_automation (account_id, lag_days, search_lag, shopping_lag) VALUES (?, ?, ?, ?)`,
                [accountId, index, lagValue, lagValue]
            );
        });
        await Promise.all(insertPromises);
        log.info('DevToolsGoogleAds', `Successfully saved ${arrayA.length} conversion lag records for account ${accountId}`);
    } catch (error) {
        log.error('DevToolsGoogleAds', 'Error saving Array A to database:', error);
        throw error;
    }
  }

  private calculateMatrixArrays(lagData: any[]): any {
    const E = lagData.map(item => item.conversionValue);
    
    const sumE = E.reduce((acc, val) => acc + val, 0);
    
    const F = E.map(value => sumE > 0 ? value / sumE : 0);
    
    const G: number[] = [];
    let runningSum = 0;
    for (let i = 0; i < E.length; i++) {
        runningSum += (E[i] || 0);
        G.push(runningSum);
    }
    
    const I: number[] = Array.from({ length: 32 }, (_, i) => 31 - i);
    
    const J: number[] = [];
    for (let i = 0; i < 13; i++) {
        J.push(E[i] || 0);
    }
    
    const position13Value = Math.min(2 * ((E[12] || 0) / 20), (J[11] || 0));
    J.push(position13Value);
    
    for (let i = 14; i < 32; i++) {
        const formula = (I[i]! / I[13]!) * J[13]!;
        J.push(formula);
    }
    
    const sumJ = J.reduce((acc, val) => acc + val, 0);
    
    const C = J.map(value => sumJ > 0 ? value / sumJ : 0);
    
    const B: number[] = [];
    let runningSumC = 0;
    for (let i = 0; i < C.length; i++) {
        runningSumC += (C[i] || 0);
        B.push(runningSumC);
    }
    
    const A = B.map(value => value > 0 ? 1 / value : 0);
    
    const matrix = { E, F, G, I, J, C, B, A };
    
    return matrix;
  }

  private async getGoogleAdsAccount(websiteId: string): Promise<any> {
    try {
      log.info('ConversionLag', `Getting Google Ads account for website: ${websiteId}`);
      
      const [rows] = await argosPool.query<RowDataPacket[]>(
        'SELECT id FROM google_accounts WHERE site_id = ? AND start_date IS NOT NULL LIMIT 1',
        [websiteId]
      );

      if (rows.length === 0) {
        log.info('ConversionLag', `No Google Ads account found for website: ${websiteId}`);
        return null;
      }

      const googleAccountId = (rows[0] as any).id.toString().replace(/-/g, '');
      log.info('ConversionLag', `Found Google Ads account: ${googleAccountId}`);
      
      return {
        googleAccountId,
        websiteId
      };
    } catch (error) {
      log.error('ConversionLag', 'Error getting Google Ads account:', error);
      throw error;
    }
  }

  private formatDateForPacificTimezone(date: Date): string {
    const pacificDate = new Date(date.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
    return pacificDate.toISOString().split('T')[0]!;
  }
}