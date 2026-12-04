// apps/server/src/services/merchant-api/client.ts
//
// Transport for Google's Merchant API v1 (merchantapi.googleapis.com): auth,
// the JSON fetch, retry and pagination. Every Argos caller of Merchant Center
// goes through here. The Content API for Shopping (v2.1) was sunset on
// 2026-08-18 and returns 410 for GCP projects that were cut over.
//
// Plain fetch rather than the googleapis client: the installed googleapis
// package only ships `merchantapi` v1beta, which Google is retiring as well.
//
// Credentials come from GMC_CREDENTIALS (a service-account JSON key). The GCP
// project that key belongs to must be registered with Merchant Center via
// developerRegistration:registerGcp — see apps/server/scripts/register-gcp-merchant.ts.

import { google } from 'googleapis';
import env from '../../config/env';
import { log } from '../../utils/log';

export const MERCHANT_API_BASE = 'https://merchantapi.googleapis.com';
const MERCHANT_API_SCOPE = 'https://www.googleapis.com/auth/content';

/** Refresh before Google's 60-minute expiry rather than waiting for a 401. */
const TOKEN_REFRESH_INTERVAL_MS = 45 * 60 * 1000;
export const MAX_RETRIES = 3;
export const RETRY_BASE_DELAY_MS = 1000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503]);

export class MerchantApiError extends Error {
  public readonly statusCode: number;
  public readonly responseBody: string;

  constructor(statusCode: number, responseBody: string) {
    super(`Merchant API ${statusCode}: ${extractErrorMessage(responseBody)}`);
    this.name = 'MerchantApiError';
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }

  get isRetryable(): boolean {
    return RETRYABLE_STATUS_CODES.has(this.statusCode);
  }

  /**
   * An expired or rejected token. The Merchant API also answers 401 when the
   * service account simply is not a user on the account — refreshing cannot fix
   * that, so it is excluded here and reported by `isNoAccess` instead.
   */
  get isAuthExpired(): boolean {
    return this.statusCode === 401 && !this.isNoAccess;
  }

  /** The service account has not been added as a user on this Merchant Center account. */
  get isNoAccess(): boolean {
    return (
      (this.statusCode === 401 || this.statusCode === 403) &&
      this.responseBody.includes('PERMISSION_DENIED_ACCOUNTS')
    );
  }

  get isNotFound(): boolean {
    return this.statusCode === 404;
  }
}

/** Google error bodies are JSON with `error.message`; fall back to the raw text. */
function extractErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    /* not JSON */
  }
  return body;
}

/**
 * Proactive refresh plus a single-flight mutex, so a burst of parallel calls
 * triggers one token fetch rather than one per caller.
 */
export class MerchantApiTokenManager {
  private token: string = '';
  private obtainedAt: number = 0;
  private refreshPromise: Promise<string> | null = null;

  async getToken(): Promise<string> {
    if (this.isExpiringSoon() || !this.token) return this.refresh();
    return this.token;
  }

  async forceRefresh(): Promise<string> {
    log.info('MerchantApi', 'Force-refreshing OAuth token (previous token expired or was rejected)');
    return this.refresh();
  }

  private isExpiringSoon(): boolean {
    if (!this.token || !this.obtainedAt) return true;
    return Date.now() - this.obtainedAt >= TOKEN_REFRESH_INTERVAL_MS;
  }

  private async refresh(): Promise<string> {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = fetchMerchantApiAccessToken();
    try {
      this.token = await this.refreshPromise;
      this.obtainedAt = Date.now();
      return this.token;
    } finally {
      this.refreshPromise = null;
    }
  }
}

/** Mints an OAuth access token from GMC_CREDENTIALS. Throws when none can be obtained — bad credentials are not retryable. */
export async function fetchMerchantApiAccessToken(): Promise<string> {
  const credentials = JSON.parse(env.GMC_CREDENTIALS);
  const auth = new google.auth.GoogleAuth({ credentials, scopes: [MERCHANT_API_SCOPE] });
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const token = tokenResponse.token || '';
  if (!token) {
    throw new Error('Merchant API authentication failed: could not obtain an OAuth token from GMC_CREDENTIALS.');
  }
  return token;
}

export async function merchantApiFetch(
  token: string,
  method: string,
  url: string,
  body?: any
): Promise<any> {
  const opts: RequestInit = {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(url, opts);
  const text = await res.text();

  if (!res.ok) throw new MerchantApiError(res.status, text);
  return text ? JSON.parse(text) : {};
}

/**
 * Retries on an expired token (refresh, then try again) and on the retryable
 * status codes / network failures with exponential backoff. Anything else —
 * no access, not found, bad request — propagates immediately.
 */
export async function withMerchantApiRetry<T>(
  fn: (token: string) => Promise<T>,
  tokenManager: MerchantApiTokenManager,
  label: string
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const token = await tokenManager.getToken();

    try {
      return await fn(token);
    } catch (error) {
      lastError = error;

      if (error instanceof MerchantApiError) {
        if (error.isAuthExpired) {
          log.warn('MerchantApi', `${label}: token rejected on attempt ${attempt}/${MAX_RETRIES}, refreshing...`);
          await tokenManager.forceRefresh();
          continue;
        }
        if (!error.isRetryable) throw error;
      }

      // Retryable status, or a network-level failure (fetch throws TypeError).
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
        const reason = error instanceof MerchantApiError ? String(error.statusCode) : 'network error';
        log.warn('MerchantApi', `${label}: ${reason} on attempt ${attempt}/${MAX_RETRIES}, waiting ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError;
}

const defaultTokenManager = new MerchantApiTokenManager();

type QueryValue = string | number | boolean | undefined | null;

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(`${MERCHANT_API_BASE}/${path.replace(/^\//, '')}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** GET a Merchant API path (e.g. `accounts/v1/accounts/123/homepage`) with the shared token and retry policy. */
export async function merchantApiGet<T>(path: string, query?: Record<string, QueryValue>): Promise<T> {
  const url = buildUrl(path, query);
  return withMerchantApiRetry(token => merchantApiFetch(token, 'GET', url), defaultTokenManager, `GET ${path}`);
}

/**
 * Walks every page of a Merchant API list call, yielding the items under
 * `itemsKey`. Pages are fetched lazily, so a caller that stops early stops
 * paging too.
 */
export async function* merchantApiPaginate<T>(
  path: string,
  itemsKey: string,
  query: Record<string, QueryValue> = {}
): AsyncGenerator<T[], void, undefined> {
  let pageToken: string | undefined;
  do {
    const page = await merchantApiGet<Record<string, any>>(path, { ...query, pageToken });
    const items: T[] = page[itemsKey] ?? [];
    if (items.length > 0) yield items;
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
}

/** Collects every item of a paginated list call. Only for lists known to stay small (issues, aggregate statuses). */
export async function merchantApiListAll<T>(
  path: string,
  itemsKey: string,
  query: Record<string, QueryValue> = {}
): Promise<T[]> {
  const all: T[] = [];
  for await (const page of merchantApiPaginate<T>(path, itemsKey, query)) all.push(...page);
  return all;
}
