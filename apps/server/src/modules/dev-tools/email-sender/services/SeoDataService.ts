// apps/server/src/modules/dev-tools/email-sender/services/SeoDataService.ts
import { argosPool } from '../../../../config/database';
import { RowDataPacket } from 'mysql2/promise';
import { ga4ApiService } from '../../test-api-calls/ga4-api/service';
import { gscApiService } from '../../test-api-calls/gsc-api/service';
import axios from 'axios';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface GanViewRow extends RowDataPacket {
  site_id: string;
  id: string;
  ga4: string | null;
  ga4_start: string | null;
}

interface UaOrganicRow extends RowDataPacket {
  date: string;
  transactions: number;
  revenue: number;
}

interface Ga4OrganicRow extends RowDataPacket {
  date: string;
  ecommercePurchases: number;
  purchaseRevenue: number;
}

interface GscRow {
  dataDate: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  runDate: string;
}

interface SiteInfoRow extends RowDataPacket {
  name: string;
  client_id: string;
}

export class SeoDataService {
  async getSeoExecutiveSummaryData(websiteId: string): Promise<any[]> {
    try {
      log.info('ChartService', `Fetching SEO executive summary data for site: ${websiteId}`);

      // Get the site info and client_id
      const [siteRows] = await argosPool.query<SiteInfoRow[]>(
        'SELECT name, client_id FROM site WHERE id = ?',
        [websiteId]
      );

      if (!siteRows || siteRows.length === 0) {
        throw new Error('Site not found');
      }

      const clientId = siteRows[0]!.client_id;

      // Query the gan_view table for the specified site_id
      const [ganRows] = await argosPool.query<GanViewRow[]>(
        'SELECT site_id, id, ga4, ga4_start FROM gan_view WHERE site_id = ?',
        [websiteId]
      );

      if (!ganRows || ganRows.length === 0) {
        throw new Error('No GAN data found for the specified site');
      }

      const ganData = ganRows[0]!;
      const uaId = ganData.id;
      const ga4Id = ganData.ga4;
      
      let uaRows: UaOrganicRow[] = [];
      let ga4Rows: Ga4OrganicRow[] = [];
      let gscRows: GscRow[] = [];
      
      // Query the ua_organic_data table if available
      if (uaId) {
        [uaRows] = await argosPool.query<UaOrganicRow[]>(
          'SELECT date, transactions, revenue FROM ua_organic_data WHERE ua_view = ?',
          [uaId]
        );
      }

      // Query the ga4_organic_data table if available
      if (ga4Id) {
        [ga4Rows] = await argosPool.query<Ga4OrganicRow[]>(
          'SELECT date, ecommercePurchases, purchaseRevenue FROM ga4_organic_data WHERE propertyId = ?',
          [ga4Id]
        );

        // Try to fetch GA4 data from API if available
        try {
          const ga4Response = await ga4ApiService.getOrganicRevenueData(websiteId);
          if (ga4Response && ga4Response.length > 0) {
            log.info('ChartService', `Successfully fetched ${ga4Response.length} GA4 data points via API`);
            ga4Rows = ga4Response.map(item => ({
              date: item.date,
              ecommercePurchases: item.ecommercePurchases,
              purchaseRevenue: item.purchaseRevenue
            } as Ga4OrganicRow));
          }
        } catch (ga4Error) {
          log.warn('ChartService', 'Error fetching GA4 data via API, using database data:', ga4Error);
        }
      }

      // Fetch GSC data from GSC API
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 1200);
      
      const formattedStartDate = startDate.toISOString().split('T')[0]!;
      const formattedEndDate = yesterday.toISOString().split('T')[0]!;

      try {
        const gscApiResponse = await gscApiService.getSearchAnalytics({
          clientId: clientId.toString(),
          websiteId: websiteId,
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          dimensions: ['date'],
          searchType: 'web',
          rowLimit: 25000
        });

        if (gscApiResponse.success && gscApiResponse.data && gscApiResponse.data.rows) {
          gscRows = gscApiResponse.data.rows.map((row: any) => {
            const date = row.keys && row.keys[0] ? row.keys[0] : '';
            return {
              dataDate: date,
              clicks: Number(row.clicks || 0),
              impressions: Number(row.impressions || 0),
              ctr: Number(row.ctr || 0),
              position: Number(row.position || 0),
              runDate: new Date().toISOString().split('T')[0]!
            };
          });
        }
      } catch (error) {
        log.warn('ChartService', 'Error fetching GSC data from API:', error);
      }

      // Consolidate data same way as executive summary
      const processedDays = new Map();
      const consolidatedData = [];

      // Process GSC data first
      if (gscRows && gscRows.length > 0) {
        for (const item of gscRows) {
          if (!item.dataDate) continue;
          consolidatedData.push({
            date: item.dataDate,
            impressions: item.impressions || 0,
            clicks: item.clicks || 0,
            position: item.position || 0,
            revenue: 0,
            transactions: 0
          });
          processedDays.set(item.dataDate, consolidatedData.length - 1);
        }
      }

      // Process GA4 organic data first (if available)
      if (ga4Rows && ga4Rows.length > 0) {
        for (const item of ga4Rows) {
          if (!item.date) continue;
          if (processedDays.has(item.date)) {
            const index = processedDays.get(item.date);
            consolidatedData[index]!.revenue = item.purchaseRevenue || consolidatedData[index]!.revenue;
            consolidatedData[index]!.transactions = item.ecommercePurchases || consolidatedData[index]!.transactions;
          } else {
            consolidatedData.push({
              date: item.date,
              impressions: 0,
              clicks: 0,
              position: 0,
              revenue: item.purchaseRevenue || 0,
              transactions: item.ecommercePurchases || 0
            });
            processedDays.set(item.date, consolidatedData.length - 1);
          }
        }
      }

      // Then UA organic data as fallback
      if (uaRows && uaRows.length > 0) {
        for (const item of uaRows) {
          if (!item.date) continue;
          if (processedDays.has(item.date)) {
            const index = processedDays.get(item.date);
            if (consolidatedData[index]!.revenue === 0) {
              consolidatedData[index]!.revenue = item.revenue || 0;
              consolidatedData[index]!.transactions = item.transactions || 0;
            }
          } else {
            consolidatedData.push({
              date: item.date,
              impressions: 0,
              clicks: 0,
              position: 0,
              revenue: item.revenue || 0,
              transactions: item.transactions || 0
            });
            processedDays.set(item.date, consolidatedData.length - 1);
          }
        }
      }

      // Sort by date
      consolidatedData.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      // Send to R API same way as executive summary
      if (consolidatedData.length > 0) {
        const validatedData = consolidatedData.map(item => ({
          date: item.date,
          impressions: Number(item.impressions || 0),
          clicks: Number(item.clicks || 0),
          revenue: Number(item.revenue || 0),
          transactions: Number(item.transactions || 0),
          position: Number(item.position || 0)
        }));

        // Call R API to get forecast data
        try {
          const response = await axios.post(`${env.R_API_URL}/forecast/metrics`, validatedData, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 60000,
          });

          if (response.data && response.data.success !== false) {
            return response.data;
          } else {
            log.warn('ChartService', 'R API returned unsuccessful response');
            return [];
          }
        } catch (error) {
          log.error('ChartService', 'Error calling R API:', error);
          return [];
        }
      }

      return [];
    } catch (error) {
      log.error('ChartService', 'Error in getSeoExecutiveSummaryData:', error);
      throw error;
    }
  }
}