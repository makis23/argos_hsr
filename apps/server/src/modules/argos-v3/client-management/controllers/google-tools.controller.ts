// apps/server/src/modules/argos-v3/client-management/controllers/google-tools.controller.ts
import { Request, Response } from 'express';
import { googleToolsService } from '../services';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';



class GoogleToolsController {
  /**
   * Get Google tools configuration for a website
   */
  getGoogleTools = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      const tools = await googleToolsService.getGoogleTools(parseInt(websiteId));

      res.json({
        success: true,
        data: tools
      });
    } catch (error) {
      log.error('client-management', 'Error in getGoogleTools:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch Google tools'
      });
    }
    return;
  };

  /**
   * Save Google tools configuration for a website
   */
  saveGoogleTools = async (req: Request, res: Response) => {
    try {
      const { websiteId } = req.params;
      const { ga4, gmc, gsc } = req.body;

      if (!websiteId) {
        return res.status(400).json({
          success: false,
          error: 'Website ID is required'
        });
      }

      await googleToolsService.saveGoogleTools(parseInt(websiteId), {
        ga4,
        gmc,
        gsc
      });

      res.json({
        success: true
      });
    } catch (error) {
      log.error('client-management', 'Error in saveGoogleTools:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to save Google tools'
      });
    }
    return;
  };

  /**
   * Test GA4 connection - Use propertyId directly without database lookup
   */
  testGA4Connection = async (req: Request, res: Response) => {
    try {
      const { propertyId, startDate, endDate } = req.body;

      if (!propertyId) {
        return res.status(400).json({
          success: false,
          error: 'Property ID is required'
        });
      }

      log.info('GA4 Test', 'Testing connection:', { propertyId, startDate, endDate });

      // Import required libraries directly
      const { BetaAnalyticsDataClient } = await import('@google-analytics/data');
      const { GoogleAuth } = await import('google-auth-library');
    

      if (!env.GA4_CLIENT_ID || !env.GA4_CLIENT_SECRET || !env.GA4_REFRESH_TOKEN) {
        return res.status(500).json({
          success: false,
          error: 'GA4 API is not configured on the server'
        });
      }

      // Create auth directly
      const auth = new GoogleAuth({
        credentials: {
          client_id: env.GA4_CLIENT_ID,
          client_secret: env.GA4_CLIENT_SECRET,
          refresh_token: env.GA4_REFRESH_TOKEN,
          type: 'authorized_user',
        },
        scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
      });

      const analyticsDataClient = new BetaAnalyticsDataClient({ auth });

      // Make request directly with the provided propertyId
      const request = {
        property: `properties/${propertyId}`,
        dateRanges: [{
          startDate: startDate,
          endDate: endDate
        }],
        dimensions: [{ name: 'landingPage' }],
        metrics: [{ name: 'sessions' }],
        limit: 5,
        orderBys: [{
          metric: {
            metricName: 'sessions'
          },
          desc: true
        }]
      };

      const [response] = await analyticsDataClient.runReport(request);

      log.info('GA4 Test', 'Result success: true');

      if (response.rows && response.rows.length > 0) {
        const formattedData = response.rows.map((row: any) => ({
          landingPage: row.dimensionValues?.[0]?.value || '',
          sessions: parseInt(row.metricValues?.[0]?.value || '0')
        }));

        res.json({
          success: true,
          data: formattedData
        });
      } else {
        res.json({
          success: true,
          data: []
        });
      }
    } catch (error: any) {
      log.error('GA4 Test', 'Exception:', error);
      res.json({
        success: false,
        error: error.message || 'Failed to test GA4 connection'
      });
    }
    return;
  };

  /**
   * Test GMC connection - direct Merchant API v1 access to the merchant account
   */
  testGMCConnection = async (req: Request, res: Response) => {
    try {
      const { merchantId } = req.body;

      if (!merchantId) {
        return res.status(400).json({
          success: false,
          error: 'Merchant ID is required'
        });
      }

      log.info('GMC Test', 'Testing connection for merchant:', merchantId);

      const { getAccount, listProducts, MerchantApiError } = await import('../../../../services/merchant-api/index.js');

      // Merchant API v1 reaches an account directly; there is no agency-level
      // product listing to fall back to (the old Content API fallback listed the
      // agency account's own products, not the client's).
      try {
        await getAccount(merchantId);
      } catch (error: any) {
        if (error instanceof MerchantApiError && error.isNoAccess) {
          return res.json({
            success: false,
            error: `The Argos service account has no access to Merchant Center account ${merchantId}. Add it in Merchant Center → People and access.`
          });
        }
        throw error;
      }

      const firstPage = await listProducts(merchantId, 5).next();
      const products = firstPage.done ? [] : firstPage.value;

      log.info('GMC Test', 'Retrieved products:', products.length);

      if (products && products.length > 0) {
        const sampleProducts = products.slice(0, 5).map((product) => {
          const approved = (product.productStatus?.destinationStatuses ?? []).some(
            d => (d.approvedCountries ?? []).length > 0
          );
          return {
            title: product.productAttributes?.title || '',
            description: (product.productAttributes?.description || '').substring(0, 100),
            approvalStatus: approved ? 'approved' : 'pending'
          };
        });

        res.json({
          success: true,
          data: sampleProducts
        });
      } else {
        log.error('GMC Test', 'No products found');
        res.json({
          success: false,
          error: 'No products found in this Merchant Center account'
        });
      }
    } catch (error: any) {
      log.error('GMC Test', 'Error:', error);
      res.json({
        success: false,
        error: error.message || 'Failed to connect to GMC'
      });
    }
    return;
  };

  /**
   * Test GSC connection using the provided URL directly (not from database)
   */
  testGSCConnection = async (req: Request, res: Response) => {
    try {
      const { gscUrl } = req.body;

      if (!gscUrl) {
        return res.status(400).json({
          success: false,
          error: 'GSC URL is required'
        });
      }

      log.info('GSC Test', 'Testing connection:', { gscUrl });

      // Import GSC service
      const { gscApiService } = await import('../../../dev-tools/test-api-calls/gsc-api/service.js');

      // First, verify the site exists in the account
      const sitesResult = await gscApiService.getSites();

      log.info('GSC Test', 'Sites response:', sitesResult.success);

      if (!sitesResult.success || !sitesResult.data?.siteEntry) {
        log.error('GSC Test', 'Failed to fetch sites');
        return res.json({
          success: false,
          error: 'Failed to fetch GSC sites'
        });
      }

      const site = sitesResult.data.siteEntry.find((s: any) => s.siteUrl === gscUrl);

      if (!site) {
        log.error('GSC Test', 'Site not found:', gscUrl);
        return res.json({
          success: false,
          error: 'This GSC URL is not accessible with the current credentials'
        });
      }

      log.info('GSC Test', 'Site found, fetching analytics...');

      // Calculate date range
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const formatDate = (date: Date) => date.toISOString().split('T')[0];

      // Use the direct API call method instead of the service method that looks up from DB
      const axios = await import('axios');
   
      
      // Get access token directly
      let accessToken = env.GSC_ACCESS_TOKEN;
      
      // If we have a refresh token, use it to get a fresh access token
      if (env.GSC_REFRESH_TOKEN && env.GSC_CLIENT_ID && env.GSC_CLIENT_SECRET) {
        try {
          const tokenResponse = await axios.default.post('https://oauth2.googleapis.com/token', {
            client_id: env.GSC_CLIENT_ID,
            client_secret: env.GSC_CLIENT_SECRET,
            refresh_token: env.GSC_REFRESH_TOKEN,
            grant_type: 'refresh_token'
          });
          
          if (tokenResponse.data.access_token) {
            accessToken = tokenResponse.data.access_token;
          }
        } catch (err) {
          log.error('GSC Test', 'Token refresh failed:', err);
        }
      }
      
      // Make direct API call to GSC with the provided URL
      const encodedSiteUrl = encodeURIComponent(gscUrl);
      const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodedSiteUrl}/searchAnalytics/query`;
      
      const analyticsResponse = await axios.default.post(endpoint, {
        startDate: formatDate(sevenDaysAgo),
        endDate: formatDate(yesterday),
        dimensions: [],
        rowLimit: 1
      }, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      });

      log.info('GSC Test', 'Analytics response success');

      let totalClicks = 0;
      let totalImpressions = 0;

      if (analyticsResponse.data?.rows && analyticsResponse.data.rows.length > 0) {
        const row = analyticsResponse.data.rows[0];
        totalClicks = row?.clicks || 0;
        totalImpressions = row?.impressions || 0;
      }

      log.info('GSC Test', 'Final metrics:', { totalClicks, totalImpressions });

      res.json({
        success: true,
        data: {
          siteUrl: site.siteUrl,
          permissionLevel: site.permissionLevel,
          totalClicks,
          totalImpressions
        }
      });
    } catch (error: any) {
      log.error('GSC Test', 'Exception:', error);
      
      if (error.response?.data) {
        log.error('GSC Test', 'API Error:', error.response.data);
      }
      
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to test GSC connection'
      });
    }
    return;
  };
}

export const googleToolsController = new GoogleToolsController();