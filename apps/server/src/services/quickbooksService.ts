import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { tokenRefreshService } from './tokenRefreshService';
import type { QuickBooksConfig, CustomerSalesDetailParams, QuickBooksRawApiResponse as QuickBooksApiResponse } from '@argos/types';
import env from '../config/env';
import { log } from '../utils/log';




export class QuickBooksService {
  private axiosInstance: AxiosInstance;
  private config: QuickBooksConfig;
  private static instance: QuickBooksService;

  private constructor() {
    this.config = {
      baseUrl: env.QUICKBOOKS_BASE_URL || '',
      realmId: env.QUICKBOOKS_REALM_ID || '',
      accessToken: '', // Will be set by token refresh service
    };

    this.axiosInstance = axios.create({
      baseURL: `${this.config.baseUrl}/${this.config.realmId}`,
      timeout: 30000,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      }
    });

    // Start token refresh service
    log.info('quickbooksService', '🔄 Starting QuickBooks token refresh service');
    tokenRefreshService.startAutoRefresh();

    // Add request interceptor for logging and token injection
    this.axiosInstance.interceptors.request.use(
      (config) => {
        // Always use the current access token from token refresh service
        const currentToken = tokenRefreshService.getCurrentAccessToken();
        if (currentToken) {
          config.headers = config.headers || {};
          config.headers['Authorization'] = `Bearer ${currentToken}`;
          log.info('quickbooksService', `📊 QuickBooks API Request: ${config.method?.toUpperCase()} ${config.url} [Token: ${currentToken.substring(0, 20)}...]`);
        } else {
          log.warn('quickbooksService', '⚠️ No access token available for QuickBooks API request');
        }
        return config;
      },
      (error) => {
        log.error('quickbooksService', '❌ QuickBooks API Request Error:', error);
        return Promise.reject(error);
      }
    );

    // Add response interceptor for error handling
    this.axiosInstance.interceptors.response.use(
      (response) => {
        log.info('quickbooksService', `✅ QuickBooks API Response: ${response.status} ${response.statusText}`);
        return response;
      },
      async (error) => {
        log.error('quickbooksService', '❌ QuickBooks API Response Error:', error?.response?.data || error.message);
        
        // Handle specific QuickBooks error cases
        if (error?.response?.status === 401) {
          log.error('quickbooksService', '🔐 QuickBooks API: Unauthorized - Token expired, attempting refresh...');
          
          try {
            // Try to refresh the token
            await tokenRefreshService.refreshAccessToken();
            log.info('quickbooksService', '🔄 Token refreshed, retrying original request...');
            
            // Retry the original request with new token
            const originalRequest = error.config;
            const newToken = tokenRefreshService.getCurrentAccessToken();
            originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
            
            return this.axiosInstance.request(originalRequest);
          } catch (refreshError) {
            log.error('quickbooksService', '❌ Token refresh failed:', refreshError);
            return Promise.reject(error);
          }
        } else if (error?.response?.status === 403) {
          log.error('quickbooksService', '🚫 QuickBooks API: Forbidden - Check permissions');
        } else if (error?.response?.status === 400) {
          log.error('quickbooksService', '🔍 QuickBooks API: Bad Request - Check request parameters');
        }
        
        return Promise.reject(error);
      }
    );
  }

  public static getInstance(): QuickBooksService {
    if (!QuickBooksService.instance) {
      QuickBooksService.instance = new QuickBooksService();
    }
    return QuickBooksService.instance;
  }

  /**
   * Get Customer Sales Detail report from QuickBooks
   */
  public async getCustomerSalesDetail(params: CustomerSalesDetailParams = {}): Promise<any> {
    try {
      const queryParams = new URLSearchParams();
      
      // Add parameters if provided
      if (params.start_date) queryParams.append('start_date', params.start_date);
      if (params.end_date) queryParams.append('end_date', params.end_date);
      if (params.accounting_method) queryParams.append('accounting_method', params.accounting_method);
      const url = `/reports/CustomerSalesDetail?start_date=${params.start_date}&end_date=${params.end_date}&accounting_method=${params.accounting_method}`;
      const response: AxiosResponse<QuickBooksApiResponse> = await this.axiosInstance.get(url);
      
      // Check for QuickBooks-specific errors in response
      if (response.data.Fault) {
        const errors = response.data.Fault.Error || [];
        const errorMessages = errors.map(err => err.Detail || err.code).join(', ');
        throw new Error(`QuickBooks API Error: ${errorMessages}`);
      }

      log.info('quickbooksService', '✅ Successfully fetched Customer Sales Detail report');
      return response.data;

    } catch (error) {
      log.error('quickbooksService', '❌ Error fetching Customer Sales Detail:', error);
      throw error;
    }
  }



  public async getConfig(): Promise<Partial<QuickBooksConfig>> {
    const currentToken = tokenRefreshService.getCurrentAccessToken();    
    return {
      baseUrl: this.config.baseUrl,
      realmId: this.config.realmId,
      accessToken: currentToken ? `***${currentToken.substring(0, 10)}...*** (FROM_REFRESH_SERVICE)` : 'NOT_SET',
    };
  }
}

export const quickbooksService = QuickBooksService.getInstance();