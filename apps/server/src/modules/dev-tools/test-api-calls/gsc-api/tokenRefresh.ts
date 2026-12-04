// apps/server/src/modules/dev-tools/gsc-api/tokenRefresh.ts
import axios from 'axios';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

export class GscTokenRefresh {
  
  /**
   * Refresh the GSC access token using refresh token
   */
  static async refreshAccessToken(): Promise<{
    success: boolean;
    accessToken?: string;
    expiresIn?: number;
    error?: string;
  }> {
    
    if (!env.GSC_REFRESH_TOKEN || !env.GSC_CLIENT_ID || !env.GSC_CLIENT_SECRET) {
      return {
        success: false,
        error: 'Missing required GSC credentials (refresh token, client ID, or client secret)'
      };
    }

    try {
      log.info('test-api-calls', 'Refreshing GSC access token...');
      
      const response = await axios.post('https://oauth2.googleapis.com/token', {
        client_id: env.GSC_CLIENT_ID,
        client_secret: env.GSC_CLIENT_SECRET,
        refresh_token: env.GSC_REFRESH_TOKEN,
        grant_type: 'refresh_token'
      }, {
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (response.data.access_token) {
        log.info('test-api-calls', '✅ GSC access token refreshed successfully');
        log.info('test-api-calls', `🕒 Token expires in: ${response.data.expires_in} seconds`);
        log.info('test-api-calls', `🔑 New access token: ${response.data.access_token.substring(0, 20)}...`);
        
        return {
          success: true,
          accessToken: response.data.access_token,
          expiresIn: response.data.expires_in
        };
      } else {
        return {
          success: false,
          error: 'No access token in response'
        };
      }
    } catch (error) {
      log.error('test-api-calls', '❌ Failed to refresh GSC access token:', error);
      
      if (axios.isAxiosError(error)) {
        const errorDetails = error.response?.data;
        log.error('test-api-calls', 'Error details:', errorDetails);
        
        return {
          success: false,
          error: `Token refresh failed: ${errorDetails?.error_description || errorDetails?.error || error.message}`
        };
      }
      
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Test the current access token
   */
  static async testCurrentToken(): Promise<{
    success: boolean;
    error?: string;
    sitesCount?: number;
  }> {
    
    if (!env.GSC_ACCESS_TOKEN) {
      return {
        success: false,
        error: 'No access token configured'
      };
    }

    try {
      log.info('test-api-calls', 'Testing current GSC access token...');
      
      const response = await axios.get('https://www.googleapis.com/webmasters/v3/sites', {
        headers: {
          'Authorization': `Bearer ${env.GSC_ACCESS_TOKEN}`,
          'Content-Type': 'application/json'
        }
      });

      const sitesCount = response.data.siteEntry?.length || 0;
      log.info('test-api-calls', `✅ Current token works! Found ${sitesCount} sites.`);
      
      return {
        success: true,
        sitesCount
      };
    } catch (error) {
      log.info('test-api-calls', '❌ Current token is invalid or expired');
      
      if (axios.isAxiosError(error)) {
        return {
          success: false,
          error: error.response?.data?.error?.message || error.message
        };
      }
      
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }
}