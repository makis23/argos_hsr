// apps/server/src/modules/seo/exec-summary/routes.ts
import { Router, Request, Response } from 'express';
import { param, validationResult } from 'express-validator';
import { argosPool } from '../../../config/database';
import { checkModulePermission } from '../../admin/modulePermissions/middleware';
import { RowDataPacket } from 'mysql2';
import { serverForecastService } from './services/ServerForecastService';
import { gscApiService } from '../../dev-tools/test-api-calls/gsc-api/service';
import { ga4ApiService } from '../../dev-tools/test-api-calls/ga4-api/service';
import { log } from '../../../utils/log';

interface Ga4OrganicRow {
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

const router = Router();

router.get(
  '/gan-data/:siteId',
  checkModulePermission('seo', 'access'),
  param('siteId').isString().notEmpty().withMessage('Site ID is required'),
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: 'Invalid site ID',
        details: errors.array()
      });
    }

    const siteId = req.params.siteId;
    log.info('SEO', `Fetching data for site ID: ${siteId}`);

    try {
      // First, get the site name and client_id
      const [siteRows] = await argosPool.query<SiteInfoRow[]>(
        'SELECT name, client_id FROM websites WHERE id = ?',
        [siteId]
      );

      if (!siteRows || siteRows.length === 0) {
        return res.json({
          success: false,
          error: 'Site not found'
        });
      }

      const siteName = siteRows[0]!.name;
      const clientId = siteRows[0]!.client_id;

      let ga4Rows: Ga4OrganicRow[] = [];
      let gscRows: GscRow[] = [];

      // Fetch GA4 organic revenue data live (no stored table fallback - the API
      // itself returns [] if this site has no GA4 property configured)
      try {
        log.info('SEO', `Fetching GA4 organic revenue data via API for site ${siteId}`);
        const ga4Response = await ga4ApiService.getOrganicRevenueData(siteId || '');
        if (ga4Response && ga4Response.length > 0) {
          ga4Rows = ga4Response.map(item => ({
            date: item.date,
            ecommercePurchases: item.ecommercePurchases,
            purchaseRevenue: item.purchaseRevenue
          }));
          log.info('SEO', `Fetched ${ga4Rows.length} GA4 organic data points via API`);
        }
      } catch (ga4Error) {
        log.error('SEO', 'Error fetching GA4 organic revenue data via API:', ga4Error);
      }

      // Calculate date range (1200 days ago to yesterday)
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 1200);
      
      const formattedStartDate = startDate.toISOString().split('T')[0];
      const formattedEndDate = yesterday.toISOString().split('T')[0];

      // Fetch GSC data from GSC API
      try {
        log.info('SEO', `Fetching GSC data via API from ${formattedStartDate} to ${formattedEndDate}`);
        
        const gscApiResponse = await gscApiService.getSearchAnalytics({
          clientId: clientId.toString(),
          websiteId: siteId || '',
          startDate: formattedStartDate || '',
          endDate: formattedEndDate || '',
          dimensions: ['date'],
          searchType: 'web',
          rowLimit: 25000
        });

        if (gscApiResponse.success && gscApiResponse.data && gscApiResponse.data.rows) {
          gscRows = gscApiResponse.data.rows.map((row: any) => {
            // GSC API returns date in YYYY-MM-DD format in the keys array
            const date = row.keys && row.keys[0] ? row.keys[0] : '';
            
            return {
              dataDate: date,
              clicks: Number(row.clicks || 0),
              impressions: Number(row.impressions || 0),
              ctr: Number(row.ctr || 0),
              position: Number(row.position || 0),
              runDate: new Date().toISOString().split('T')[0] || ''
            };
          });
          
          log.info('SEO', `GSC API results: ${gscRows.length} rows found`);
        } else {
          log.warn('SEO', 'GSC API returned no data or failed:', gscApiResponse.error);
          log.info('SEO', 'GSC API response:', JSON.stringify(gscApiResponse, null, 2));
        }
      } catch (error) {
        log.error('SEO', 'Error fetching GSC data from API:', error);
        // Continue with the rest of the data even if GSC API fails
      }

      // Return site info, GA4 organic data, and GSC data
      // (uaOrganicData is kept as an always-empty array for response-shape compatibility -
      // Universal Analytics has no live API and its stored data is retired)
      return res.json({
        success: true,
        data: {
          ganData: { site_id: siteId, name: siteName, client_id: clientId },
          uaOrganicData: [],
          ga4OrganicData: ga4Rows || [],
          gscData: gscRows || [],
          firstTouchConversionData: [] // Empty array since we're no longer using this
        }
      });
    } catch (error) {
      log.error('SEO', 'Error fetching data:', error);
      return res.status(500).json({
        success: false,
        error: 'Failed to fetch data',
        details: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
);

router.post(
  '/forecast-proxy',
  checkModulePermission('seo', 'access'),
  async (req: Request, res: Response) => {
    // Forward the request to the R API through our proxy service
    await serverForecastService.proxyForecastRequest(req, res);
  }
);

export const ForecastDataRoutes = router;