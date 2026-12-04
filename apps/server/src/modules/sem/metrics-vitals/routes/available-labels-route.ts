// apps/server/src/modules/sem/metrics-vitals/routes/available-labels-route.ts
import { SharedGoogleAdsService } from '../../../shared/data/GoogleAdsService';
import { SharedMicrosoftAdsService } from '../../../shared/data/MicrosoftAdsService';
import { checkModulePermission } from '../../../admin/modulePermissions/middleware';
import {
  isSiteLabelledClient,
  rowsForSite,
  siteAttributionService
} from '../../../shared/siteAttribution';
import express, { Router, Request, Response } from 'express';
import { log } from '../../../../utils/log';

const router: Router = express.Router();

/**
 * The Google campaign rows to read available labels from, for one period.
 *
 * A site-labelled client has to be attributed the same way the metrics themselves are. A plain
 * per-site request reaches only the accounts currently mapped to that site, so the label list
 * would omit labels carried by campaigns that have since moved between the client's accounts —
 * and a label missing from the list cannot be selected, which would leave the chart fetching
 * those campaigns and then filtering them straight back out.
 */
async function fetchGoogleLabelRows(
  clientId: string,
  websiteId: string,
  startDate: string,
  endDate: string
): Promise<any[]> {
  const scope = isSiteLabelledClient(clientId)
    ? await siteAttributionService.loadScope(String(clientId))
    : null;

  if (!scope) {
    return SharedGoogleAdsService.getInstance().fetchGoogleAdsDataWithLabels({
      clientId,
      websiteId,
      startDate,
      endDate,
      comparison: 'year',
      platform: 'google',
      metrics: [],
      adFormats: [],
      labels: [],
      rollingAverage: null
    }, {
      includeDetail: false,
      aggregateByDate: false
    });
  }

  const range = { clientId: String(clientId), startDate, endDate };

  if (String(websiteId) === 'ALL') {
    return siteAttributionService.fetchReportableRows(range, scope);
  }

  const reportable = await siteAttributionService.fetchReportableRows(range, scope, {
    onlySite: String(websiteId)
  });
  return rowsForSite(
    reportable,
    String(websiteId),
    siteAttributionService.ownedAccountsFor(scope, String(websiteId))
  );
}

