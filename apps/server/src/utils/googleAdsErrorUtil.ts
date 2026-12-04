// apps/server/src/utils/googleAdsErrorUtil.ts

import { log } from './log';

interface GoogleAdsError {
    error_code?: {
      request_error?: string;
      authorization_error?: string;
      internal_error?: string;
 
      query_error?: string;
    };
    message?: string;
    trigger?: {
      string_value?: string;
    };
    location?: {
      field_path_elements?: Array<{
        field_name?: string;
        index?: number;
      }>;
    };
  }
  
  /**
   * Utility functions for handling Google Ads API errors
   */
  export const googleAdsErrorUtil = {
    /**
     * Parse Google Ads API error into a user-friendly format
     */
    parseError(error: any): { code: string; message: string; shouldRetry: boolean } {
      // Default error info
      let code = 'UNKNOWN_ERROR';
      let message = 'An unknown error occurred with the Google Ads API';
      let shouldRetry = false;
  
      try {
        // Check if this is a Google Ads API error
        if (error.errors && Array.isArray(error.errors)) {
          const firstError = error.errors[0] as GoogleAdsError;
          
          if (firstError.error_code) {
            // Parse error code
            if (firstError.error_code.authorization_error) {
              code = `AUTH_ERROR:${firstError.error_code.authorization_error}`;
              message = 'Authorization error: You don\'t have permission to access this account.';
              shouldRetry = false;
            }  else if (firstError.error_code.internal_error) {
              code = `INTERNAL_ERROR:${firstError.error_code.internal_error}`;
              message = 'Google Ads API internal error.';
              shouldRetry = true;
            } else if (firstError.error_code.query_error) {
              code = `QUERY_ERROR:${firstError.error_code.query_error}`;
              message = 'Invalid query: The GAQL query has syntax errors.';
              shouldRetry = false;
            } else if (firstError.error_code.request_error) {
              code = `REQUEST_ERROR:${firstError.error_code.request_error}`;
              message = 'Request error: The request was invalid.';
              shouldRetry = false;
            }
          }
          
          // Use the error message if available
          if (firstError.message) {
            message = firstError.message;
          }
        } else if (error.message) {
          // For standard errors, just use the message
          message = error.message;
          
          // Check for common error patterns
          if (message.includes('UNAUTHENTICATED')) {
            code = 'AUTH_ERROR:UNAUTHENTICATED';
            shouldRetry = false;
          } else if (message.includes('PERMISSION_DENIED')) {
            code = 'AUTH_ERROR:PERMISSION_DENIED';
            shouldRetry = false;
          } else if (message.includes('DEADLINE_EXCEEDED')) {
            code = 'TIMEOUT_ERROR';
            shouldRetry = true;
          }
        }
      } catch (parseError) {
        log.error('googleAdsErrorUtil', 'Error parsing Google Ads API error:', parseError);
      }
  
      return { code, message, shouldRetry };
    },
  
    /**
     * Check if an error is due to missing permissions
     */
    isPermissionError(error: any): boolean {
      try {
        const { code } = this.parseError(error);
        return code.startsWith('AUTH_ERROR:');
      } catch (e) {
        return false;
      }
    },
  
  
    /**
     * Extract request ID from error for debugging
     */
    getRequestId(error: any): string | null {
      try {
        if (error.request_id) {
          return error.request_id;
        }
        return null;
      } catch (e) {
        return null;
      }
    }
  };