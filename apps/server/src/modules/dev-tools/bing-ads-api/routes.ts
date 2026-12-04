// apps/server/src/modules/dev-tools/bing-ads-api/routes.ts
import { Router } from 'express';
import { BingAdsApiService } from './service';
import { log } from '../../../utils/log';

const router = Router();

// Endpoint to initiate the OAuth flow and get the authorization URL
router.get('/authorize', (req, res) => {
  try {
    log.info('bing-ads-api', 'Bing Ads authorize endpoint hit');
    const bingAdsService = new BingAdsApiService();
    const authorizationUrl = bingAdsService.getAuthorizationUrl();
    log.info('bing-ads-api', 'Generated authorization URL:', authorizationUrl);
    res.json({ success: true, authorizationUrl });
  } catch (error) {
    log.error('bing-ads-api', 'Error generating Bing Ads authorization URL:', error);
    res.status(500).json({
      success: false,
      error: { message: 'Internal server error generating authorization URL' }
    });
  }
});

// OAuth callback endpoint to handle the redirect from Microsoft
router.get('/oauth-callback', async (req, res) => {
  log.info('bing-ads-api', 'Bing Ads OAuth callback hit with query:', req.query);
  const { code, state, error, error_description } = req.query;

  // Check if this is an admin consent callback
  if (req.query.admin_consent === 'True') {
    return res.json({
      success: true,
      message: 'Admin consent granted successfully! Now you can try the regular authorization flow again.',
      isAdminConsent: true
    });
  }

  if (error) {
    log.error('bing-ads-api', 'OAuth Callback Error:', error_description);
    return res.status(400).json({
      success: false,
      error: { message: `OAuth Error: ${error_description || error}` }
    });
  }

  if (!code) {
    return res.status(400).json({
      success: false,
      error: { message: 'Authorization code not found in callback' }
    });
  }

  try {
    const bingAdsService = new BingAdsApiService();
    const tokenResponse = await bingAdsService.exchangeAuthorizationCode(code as string);

    res.json({
      success: true,
      message: 'Bing Ads API authorized successfully. Copy refresh_token into BING_ADS_REFRESH_TOKEN in Secret Manager and redeploy.',
      tokenResponse: {
        refresh_token: tokenResponse.refresh_token,
        expires_in: tokenResponse.expires_in,
        scope: tokenResponse.scope
      }
    });
  } catch (err) {
    log.error('bing-ads-api', 'Error handling OAuth callback:', err);
    res.status(500).json({
      success: false,
      error: { message: `Error processing OAuth callback: ${err instanceof Error ? err.message : 'Unknown error'}` }
    });
  }
  return;
});

// Updated endpoint to accept date range parameters
router.post('/campaign-performance', async (req, res) => {
  try {
    const { accountId, startDate, endDate } = req.body;

    if (!accountId) {
      return res.status(400).json({
        success: false,
        error: { message: 'Account ID is required' }
      });
    }

    // Validate date format if provided
    if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      return res.status(400).json({
        success: false,
        error: { message: 'Invalid start date format. Use YYYY-MM-DD' }
      });
    }

    if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return res.status(400).json({
        success: false,
        error: { message: 'Invalid end date format. Use YYYY-MM-DD' }
      });
    }

    // Validate that end date is not before start date
    if (startDate && endDate && new Date(endDate) < new Date(startDate)) {
      return res.status(400).json({
        success: false,
        error: { message: 'End date cannot be before start date' }
      });
    }

    log.info('bing-ads-api', `Getting campaign performance for account ${accountId} from ${startDate || 'default'} to ${endDate || 'default'}`);
    const bingAdsService = new BingAdsApiService();
    const result = await bingAdsService.getCampaignPerformance(accountId, startDate, endDate);

    res.json(result);
  } catch (error) {
    log.error('bing-ads-api', 'Error getting campaign performance:', error);
    res.status(500).json({
      success: false,
      error: { message: `Error getting campaign performance: ${error instanceof Error ? error.message : 'Unknown error'}` }
    });
  }
  return;
});

export const bingAdsRoutes = router;
