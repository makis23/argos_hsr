// apps/server/src/modules/dev-tools/majestic-api/service.ts
import axios from 'axios';
import qs from 'querystring';
import env from '../../../../config/env';
import { log } from '../../../../utils/log';

interface MajesticApiResponse {
  success: boolean;
  data: any;
  error?: {
    message: string;
    status?: number;
    details?: any;
  };
  meta?: {
    endpoint: string;
    method: string;
    parameters: any;
    timestamp: string;
  };
}

interface MajesticApiParams {
  domain: string;
  count?: number;
}

class MajesticApiService {
  private readonly baseUrl = 'http://enterprise.majestic.com/api/json';

  public async getBacklinkData(params: MajesticApiParams): Promise<MajesticApiResponse> {
    if (!env.MAJESTIC_API_KEY) {
      throw new Error('Majestic API key is not configured in environment variables (MAJESTIC_API_KEY).');
    }

    const requestParams = {
      app_api_key: env.MAJESTIC_API_KEY,
      cmd: 'GetBackLinkData',
      item: params.domain,
      Count: params.count || 10000, // Default to 10,000 as seen in config
      datasource: 'fresh', // Use fresh index by default
    };

    try {
      const response = await axios.post(this.baseUrl, qs.stringify(requestParams), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (response.data.Code === 'OK') {
        return {
          success: true,
          data: response.data,
          meta: {
            endpoint: 'GetBackLinkData',
            method: 'POST',
            parameters: requestParams,
            timestamp: new Date().toISOString(),
          }
        };
      } else {
        // Handle Majestic-specific errors
        return {
          success: false,
          data: response.data,
          error: {
            message: `Majestic API Error: ${response.data.ErrorMessage || 'Unknown error'}`,
            status: response.status,
            details: response.data,
          },
           meta: {
            endpoint: 'GetBackLinkData',
            method: 'POST',
            parameters: requestParams,
            timestamp: new Date().toISOString(),
          }
        };
      }
    } catch (error: any) {
      log.error('test-api-calls', 'Majestic API Request Error:', error);
      return {
        success: false,
        data: null,
        error: {
          message: `Majestic API Request Failed: ${error.message}`,
          status: error.response?.status,
          details: error.response?.data,
        },
        meta: {
            endpoint: 'GetBackLinkData',
            method: 'POST',
            parameters: requestParams,
            timestamp: new Date().toISOString(),
        }
      };
    }
  }
}

export const majesticApiService = new MajesticApiService();
