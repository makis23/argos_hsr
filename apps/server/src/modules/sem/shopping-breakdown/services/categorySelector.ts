// apps/server/src/modules/sem/shopping-breakdown/services/categorySelector.ts

import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { dateService } from '../../../../services/dateService';
import { argosPool } from '../../../../config/database';
import env from '../../../../config/env';
import { buildCategoryPaths } from '../utils/categoryTaxonomy';
import { buildProductTypeCategoryPaths } from '../utils/productTypeMappings';
import { buildSingleCategoryPaths } from '../utils/singleCategoriesMapping';
import { GoogleAdsDimensionalService } from '../../pivot-tables/services';
import { google } from 'google-ads-node/build/protos/protos';
import { log } from '../../../../utils/log';

interface CategoryMapping {
  [key: string]: string[];
}

interface Metrics {
  clicks: number;
  conversions_value: number;
  conversions: number;
  cost_micros: number;
  impressions: number;
}

interface Segments {
  date?: string;
  product_brand?: string;
  product_type_l1?: string;
  product_type_l2?: string;
  product_type_l3?: string;
  product_type_l4?: string;
  product_type_l5?: string;
  product_custom_attribute0?: string;
  product_custom_attribute1?: string;
  product_custom_attribute2?: string;
  product_custom_attribute3?: string;
  product_custom_attribute4?: string;
  product_item_id?: string;
  product_category_level1?: string;
  product_category_level2?: string;
  product_category_level3?: string;
  product_category_level4?: string;
  product_category_level5?: string;
  [key: string]: string | undefined;
}

interface ShoppingPerformanceView {
  resource_name: string;
}

interface DataRow {
  metrics: Metrics;
  segments: Segments;
  shopping_performance_view: ShoppingPerformanceView;
  Period?: string;
  Day?: string;
}

interface DateRange {
  start: string | Date;
  end: string | Date;
}

interface QueryParams {
  selectedCategory: string;
  dateRange: DateRange;
  googleAccountId?: string;
}

export class GoogleAdsShoppingService {
  private readonly googleAdsAuth: GoogleAdsAuth;
  private readonly categoryMap: CategoryMapping;

  constructor() {
    this.googleAdsAuth = GoogleAdsAuth.getInstance();
    this.categoryMap = {
      'Product Type L1': ['segments.product_type_l1'],
      'Product Type L1 > L2': ['segments.product_type_l1', 'segments.product_type_l2'],
      'Product Type L1 > L2 > L3': ['segments.product_type_l1', 'segments.product_type_l2', 'segments.product_type_l3'],
      'Product Type L1 > L2 > L3 > L4': ['segments.product_type_l1', 'segments.product_type_l2', 'segments.product_type_l3', 'segments.product_type_l4'],
      'Product Type L1 > L2 > L3 > L4 > L5': ['segments.product_type_l1', 'segments.product_type_l2', 'segments.product_type_l3', 'segments.product_type_l4', 'segments.product_type_l5'],
      'Google Category L1': ['segments.product_category_level1'],
      'Google Category L1 > L2': ['segments.product_category_level1', 'segments.product_category_level2'],
      'Google Category L1 > L2 > L3': ['segments.product_category_level1', 'segments.product_category_level2', 'segments.product_category_level3'],
      'Google Category L1 > L2 > L3 > L4': ['segments.product_category_level1', 'segments.product_category_level2', 'segments.product_category_level3', 'segments.product_category_level4'],
      'Google Category L1 > L2 > L3 > L4 > L5': ['segments.product_category_level1', 'segments.product_category_level2', 'segments.product_category_level3', 'segments.product_category_level4', 'segments.product_category_level5'],
      'Custom Label 0': ['segments.product_custom_attribute0'],
      'Custom Label 1': ['segments.product_custom_attribute1'],
      'Custom Label 2': ['segments.product_custom_attribute2'],
      'Custom Label 3': ['segments.product_custom_attribute3'],
      'Custom Label 4': ['segments.product_custom_attribute4'],
      Brand: ['segments.product_brand'],
      'Product ID': ['segments.product_item_id'],
      'Product Title': ['segments.product_title'],
    };
  }