// Get available labels for the selected platform
router.post('/available-labels', checkModulePermission('sem', 'access'), async (req: Request, res: Response) => {
  try {
    const { clientId, websiteId, platform } = req.body;
    
    if (!clientId || !websiteId || !platform) {
      return res.status(400).json({
        success: false,
        error: 'clientId, websiteId and platform are required',
      });
    }

    if (!['google', 'microsoft', 'both'].includes(platform)) {
      return res.status(400).json({
        success: false,
        error: 'Platform must be either "google", "microsoft", or "both"',
      });
    }

    let labels: string[] = [];

    if (platform === 'both') {
      // Fetch labels from both platforms. Google goes through fetchGoogleLabelRows.
      const microsoftAdsService = SharedMicrosoftAdsService.getInstance();
      
      const endDate = new Date().toISOString().split('T')[0]!;
      const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      
      // Calculate comparison period (1 year ago)
      const comparisonEndDate = new Date(endDate);
      comparisonEndDate.setFullYear(comparisonEndDate.getFullYear() - 1);
      const comparisonStartDate = new Date(startDate);
      comparisonStartDate.setFullYear(comparisonStartDate.getFullYear() - 1);
      
      // Fetch Google labels from both periods
      try {
        const googleLabelsSet = new Set<string>();
        
        // Current period
        const googleCurrentData = await fetchGoogleLabelRows(
          clientId,
          websiteId,
          startDate,
          endDate
        );

        googleCurrentData.forEach((item: any) => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              googleLabelsSet.add(`${processedLabel} (Google Ads)`);
            }
          });
        });

        // Comparison period
        const googleComparisonData = await fetchGoogleLabelRows(
          clientId,
          websiteId,
          comparisonStartDate.toISOString().split('T')[0]!,
          comparisonEndDate.toISOString().split('T')[0]!
        );

        googleComparisonData.forEach((item: any) => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              googleLabelsSet.add(`${processedLabel} (Google Ads)`);
            }
          });
        });

        // Fetch Microsoft labels from both periods
        const microsoftLabelsSet = new Set<string>();
        
        // Current period
        const microsoftCurrentData = await microsoftAdsService.fetchMicrosoftAdsDataWithLabels({
          clientId,
          websiteId,
          startDate,
          endDate,
          comparison: 'year',
          platform: 'microsoft',
          metrics: [],
          adFormats: [],
          labels: [],
          rollingAverage: null
        }, {
          includeDetail: false,
          aggregateByDate: false
        });

        microsoftCurrentData.forEach(item => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              microsoftLabelsSet.add(`${processedLabel} (Microsoft Ads)`);
            }
          });
        });

        // Comparison period
        const microsoftComparisonData = await microsoftAdsService.fetchMicrosoftAdsDataWithLabels({
          clientId,
          websiteId,
          startDate: comparisonStartDate.toISOString().split('T')[0]!,
          endDate: comparisonEndDate.toISOString().split('T')[0]!,
          comparison: 'year',
          platform: 'microsoft',
          metrics: [],
          adFormats: [],
          labels: [],
          rollingAverage: null
        }, {
          includeDetail: false,
          aggregateByDate: false
        });

        microsoftComparisonData.forEach(item => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              microsoftLabelsSet.add(`${processedLabel} (Microsoft Ads)`);
            }
          });
        });

        // Combine labels from both platforms
        labels = [...Array.from(googleLabelsSet), ...Array.from(microsoftLabelsSet)].sort();
        log.info('metrics-vitals', `Found ${labels.length} unique labels across both platforms (including comparison period)`);
      } catch (error) {
        log.error('Both Platforms', 'Error fetching labels, returning empty array:', error);
        labels = [];
      }
      
    } else if (platform === 'google') {
      
      const endDate = new Date().toISOString().split('T')[0]!;
      const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      
      // Calculate comparison period (1 year ago)
      const comparisonEndDate = new Date(endDate);
      comparisonEndDate.setFullYear(comparisonEndDate.getFullYear() - 1);
      const comparisonStartDate = new Date(startDate);
      comparisonStartDate.setFullYear(comparisonStartDate.getFullYear() - 1);
      
      try {
        const reportingLabelsSet = new Set<string>();
        
        // Current period
        const currentCampaignData = await fetchGoogleLabelRows(
          clientId,
          websiteId,
          startDate,
          endDate
        );

        currentCampaignData.forEach((item: any) => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              reportingLabelsSet.add(processedLabel);
            }
          });
        });

        // Comparison period
        const comparisonCampaignData = await fetchGoogleLabelRows(
          clientId,
          websiteId,
          comparisonStartDate.toISOString().split('T')[0]!,
          comparisonEndDate.toISOString().split('T')[0]!
        );

        comparisonCampaignData.forEach((item: any) => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              reportingLabelsSet.add(processedLabel);
            }
          });
        });

        labels = Array.from(reportingLabelsSet).sort();
        log.info('metrics-vitals', `Found ${labels.length} unique Google Ads reporting labels (including comparison period):`, labels);
      } catch (error) {
        log.error('Google Ads', 'Error fetching labels, returning empty array:', error);
        labels = [];
      }
      
    } else if (platform === 'microsoft') {
      const microsoftAdsService = SharedMicrosoftAdsService.getInstance();
      
      const endDate = new Date().toISOString().split('T')[0]!;
      const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]!;
      
      // Calculate comparison period (1 year ago)
      const comparisonEndDate = new Date(endDate);
      comparisonEndDate.setFullYear(comparisonEndDate.getFullYear() - 1);
      const comparisonStartDate = new Date(startDate);
      comparisonStartDate.setFullYear(comparisonStartDate.getFullYear() - 1);
      
      try {
        const reportingLabelsSet = new Set<string>();
        
        // Current period
        const currentCampaignData = await microsoftAdsService.fetchMicrosoftAdsDataWithLabels({
          clientId,
          websiteId,
          startDate,
          endDate,
          comparison: 'year',
          platform: 'microsoft',
          metrics: [],
          adFormats: [],
          labels: [],
          rollingAverage: null
        }, {
          includeDetail: false,
          aggregateByDate: false
        });

        currentCampaignData.forEach(item => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              reportingLabelsSet.add(processedLabel);
            }
          });
        });

        // Comparison period
        const comparisonCampaignData = await microsoftAdsService.fetchMicrosoftAdsDataWithLabels({
          clientId,
          websiteId,
          startDate: comparisonStartDate.toISOString().split('T')[0]!,
          endDate: comparisonEndDate.toISOString().split('T')[0]!,
          comparison: 'year',
          platform: 'microsoft',
          metrics: [],
          adFormats: [],
          labels: [],
          rollingAverage: null
        }, {
          includeDetail: false,
          aggregateByDate: false
        });

        comparisonCampaignData.forEach(item => {
          const campaignLabels = item.labels || [];
          campaignLabels.forEach((label: string) => {
            if (label.startsWith('reporting_')) {
              const processedLabel = label.replace('reporting_', '');
              reportingLabelsSet.add(processedLabel);
            }
          });
        });

        labels = Array.from(reportingLabelsSet).sort();
        log.info('metrics-vitals', `Found ${labels.length} unique Microsoft Ads reporting labels (including comparison period):`, labels);
      } catch (error) {
        log.error('Microsoft Ads', 'Error fetching labels, returning empty array:', error);
        labels = [];
      }
    }
    
    return res.json({
      success: true,
      labels,
    });
  } catch (error) {
    log.error('metrics-vitals', 'Error fetching available labels:', error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred while fetching available labels',
    });
  }
  return;
});









export const availableLabelsRoute = router;