// apps/server/src/modules/dev-tools/gsc-api/routes.ts
import express from 'express';
import { gscApiController } from './controller';
import { GscTokenRefresh } from './tokenRefresh';



const router = express.Router();

// Read-only Google Search Console API endpoints
router.get('/sites', gscApiController.getSites);
router.get('/search-analytics', gscApiController.getSearchAnalytics);
router.post('/search-analytics', gscApiController.postSearchAnalytics);
router.get('/sitemaps', gscApiController.getSitemaps);
router.get('/url-inspection', gscApiController.getUrlInspection);
router.post('/url-inspection', gscApiController.postUrlInspection);

router.post('/marketing-dashboard', gscApiController.getMarketingDashboard);








router.get('/test-token', async (req, res) => {
    try {
      const result = await GscTokenRefresh.testCurrentToken();
      res.json(result);
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });
  
  // Refresh access token
  router.post('/refresh-token', async (req, res) => {
    try {
      const result = await GscTokenRefresh.refreshAccessToken();
      
      if (result.success) {
        res.json({
          success: true,
          message: 'Token refreshed successfully',
          newToken: result.accessToken,
          expiresIn: result.expiresIn,
          instructions: 'GSC_ACCESS_TOKEN'
        });
      } else {
        res.status(400).json(result);
      }
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });


export const gscApiRoutes = router;