  private formatDate(date: string | Date): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    const isoString = d.toISOString();
    return isoString.split('T')[0] || isoString;
  }

  private buildShoppingQuery(params: QueryParams): string {
    const { selectedCategory, dateRange } = params;
    const catVec = this.categoryMap[selectedCategory] || ['segments.product_type_l1'];
    const baseMetrics = [
      'segments.date',
      'metrics.cost_micros',
      'metrics.impressions',
      'metrics.clicks',
      'metrics.conversions',
      'metrics.conversions_value',
    ];
    const selectFields = [...catVec, ...baseMetrics].join(', ');
    const query = `
      SELECT ${selectFields}
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${this.formatDate(dateRange.start)}' AND '${this.formatDate(dateRange.end)}'
    `.trim();
    return query;
  }

  private async getGoogleAdsClient(): Promise<GoogleAdsAuth> {
    await this.googleAdsAuth.refreshClient();
    return this.googleAdsAuth;
  }

  private async executeGAQL(googleAccountId: string, query: string): Promise<any> {
    const googleAdsAuthInstance = await this.getGoogleAdsClient();
    log.info('shopping-breakdown', `Executing query for account ${googleAccountId}:`, query);
    const customer = googleAdsAuthInstance.getClient().Customer({
      customer_id: googleAccountId,
      login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
      refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    });
    const results = await customer.query(query).catch((error) => {
      log.error('shopping-breakdown', `Error querying ad group data: ${error.message}`);
      return [];
    });
    return results;
  }

  private async getShoppingDataCurrent(params: QueryParams): Promise<any> {
    let googleGeneralData: DataRow[] = [];
    const { googleAccountId = '', selectedCategory, dateRange } = params;
    const primaryQuery = this.buildShoppingQuery({ selectedCategory, dateRange });
    const primaryData = await this.executeGAQL(googleAccountId, primaryQuery);
    
    googleGeneralData = this.renameDateColumnToDay(primaryData);
    
    return googleGeneralData;
  }

  private async getGAccountRow(clientIds: string[]): Promise<any[]> {
    const queryText = `
      SELECT *
      FROM websites site
      INNER JOIN google_accounts g_account ON site.id = g_account.site_id
      WHERE site.client_id IN (?) AND start_date IS NOT NULL
    `;
    try {
      const [result] = (await argosPool.query(queryText, [clientIds])) as [any[], any];
      const seenIds = new Set();
      const uniqueResults = result.filter((item) => {
        if (seenIds.has(item.id)) {
          return false;
        } else {
          seenIds.add(item.id);
          return true;
        }
      });
      return uniqueResults;
    } catch (error) {
      log.error('shopping-breakdown', 'Database query error:', error);
      throw error;
    }
  }

  private async getClientIds(website: string): Promise<string[]> {
    const query = website === 'All' ? `
      SELECT DISTINCT client_id
      FROM websites
    ` : `
      SELECT DISTINCT client_id
      FROM websites
      WHERE name = ?
    `;
    const [result] = (await argosPool.query(query, website === 'All' ? [] : [website])) as [any[], any];
    return result.map((row) => row.client_id);
  }

  private async getSiteData(website: string): Promise<any[]> {
    const query = website === 'All' ? `SELECT * FROM websites` : `SELECT * FROM websites WHERE name = ?`;
    const [result] = (await argosPool.query(query, website === 'All' ? [] : [website])) as [any[], any];
    return result;
  }

  private async getGAccountLags(accountId: string): Promise<any[]> {
    const query = `SELECT * FROM argos.conversion_lag_automation WHERE account_id in (${accountId})`;
    const [result] = (await argosPool.query(query, [accountId])) as [any[], any];
    return result;
  }

  private renameDateColumnToDay(data: DataRow[]): DataRow[] {
    return data.map((entry) => {
      const newEntry = { ...entry };
      const date = entry.segments?.date || (entry as any)['date'];
      return {
        ...newEntry,
        Day: date,
      };
    });
  }

  private async addLag(data: any[], gaAccountId: string): Promise<any[]> {
    if (!gaAccountId) {
        log.info('shopping-breakdown', 'No Google Account IDs provided, skipping lag adjustment.');
        return data;
    }

    const lagRows = await this.getGAccountLags(gaAccountId);

    if (!lagRows || lagRows.length === 0) {
        log.info('shopping-breakdown', 'No lag data found for the specified accounts, skipping lag adjustment.');
        return data;
    }

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    data.forEach(accountData => {
        if (Array.isArray(accountData)) {
            accountData.forEach((row: any) => {
                if (row && row.segments && row.segments.date && row.metrics) {
                    try {
                        const dataDate = new Date(row.segments.date);
                        const diffTime = yesterday.getTime() - dataDate.getTime();
                        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

                        const matchingRow = lagRows.find((r: any) => r.lag_days === diffDays);
                        const lagValue = matchingRow?.shopping_lag ?? 1;

                        row.lag = isNaN(lagValue) ? 1 : lagValue;
                        row.conversions = (row.metrics.conversions || 0) * row.lag;
                        row.conversion_value = (row.metrics.conversions_value || 0) * row.lag;
                    } catch (e) {
                        log.error('shopping-breakdown', 'Error processing lag for a row:', row, e);
                    }
                }
            });
        }
    });

    return data;
  }

  public async getShoppingBreakdownData(
    website: string,
    dateRange: { from: Date; to: Date },
    comparison: string,
    client_id?:string,
    selectedCategory?: string,
  ): Promise<any> {
    try {
      let campaignData: any[] = [];

      const googleAdsDimensionalService = new GoogleAdsDimensionalService();
      let googleAccounts = await googleAdsDimensionalService.getGoogleAdsAccountsV2(
              website,
              client_id,
            );

        if (website !== 'ALL') {
              googleAccounts = googleAccounts.filter((account) => account.websiteId == website);
        }

      const effectiveCategory = selectedCategory || 'Product Type L1 > L2 > L3 > L4 > L5';
      campaignData = await Promise.all(
        googleAccounts.map(async (account: any) => {
          const googleAccountRaw = String(account.googleAccountId);
          const currentResult = await this.getShoppingDataCurrent({
            selectedCategory: effectiveCategory,
            dateRange: {
              start: dateRange.from,
              end: dateRange.to,
            },
            googleAccountId: googleAccountRaw,
          });
          return currentResult;
        }),
      );

      const googleAccountIds = googleAccounts.map((account: any) => account.googleAccountId).join(',');
      const addLagsConversions = await this.addLag(campaignData, googleAccountIds);
      let structuredData = addLagsConversions
        .flat()
        .map((row: any) => {
          const { date, ...restSegments } = row.segments;
          return {
            ...row,
            segments: restSegments,
          };
        });
      if (effectiveCategory.includes('Google')) {
        structuredData = await buildCategoryPaths(structuredData, effectiveCategory);
        log.info('shopping-breakdown', '', structuredData);
      } else if (effectiveCategory.includes('Product Type L')) {
        structuredData = await buildProductTypeCategoryPaths(structuredData, effectiveCategory);
        log.info('shopping-breakdown', '', structuredData);
      } else {
        structuredData = await buildSingleCategoryPaths(structuredData, effectiveCategory);
        log.info('shopping-breakdown', '', structuredData);
      }
      return structuredData;
    } catch (error: any) {
      log.error('shopping-breakdown', 'Error fetching shopping breakdown data:', error);
      throw error;
    }
  }
}

export const googleAdsShoppingService = new GoogleAdsShoppingService();