// apps/server/src/modules/sem/pivot-tables/routes/export-routes.ts
import express, { Router, Request, Response } from 'express';
import { createObjectCsvStringifier } from 'csv-writer';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import { argosPool } from '../../../../config/database';
import { GoogleAdsAuth } from '../../../../config/googleAdsAuth';
import env from '../../../../config/env';
import { DimensionUtils } from '../services/DimensionUtils';
import { BingAdsApiService } from '../../../dev-tools/bing-ads-api/service';
import { log } from '../../../../utils/log';

const bingAdsService = new BingAdsApiService();

const dimensionUtils = new DimensionUtils();

const router: Router = express.Router();

router.get('/export-raw-campaign-data',
  checkModulePermission('sem', 'access'),
  async (req: Request, res: Response) => {
    const { websiteId, startDate, endDate } = req.query;

    if (!websiteId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        error: 'Website ID, start date, and end date are required'
      });
    }

    try {
      // Fetch Google Ads data
      const googleAdsData = await fetchGoogleAdsCampaignData(
        websiteId as string,
        startDate as string,
        endDate as string
      );

      // Fetch Microsoft Ads data
      const microsoftAdsData = await fetchMicrosoftAdsCampaignData(
        websiteId as string,
        startDate as string,
        endDate as string
      );

      // Combine all data
      const allData = [...googleAdsData, ...microsoftAdsData];

      // Convert to CSV
      const csvStringifier = createObjectCsvStringifier({
        header: [
          { id: 'platform', title: 'Platform' },
          { id: 'date', title: 'Date' },
          { id: 'campaignId', title: 'Campaign ID' },
          { id: 'campaignName', title: 'Campaign Name' },
          { id: 'advertisingChannelType', title: 'Advertising Channel Type' },
          { id: 'tier', title: 'Tier' },
          { id: 'impressions', title: 'Impressions' },
          { id: 'clicks', title: 'Clicks' },
          { id: 'cost', title: 'Cost' },
          { id: 'conversions', title: 'Conversions' },
          { id: 'conversionValue', title: 'Revenue' }
        ]
      });

      const csvHeader = csvStringifier.getHeaderString();
      const csvRecords = csvStringifier.stringifyRecords(allData);
      const csvContent = csvHeader + csvRecords;

      // Send CSV as file
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=raw-campaign-data-${websiteId}-${new Date().toISOString().split('T')[0]}.csv`);

      return res.status(200).send(csvContent);
    } catch (error) {
      log.error('pivot-tables', 'Error exporting raw campaign data:', error);
      return res.status(500).json({
        success: false,
        error: 'Failed to export raw campaign data'
      });
    }
  }
);

// Fetch raw Google Ads campaign data
async function fetchGoogleAdsCampaignData(
  websiteId: string,
  startDate: string,
  endDate: string
): Promise<any[]> {
  try {
    // Get Google Ads accounts for the specified website without the '<NA>' filter in the SQL
    const [accountRows] = await argosPool.query(`
      SELECT
        g.id as googleAccountId,
        s.id as websiteId,
        s.name as websiteName,
        c.id as clientId,
        c.name as clientName,
        g.start_date
      FROM argos.google_accounts g
      JOIN argos.websites s ON g.site_id = s.id
      JOIN argos.clients c ON s.client_id = c.id
      WHERE g.site_id = ? AND g.start_date IS NOT NULL
    `, [websiteId]);

    // Filter out rows with '<NA>' start date after the query
    const validAccounts = (accountRows as any[]).filter(row => {
      const startDate = row.start_date;
      // Skip accounts with '<NA>' or invalid dates
      if (typeof startDate === 'string' && (startDate === '<NA>' || !isValidDate(startDate))) {
        return false;
      }
      return true;
    });

    if (!validAccounts.length) {
      return [];
    }

    const googleAdsAuth = GoogleAdsAuth.getInstance();
    await googleAdsAuth.refreshClient(); // Ensure client is refreshed before use
    const results: any[] = [];

    // For each account, run a simple GAQL query to get raw data
    for (const account of validAccounts) {
      try {
        // Ensure the Account ID is just digits (no dashes) for the API client
        const rawAccountId = account.googleAccountId.toString();
        const googleAccountId = rawAccountId.replace(/-/g, ''); // Remove dashes

        log.info('pivot-tables', `Processing Google Ads account: ${googleAccountId}`);

        // Create customer client
        const customer = googleAdsAuth.getClient().Customer({
          customer_id: googleAccountId, // Use the ID without dashes
          login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
          refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN
        });

        // Simple query to get campaign data - no filtering or exclusions
        const query = `
          SELECT
            campaign.id,
            campaign.name,
            campaign.advertising_channel_type,
            segments.date,
            metrics.impressions,
            metrics.clicks,
            metrics.cost_micros,
            metrics.conversions,
            metrics.conversions_value
          FROM campaign
          WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        `;

        const campaignData = await customer.query(query);

        // Transform into standardized format
        const transformedData = campaignData.map((row: any) => {
          const advertisingChannelType = dimensionUtils.getAdvertisingChannelType(row.campaign?.advertising_channel_type);

          // Determine tier from campaign name
          let tier = 'Other';
          const campaignName = row.campaign?.name || '';
          if (campaignName.includes('Tier Brand:') || campaignName.includes('Brand:')) {
            tier = 'Brand';
          } else if (campaignName.includes('Tier A:')) {
            tier = 'COS Tier A';
          } else if (campaignName.includes('Tier B:')) {
            tier = 'COS Tier B';
          } else if (campaignName.includes('Tier C:')) {
            tier = 'COS Tier C';
          } else if (
            campaignName.includes('Tier ExCOS:') ||
            campaignName.includes('Tier Test:') ||
            campaignName.includes('Tier NoCOS:')
          ) {
            tier = 'ExCOS';
          } else if (!campaignName.includes('[SB]')) {
            tier = 'Non StatBid';
          }

          return {
            platform: 'Google Ads',
            date: row.segments?.date || '',
            campaignId: row.campaign?.id || '',
            campaignName: campaignName,
            advertisingChannelType,
            tier,
            impressions: Number(row.metrics?.impressions || 0),
            clicks: Number(row.metrics?.clicks || 0),
            cost: Number(row.metrics?.cost_micros || 0) / 1000000, // Convert micros to dollars
            conversions: Number(row.metrics?.conversions || 0),
            conversionValue: Number(row.metrics?.conversions_value || 0)
          };
        });

        results.push(...transformedData);
      } catch (error) {
        log.error('pivot-tables', `Error fetching Google Ads data for account ${account.googleAccountId}:`, error);
        // Continue with other accounts even if one fails
      }
    }

    return results;
  } catch (error) {
    log.error('pivot-tables', 'Error fetching Google Ads campaign data:', error);
    return [];
  }
}

// Fetch raw Microsoft Ads campaign data, live from the Bing Ads API
// (the legacy b_campaign/b_campaign_metrics tables no longer exist)
async function fetchMicrosoftAdsCampaignData(
  websiteId: string,
  startDate: string,
  endDate: string
): Promise<any[]> {
  try {
    const [accountRows] = await argosPool.query(`
      SELECT b.id as accountId
      FROM argos.bing_accounts b
      WHERE b.site_id = ? AND b.start_date IS NOT NULL
    `, [websiteId]);

    const results: any[] = [];

    for (const account of accountRows as any[]) {
      try {
        const result = await bingAdsService.getCampaignPerformance(
          String(account.accountId),
          startDate,
          endDate
        );

        if (!result.success || !result.data) continue;

        const parsedRows = dimensionUtils.parseBingAdsCsv(result.data);
        for (const row of parsedRows) {
          const campaignName = row.CampaignName || '';
          const advertisingChannelType = dimensionUtils.determineCampaignType(campaignName);
          const tier = dimensionUtils.extractTierFromCampaignName(campaignName);

          results.push({
            platform: 'Microsoft Ads',
            date: dimensionUtils.formatDate(row.TimePeriod),
            campaignId: row.CampaignId,
            campaignName,
            advertisingChannelType,
            tier,
            impressions: Number(String(row.Impressions || '0').replace(/,/g, '')),
            clicks: Number(String(row.Clicks || '0').replace(/,/g, '')),
            cost: Number(String(row.Spend || '0').replace(/,/g, '')),
            conversions: Number(String(row.Conversions || '0').replace(/,/g, '')),
            conversionValue: Number(String(row.Revenue || '0').replace(/,/g, ''))
          });
        }
      } catch (accountError) {
        log.error('pivot-tables', `Error fetching Microsoft Ads data for account ${account.accountId}:`, accountError);
      }
    }

    return results;
  } catch (error) {
    log.error('pivot-tables', 'Error fetching Microsoft Ads campaign data:', error);
    return [];
  }
}

// Helper function to check if a string is a valid date
function isValidDate(dateString: string): boolean {
  if (dateString === '<NA>') return false;

  const date = new Date(dateString);
  return !isNaN(date.getTime());
}

export const exportRoutes = router;
