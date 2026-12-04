// apps/server/src/modules/dev-tools/google-ads-api/service.ts

import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface GoogleAdsQueryParams {
  clientId: string;
  websiteId: string;
  startDate: string;
  endDate: string;
  queryType: 'geographic' | 'campaign_channel' | 'shopping_performance' | 'pmax_network' | 'pmax_product_data' | 'hardcoded_test';
  geoType?: 'metro' | 'city';
  metrics?: string[];
  dimensions?: string[];
  runAll?: boolean;
}

interface GoogleAdsApiResponse {
  success: boolean;
  data?: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    queryType: string;
    accountId: string;
    parameters: any;
    timestamp: string;
    query?: string;
  };
}

interface AccountResult {
  accountId: string;
  websiteId: string;
  websiteName: string;
  clientName: string;
  success: boolean;
  data?: any;
  error?: string;
  rowCount?: number;
}

export class GoogleAdsDevToolsService {
  private static instance: GoogleAdsDevToolsService;

  private constructor() {}

  public static getInstance(): GoogleAdsDevToolsService {
    if (!GoogleAdsDevToolsService.instance) {
      GoogleAdsDevToolsService.instance = new GoogleAdsDevToolsService();
    }
    return GoogleAdsDevToolsService.instance;
  }

  public async executeQuery(params: GoogleAdsQueryParams): Promise<GoogleAdsApiResponse> {
    try {
      if (params.runAll) {
        return await this.executeQueryAllAccounts(params);
      }

      if (params.queryType === 'pmax_product_data') {
        return await this.executePmaxProductDataQuery(params);
      }

      log.info('GoogleAdsDevTools', `Executing ${params.queryType} query for website: ${params.websiteId}`);
      
      const account = await this.getGoogleAdsAccount(params.websiteId, params.clientId);
      
      if (!account) {
        return {
          success: false,
          error: {
            message: `No Google Ads account found for website ${params.websiteId}`,
            status: 404
          }
        };
      }

      const query = this.buildQuery(params);
      if (!query) {
        return {
          success: false,
          error: { message: `Invalid query type: ${params.queryType}`, status: 400 }
        };
      }

      log.info('GoogleAdsDevTools', 'Executing query:', query);

      const googleAdsAuth = await this.getGoogleAdsClient();
      const customer = googleAdsAuth.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const results = await customer.query(query).catch(error => {
        log.error('GoogleAdsDevTools', 'Query execution error:', error);
        throw error;
      });

      log.info('GoogleAdsDevTools', `Query returned ${results?.length || 0} results`);

      return {
        success: true,
        data: results,
        meta: {
          queryType: params.queryType,
          accountId: account.googleAccountId,
          parameters: params,
          timestamp: new Date().toISOString(),
          query
        }
      };

    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error executing query:', error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Unknown error occurred',
          status: 500,
          details: error
        }
      };
    }
  }

  private async executePmaxProductDataQuery(params: GoogleAdsQueryParams): Promise<GoogleAdsApiResponse> {
    try {
      if (params.runAll) {
        return await this.executePmaxProductDataAllAccounts(params);
      }

      const account = await this.getGoogleAdsAccount(params.websiteId, params.clientId);
      if (!account) {
        return {
          success: false,
          error: { message: `No Google Ads account found for website ${params.websiteId}`, status: 404 }
        };
      }

      const googleAdsAuth = await this.getGoogleAdsClient();
      const customer = googleAdsAuth.getClient().Customer({
        customer_id: account.googleAccountId,
        login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
      });

      const totalQuery = this.buildPmaxTotalSpendQuery(params);
      const productQuery = this.buildPmaxProductSpendQuery(params);

      log.info('GoogleAdsDevTools', `Executing PMax product data queries for account: ${account.googleAccountId}`);

      const [totalRows, productRows] = await Promise.all([
        customer.query(totalQuery).catch(err => { log.error('GoogleAdsDevTools', 'Total PMax query error:', err); throw err; }),
        customer.query(productQuery).catch(err => { log.error('GoogleAdsDevTools', 'Product PMax query error:', err); throw err; })
      ]);

      const productAgg = this.aggregateProductRows(productRows);

      return {
        success: true,
        data: {
          totalPmax: totalRows,
          productPmax: productAgg,
          totalPmaxRowCount: totalRows?.length || 0,
          productPmaxRowCount: productRows?.length || 0
        },
        meta: {
          queryType: params.queryType,
          accountId: account.googleAccountId,
          parameters: params,
          timestamp: new Date().toISOString(),
          query: `-- Total PMax Spend:\n${totalQuery}\n\n-- Product Feed Spend:\n${productQuery}`
        }
      };
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error in executePmaxProductDataQuery:', error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Unknown error occurred',
          status: 500,
          details: error
        }
      };
    }
  }

  private async executeQueryAllAccounts(params: GoogleAdsQueryParams): Promise<GoogleAdsApiResponse> {
    try {
      log.info('GoogleAdsDevTools', `Running ${params.queryType} across ALL accounts`);

      const accounts = await this.getAllActiveGoogleAdsAccounts();

      if (accounts.length === 0) {
        return {
          success: false,
          error: { message: 'No active Google Ads accounts found', status: 404 }
        };
      }

      log.info('GoogleAdsDevTools', `Found ${accounts.length} active accounts`);

      const query = this.buildQuery(params);
      if (!query) {
        return {
          success: false,
          error: { message: `Invalid query type: ${params.queryType}`, status: 400 }
        };
      }

      const googleAdsAuth = await this.getGoogleAdsClient();
      const results: AccountResult[] = [];

      for (const account of accounts) {
        try {
          const customer = googleAdsAuth.getClient().Customer({
            customer_id: account.googleAccountId,
            login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
            refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
          });

          const rows = await customer.query(query);

          results.push({
            accountId: account.googleAccountId,
            websiteId: account.websiteId,
            websiteName: account.websiteName,
            clientName: account.clientName,
            success: true,
            data: rows,
            rowCount: rows?.length || 0
          });

          log.info('GoogleAdsDevTools', `Account ${account.googleAccountId} (${account.websiteName}): ${rows?.length || 0} rows`);
        } catch (err) {
          log.error('GoogleAdsDevTools', `Error querying account ${account.googleAccountId}:`, err);
          results.push({
            accountId: account.googleAccountId,
            websiteId: account.websiteId,
            websiteName: account.websiteName,
            clientName: account.clientName,
            success: false,
            error: err instanceof Error ? err.message : 'Unknown error',
            rowCount: 0
          });
        }
      }

      return {
        success: true,
        data: results,
        meta: {
          queryType: params.queryType,
          accountId: 'ALL',
          parameters: params,
          timestamp: new Date().toISOString(),
          query
        }
      };
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error in executeQueryAllAccounts:', error);
      return {
        success: false,
        error: {
          message: error instanceof Error ? error.message : 'Unknown error occurred',
          status: 500,
          details: error
        }
      };
    }
  }

  private async executePmaxProductDataAllAccounts(params: GoogleAdsQueryParams): Promise<GoogleAdsApiResponse> {
    try {
      const accounts = await this.getAllActiveGoogleAdsAccounts();
      if (accounts.length === 0) {
        return { success: false, error: { message: 'No active Google Ads accounts found', status: 404 } };
      }

      const googleAdsAuth = await this.getGoogleAdsClient();
      const totalQuery = this.buildPmaxTotalSpendQuery(params);
      const productQuery = this.buildPmaxProductSpendQuery(params);
      const results: AccountResult[] = [];

      for (const account of accounts) {
        try {
          const customer = googleAdsAuth.getClient().Customer({
            customer_id: account.googleAccountId,
            login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
            refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
          });

          const [totalRows, productRows] = await Promise.all([
            customer.query(totalQuery),
            customer.query(productQuery)
          ]);

          const productAgg = this.aggregateProductRows(productRows);

          results.push({
            accountId: account.googleAccountId,
            websiteId: account.websiteId,
            websiteName: account.websiteName,
            clientName: account.clientName,
            success: true,
            data: {
              totalPmax: totalRows,
              productPmax: productAgg,
              totalPmaxRowCount: totalRows?.length || 0,
              productPmaxRowCount: productRows?.length || 0
            },
            rowCount: (totalRows?.length || 0) + (productAgg?.length || 0)
          });
        } catch (err) {
          log.error('GoogleAdsDevTools', `Error querying account ${account.googleAccountId}:`, err);
          results.push({
            accountId: account.googleAccountId,
            websiteId: account.websiteId,
            websiteName: account.websiteName,
            clientName: account.clientName,
            success: false,
            error: err instanceof Error ? err.message : 'Unknown error',
            rowCount: 0
          });
        }
      }

      return {
        success: true,
        data: results,
        meta: {
          queryType: params.queryType,
          accountId: 'ALL',
          parameters: params,
          timestamp: new Date().toISOString(),
          query: `-- Total PMax Spend:\n${totalQuery}\n\n-- Product Feed Spend:\n${productQuery}`
        }
      };
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error in executePmaxProductDataAllAccounts:', error);
      return {
        success: false,
        error: { message: error instanceof Error ? error.message : 'Unknown error occurred', status: 500, details: error }
      };
    }
  }

  private aggregateProductRows(rows: any[]): any[] {
    const map = new Map<string, any>();

    for (const row of rows) {
      const key = `${row.campaign?.id || ''}|${row.segments?.date || ''}`;
      if (!map.has(key)) {
        map.set(key, {
          campaign: row.campaign,
          segments: { date: row.segments?.date },
          metrics: {
            cost_micros: 0,
            conversions: 0,
            conversions_value: 0,
            impressions: 0,
            clicks: 0
          }
        });
      }
      const entry = map.get(key)!;
      entry.metrics.cost_micros += Number(row.metrics?.cost_micros || 0);
      entry.metrics.conversions += Number(row.metrics?.conversions || 0);
      entry.metrics.conversions_value += Number(row.metrics?.conversions_value || 0);
      entry.metrics.impressions += Number(row.metrics?.impressions || 0);
      entry.metrics.clicks += Number(row.metrics?.clicks || 0);
    }

    return Array.from(map.values());
  }

  private buildQuery(params: GoogleAdsQueryParams): string | null {
    switch (params.queryType) {
      case 'geographic':
        return this.buildGeographicQuery(params);
      case 'campaign_channel':
        return this.buildCampaignChannelQuery(params);
      case 'shopping_performance':
        return this.buildShoppingPerformanceQuery(params);
      case 'pmax_network':
        return this.buildPmaxNetworkQuery(params);
      case 'pmax_product_data':
        return null;
case 'hardcoded_test':
        const today = new Date().toISOString().split('T')[0];
        // FIX: Changed FROM campaign to FROM search_term_view to match your BQ table
        return `
          SELECT 
            campaign.name, 
            metrics.cost_micros, 
            metrics.conversions_value, 
            metrics.clicks, 
            metrics.impressions 
          FROM search_term_view 
          WHERE segments.date BETWEEN '2023-07-01' AND '${today}' 
          ORDER BY metrics.cost_micros DESC 
          LIMIT 5
        `;
      default:
        return null;
    }
  }

  private buildGeographicQuery(params: GoogleAdsQueryParams): string {
    const geoField = params.geoType === 'metro' 
      ? 'segments.geo_target_metro'
      : 'segments.geo_target_city';

    return `
      SELECT
        geographic_view.country_criterion_id,
        ${geoField},
        campaign.id,
        campaign.name,
        segments.date,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM geographic_view
      WHERE segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY segments.date DESC
    `;
  }

  private buildCampaignChannelQuery(params: GoogleAdsQueryParams): string {
    return `
      SELECT
        campaign.name,
        campaign.id,
        campaign.advertising_channel_type
      FROM campaign
      WHERE segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY campaign.id
    `;
  }

  private buildShoppingPerformanceQuery(params: GoogleAdsQueryParams): string {
    const metrics = params.metrics || ['cost_micros', 'conversions', 'conversions_value'];
    const dimensions = params.dimensions || ['date', 'product_country', 'campaign.name'];

    const metricsStr = metrics.map(m => `metrics.${m}`).join(',\n        ');
    
    const dimensionsStr = dimensions.map(d => {
      if (d.startsWith('campaign.') || d.startsWith('segments.')) {
        return d;
      } else if (d === 'date' || d === 'product_country') {
        return `segments.${d}`;
      }
      return d;
    }).join(',\n        ');

    return `
      SELECT
        ${dimensionsStr},
        ${metricsStr}
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY segments.date DESC
    `;
  }

  private buildPmaxNetworkQuery(params: GoogleAdsQueryParams): string {
    return `
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        segments.ad_network_type,
        segments.date,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY campaign.name, segments.date DESC
    `;
  }

  private buildPmaxTotalSpendQuery(params: GoogleAdsQueryParams): string {
    return `
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        segments.date,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.impressions,
        metrics.clicks
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY campaign.name, segments.date DESC
    `;
  }

  private buildPmaxProductSpendQuery(params: GoogleAdsQueryParams): string {
    return `
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        segments.date,
        segments.product_item_id,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.impressions,
        metrics.clicks
      FROM shopping_performance_view
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'
      ORDER BY campaign.name, segments.date DESC
    `;
  }

  private async getGoogleAdsAccount(websiteId: string, clientId: string): Promise<any> {
    try {
      const [clientRows] = await argosPool.query<RowDataPacket[]>(
        `SELECT  id FROM clients WHERE id = ?`,
        [clientId]
      );

      if (clientRows.length === 0) {
        return null;
      }

      const recordId = clientRows[0]!. id;

      const query = `
        SELECT
          g.id as googleAccountId,
          g.site_id as websiteId,
          s.name as websiteName,
          c. id as clientRecordId,
          c.name as clientName
        FROM google_accounts g
        JOIN websites s ON g.site_id = s.id
        JOIN clients c ON s.client_id = c. id
        WHERE s.id = ?
          AND c. id = ?
          AND g.start_date IS NOT NULL
      `;

      const [rows] = await argosPool.query<RowDataPacket[]>(query, [websiteId, recordId]);
      return rows.length > 0 ? rows[0] : null;
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error fetching account:', error);
      throw error;
    }
  }

  private async getAllActiveGoogleAdsAccounts(): Promise<any[]> {
    try {
      const query = `
        SELECT
          g.id as googleAccountId,
          g.site_id as websiteId,
          s.name as websiteName,
          c.name as clientName
        FROM google_accounts g
        JOIN websites s ON g.site_id = s.id
        JOIN clients c ON s.client_id = c. id
        WHERE g.start_date IS NOT NULL
          AND g.end_date IS NULL
          AND c.status = 'Active'
        ORDER BY c.name, s.name
      `;

      const [rows] = await argosPool.query<RowDataPacket[]>(query);
      return rows;
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error fetching all accounts:', error);
      throw error;
    }
  }

  private async getGoogleAdsClient(): Promise<GoogleAdsAuth> {
    try {
      const googleAdsAuth = GoogleAdsAuth.getInstance();
      await googleAdsAuth.refreshClient();
      return googleAdsAuth;
    } catch (error) {
      log.error('GoogleAdsDevTools', 'Error getting client:', error);
      throw error;
    }
  }
}

export const googleAdsDevToolsService = GoogleAdsDevToolsService.getInstance();