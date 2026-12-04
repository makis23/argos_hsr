// apps/server/src/services/semrush-api/client.ts
//
// Transport for the SEMrush API: keys, the fetch, response parsing and retry.
// Every Argos caller of SEMrush goes through here.
//
// SEMrush runs two API versions, and a key works with only one of them:
//
//   v3  api.semrush.com/          SEMRUSH_API_KEY     domain reports
//   v4  api.semrush.com/apis/v4/  SEMRUSH_V4_API_KEY  keyword metrics, backlinks
//
// v3 answers in semicolon-delimited text with a header row. The header wording
// is human-readable ("Organic Keywords"), so rows are read by the column order
// Argos requested in `export_columns`, never by header name. v3 errors are a
// plain-text body, `ERROR <code> :: <message>`, and not always with a failing
// HTTP status; `ERROR 50 :: NOTHING FOUND` is an empty report, not a failure.
//
// v4 answers in JSON, `{ meta, data }`, and errors carry a real HTTP status and
// `{ error: { code, message, retryable } }`.
//
// The Projects API (management/v1, and reports/v1 for Site Audit) takes the v3
// key as `key` but answers in JSON. Its errors are a plain-text body
// ("campaign not found") with a real HTTP status.
//
// Every call costs API units, so each one logs what it returned.
//
// Both keys come from bootstrap.ts, which loads them from GCP Secret Manager.

import type { SemrushQueryParams, SemrushV4ErrorBody, SemrushV4Response } from '@argos/types';
import env from '../../config/env';
import { log } from '../../utils/log';

export const SEMRUSH_API_BASE = 'https://api.semrush.com';
const V4_PATH_PREFIX = '/apis/v4/';

export const MAX_RETRIES = 3;
export const RETRY_BASE_DELAY_MS = 1000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const V3_NOTHING_FOUND_CODE = 50;
/** v3: 110 INVALID IMPORT KEY, 120 WRONG KEY - ID PAIR, 130 API DISABLED, 133 DB ACCESS DENIED, 135 API REPORT TYPE DISABLED. */
const V3_NO_ACCESS_CODES = new Set([110, 120, 130, 133, 135]);
/** v3: 131 LIMIT EXCEEDED, 132 API UNITS BALANCE IS ZERO, 134 TOTAL LIMIT EXCEEDED. */
const V3_OUT_OF_UNITS_CODES = new Set([131, 132, 134]);

const V3_ERROR_BODY_PATTERN = /^ERROR (\d+) :: (.*)$/s;

export class SemrushApiError extends Error {
  public readonly statusCode: number;
  /** The v3 `ERROR <code>` or the v4 `error.code`; null when the body carried neither. */
  public readonly errorCode: number | null;
  public readonly responseBody: string;
  private readonly v4Retryable: boolean | undefined;
  private readonly isV3: boolean;

  constructor(statusCode: number, responseBody: string) {
    const v3Match = responseBody.trim().match(V3_ERROR_BODY_PATTERN);
    const v4Error = v3Match ? undefined : parseV4Error(responseBody);
    const detail = v3Match ? `ERROR ${v3Match[1]} :: ${v3Match[2]}` : v4Error?.message ?? responseBody.trim();

    super(`SEMrush API ${statusCode}: ${detail}`);
    this.name = 'SemrushApiError';
    this.statusCode = statusCode;
    this.errorCode = v3Match ? Number(v3Match[1]) : v4Error?.code ?? null;
    this.responseBody = responseBody;
    this.v4Retryable = v4Error?.retryable;
    this.isV3 = v3Match !== null;
  }

  get isRetryable(): boolean {
    if (this.v4Retryable !== undefined) return this.v4Retryable;
    if (this.isV3 && (this.errorCode === 429 || this.errorCode === 500)) return true;
    return RETRYABLE_STATUS_CODES.has(this.statusCode);
  }

  /** The key is wrong, disabled, or not allowed this report or database. */
  get isNoAccess(): boolean {
    if (this.isV3) return this.errorCode !== null && V3_NO_ACCESS_CODES.has(this.errorCode);
    return this.statusCode === 401 || this.statusCode === 403;
  }

  /** The account's v3 API unit balance or limit is used up. Retrying cannot help. */
  get isOutOfUnits(): boolean {
    return this.isV3 && this.errorCode !== null && V3_OUT_OF_UNITS_CODES.has(this.errorCode);
  }
}

function parseV4Error(body: string): SemrushV4ErrorBody['error'] {
  try {
    return (JSON.parse(body) as SemrushV4ErrorBody).error;
  } catch {
    return undefined;
  }
}

function requireKey(key: string | undefined, name: string): string {
  if (!key) throw new Error(`SEMrush API key is not configured (${name} in Secret Manager).`);
  return key;
}

