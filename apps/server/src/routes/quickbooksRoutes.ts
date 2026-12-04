import express, { Request, Response } from 'express';
import { quickbooksService } from '../services/quickbooksService';
import { tokenRefreshService } from '../services/tokenRefreshService';
import type { CustomerSalesDetailParams } from '@argos/types';
import { log } from '../utils/log';

const router = express.Router();

log.info('quickbooksRoutes', 'QuickBooks routes file loaded');
/**
 * Get Customer Sales Detail report
 * GET /api/quickbooks/customer-sales-detail
 */
router.get('/customer-sales-detail', async (req: Request, res: Response) => {
  try {    
    const reportData = await quickbooksService.getCustomerSalesDetail(req.query as CustomerSalesDetailParams);
    
    res.json({
      success: true,
      message: 'Customer Sales Detail report retrieved successfully',
      data: reportData,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    log.error('quickbooksRoutes', 'Error fetching Customer Sales Detail:', error);
    
    // Handle specific error types
    let statusCode = 500;
    let errorMessage = 'Failed to fetch Customer Sales Detail report';
    
    if (error instanceof Error) {
      errorMessage = error.message;
      
      // Check for specific error patterns
      if (error.message.includes('401') || error.message.includes('Unauthorized')) {
        statusCode = 401;
        errorMessage = 'QuickBooks access token expired or invalid';
      } else if (error.message.includes('403') || error.message.includes('Forbidden')) {
        statusCode = 403;
        errorMessage = 'Access forbidden - check QuickBooks permissions';
      } else if (error.message.includes('400') || error.message.includes('Bad Request')) {
        statusCode = 400;
        errorMessage = 'Invalid request parameters';
      }
    }
    
    res.status(statusCode).json({
      success: false,
      error: errorMessage,
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * Manual token refresh endpoint
 * POST /api/quickbooks/refresh-token
 */
router.post('/refresh-token', async (req: Request, res: Response) => {
  try {
    log.info('quickbooksRoutes', '🔄 Manual token refresh endpoint hit');
    
    const newAccessToken = await tokenRefreshService.refreshAccessToken();
    
    return res.json({
      success: true,
      message: 'Token refreshed successfully',
      data: {
        accessToken: newAccessToken.substring(0, 20) + '...',
        refreshedAt: new Date().toISOString()
      },
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    log.error('quickbooksRoutes', 'Error refreshing token:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to refresh token',
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * Get current token status
 * GET /api/quickbooks/token-status
 */
router.get('/token-status', async (req: Request, res: Response) => {
  try {
    log.info('quickbooksRoutes', '📊 Token status endpoint hit');
    
    const currentToken = tokenRefreshService.getCurrentAccessToken();
    const currentRefreshToken = await tokenRefreshService.getCurrentRefreshToken();
    
    return res.json({
      success: true,
      data: {
        hasAccessToken: !!currentToken,
        hasRefreshToken: !!currentRefreshToken,
        accessTokenPreview: currentToken ? currentToken.substring(0, 20) + '...' : null,
        refreshTokenPreview: currentRefreshToken ? currentRefreshToken.substring(0, 20) + '...' : null,
        autoRefreshActive: true
      },
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    log.error('quickbooksRoutes', 'Error getting token status:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get token status',
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * Legacy update token endpoint (deprecated)
 * POST /api/quickbooks/update-token
 */
router.post('/update-token', (req: Request, res: Response) => {
  try {
    log.info('quickbooksRoutes', '⚠️ Legacy update token endpoint hit - this is deprecated');
    
    return res.json({
      success: true,
      message: 'This endpoint is deprecated. Tokens are now managed automatically via refresh service.',
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    log.error('quickbooksRoutes', 'Error in legacy update token:', error);
    return res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : 'Failed to process request',
      timestamp: new Date().toISOString()
    });
  }
});

export const quickbooksRoutes = router;