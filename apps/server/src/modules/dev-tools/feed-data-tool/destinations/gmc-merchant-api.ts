// apps/server/src/modules/dev-tools/feed-data-tool/destinations/gmc-merchant-api.ts
//
// Feed-data-tool's Merchant API v1 plumbing: the OAuth token manager and the
// retry wrapper the GMC push and live reader use.
//
// The base URL, error type, JSON fetch helper and token minting now live in the
// app-wide client (services/merchant-api) and are re-exported here so existing
// imports keep working. What stays local is the push path's error contract: a
// token that cannot be obtained is a DestinationError('permanent') — bad
// credentials are not something a Cloud Tasks retry fixes.

import {
  MERCHANT_API_BASE,
  MAX_RETRIES,
  RETRY_BASE_DELAY_MS,
  MerchantApiError,
  fetchMerchantApiAccessToken,
  merchantApiFetch,
} from '../../../../services/merchant-api';
import { DestinationError } from './destination-adapter';
import { log } from '../../../../utils/log';

export { MERCHANT_API_BASE, MAX_RETRIES, RETRY_BASE_DELAY_MS, MerchantApiError, merchantApiFetch };

/** Refresh before Google's 60-minute expiry rather than waiting for a 401. */
const TOKEN_REFRESH_INTERVAL_MS = 45 * 60 * 1000;

/**
 * Proactive refresh plus a single-flight mutex, so a burst of parallel batches
 * triggers one token fetch rather than one per caller.
 */
export class GmcTokenManager {
  private token: string = '';
  private obtainedAt: number = 0;
  private refreshPromise: Promise<string> | null = null;

  async getToken(): Promise<string> {
    if (this.isExpiringSoon() || !this.token) return this.refresh();
    return this.token;
  }

  async forceRefresh(): Promise<string> {
    log.info('GMC', 'Force-refreshing OAuth token (previous token expired or was rejected)');
    return this.refresh();
  }

  private isExpiringSoon(): boolean {
    if (!this.token || !this.obtainedAt) return true;
    return Date.now() - this.obtainedAt >= TOKEN_REFRESH_INTERVAL_MS;
  }

  private async refresh(): Promise<string> {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.fetchNewToken();
    try {
      this.token = await this.refreshPromise;
      this.obtainedAt = Date.now();
      return this.token;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async fetchNewToken(): Promise<string> {
    try {
      return await fetchMerchantApiAccessToken();
    } catch {
      // Credentials wrong / service account revoked — a retry cannot fix this.
      throw new DestinationError('GMC authentication failed: could not obtain OAuth token.', 'permanent');
    }
  }
}

/**
 * Retries on 401 (refresh the token and try again) and on the retryable status
 * codes with exponential backoff. Anything else propagates immediately.
 */
export async function withRetry<T>(
  fn: (token: string) => Promise<T>,
  tokenManager: GmcTokenManager,
  label: string
): Promise<T> {
  let lastError: any;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const token = await tokenManager.getToken();

    try {
      return await fn(token);
    } catch (error: any) {
      lastError = error;

      if (error instanceof MerchantApiError && error.isAuthExpired) {
        log.warn('GMC', `${label}: Token expired on attempt ${attempt}/${MAX_RETRIES}, refreshing...`);
        await tokenManager.forceRefresh();
        continue;
      }

      if (error instanceof MerchantApiError && error.isRetryable) {
        if (attempt < MAX_RETRIES) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
          log.warn('GMC', `${label}: Retryable ${error.statusCode} on attempt ${attempt}/${MAX_RETRIES}, waiting ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        log.error('GMC', `${label}: Exhausted ${MAX_RETRIES} retries on ${error.statusCode}`);
      }

      if (error instanceof MerchantApiError && !error.isRetryable && !error.isAuthExpired) {
        throw error;
      }
    }
  }

  throw lastError;
}