function buildUrl(path: string, params: SemrushQueryParams): string {
  const url = new URL(path, SEMRUSH_API_BASE);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/**
 * Retries the retryable errors and network failures with exponential backoff.
 * Anything else (bad key, no units left, bad parameter) propagates immediately.
 */
export async function withSemrushRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (error instanceof SemrushApiError && !error.isRetryable) throw error;
      // fetch throws TypeError on a network-level failure; anything else is a bug.
      if (!(error instanceof SemrushApiError) && !(error instanceof TypeError)) throw error;

      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
        const reason = error instanceof SemrushApiError ? String(error.errorCode ?? error.statusCode) : 'network error';
        console.warn(`[SemrushApi] ${label}: ${reason} on attempt ${attempt}/${MAX_RETRIES}, waiting ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError;
}

// ─── v3 ──────────────────────────────────────────────────────────────

/**
 * Splits one v3 response line on `;`. With `export_escape=1` every value is
 * wrapped in double quotes, so a `;` inside a URL or title stays in its field;
 * a doubled `""` inside quotes is a literal quote.
 */
export function splitSemrushLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ';') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** Data rows of a v3 response, header row dropped. */
export function parseSemrushResponse(body: string): string[][] {
  const lines = body.split(/\r?\n/).filter(line => line.trim() !== '');
  return lines.slice(1).map(splitSemrushLine);
}

/** One v3 request, no retry. Returns the data rows; an empty report returns `[]`. */
export async function semrushV3Fetch(params: SemrushQueryParams): Promise<string[][]> {
  const key = requireKey(env.SEMRUSH_API_KEY, 'SEMRUSH_API_KEY');
  const res = await fetch(buildUrl('/', { ...params, key, export_escape: 1 }));
  const body = await res.text();

  if (!res.ok || body.trimStart().startsWith('ERROR ')) {
    const error = new SemrushApiError(res.status, body);
    if (error.errorCode === V3_NOTHING_FOUND_CODE) return [];
    throw error;
  }

  return parseSemrushResponse(body);
}

/**
 * Runs a v3 report and returns each row as a record keyed by the requested
 * columns, in the order given. Values stay strings; the resource functions
 * convert them.
 */
export async function semrushV3Records<K extends string>(
  type: string,
  columns: readonly K[],
  params: SemrushQueryParams
): Promise<Record<K, string>[]> {
  const rows = await withSemrushRetry(
    () => semrushV3Fetch({ ...params, type, export_columns: columns.join(',') }),
    type
  );

  console.log(`[SemrushApi] v3 ${type}: ${rows.length} row(s)`);

  return rows.map(row => {
    const record = {} as Record<K, string>;
    columns.forEach((column, i) => {
      record[column] = row[i] ?? '';
    });
    return record;
  });
}

// ─── v4 ──────────────────────────────────────────────────────────────

/** One v4 request, no retry. Returns the parsed `{ meta, data }` envelope. */
export async function semrushV4Fetch<T>(path: string, query: SemrushQueryParams): Promise<SemrushV4Response<T>> {
  const key = requireKey(env.SEMRUSH_V4_API_KEY, 'SEMRUSH_V4_API_KEY');
  const res = await fetch(buildUrl(`${V4_PATH_PREFIX}${path.replace(/^\//, '')}`, query), {
    headers: { Authorization: `Apikey ${key}`, Accept: 'application/json' },
  });
  const body = await res.text();

  if (!res.ok) throw new SemrushApiError(res.status, body);
  return JSON.parse(body) as SemrushV4Response<T>;
}

/** GET a v4 path (e.g. `backlinks/v1/overview`) with the retry policy, returning its `data`. */
export async function semrushV4Get<T>(path: string, query: SemrushQueryParams): Promise<T> {
  const response = await withSemrushRetry(() => semrushV4Fetch<T>(path, query), `v4 ${path}`);
  console.log(`[SemrushApi] v4 ${path}: ${response.meta?.request_id ?? 'no request id'}`);
  return response.data;
}

// ─── Projects API ────────────────────────────────────────────────────

/** GET a Projects API path (e.g. `management/v1/projects`) with the retry policy, returning the parsed JSON. */
export async function semrushProjectsGet<T>(path: string, params: SemrushQueryParams): Promise<T> {
  const key = requireKey(env.SEMRUSH_API_KEY, 'SEMRUSH_API_KEY');
  const body = await withSemrushRetry(async () => {
    const res = await fetch(buildUrl(`/${path.replace(/^\//, '')}`, { ...params, key }));
    const text = await res.text();
    if (!res.ok) throw new SemrushApiError(res.status, text);
    return text;
  }, path);

  log.info('SemrushApi', `projects ${path}: ${body.length} bytes`);
  return JSON.parse(body) as T;
}
