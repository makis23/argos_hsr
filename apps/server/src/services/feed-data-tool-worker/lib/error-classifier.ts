// apps/server/src/services/feed-data-tool-worker/lib/error-classifier.ts

// Central classification (§5.5). Source/destination/materialize errors carry
// a `category` hint ('permanent' | 'retryable'); anything unclassified
// defaults to retryable — err on the side of trying again.
//
// Mapping to Cloud Tasks:
//   permanent → worker returns HTTP 200 (no retry), run marked failed.
//   retryable → worker returns HTTP 500 (Cloud Tasks retries w/ backoff).



import type { ErrorCategory, ClassifiedError } from '@argos/types';

const RETRYABLE_NETWORK_CODES = new Set([
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN',
  'EPIPE', 'ECONNABORTED', 'ER_CON_COUNT_ERROR', 'PROTOCOL_CONNECTION_LOST',
]);

export function classifyError(error: unknown): ClassifiedError {
  const anyErr = error as any;

  // Adapter / pipeline hint shape: { category, message }
  if (anyErr && (anyErr.category === 'permanent' || anyErr.category === 'retryable')) {
    return {
      category: anyErr.category,
      message: anyErr.message || String(error),
    };
  }

  // Transient network / DB connection failures.
  if (anyErr?.code && RETRYABLE_NETWORK_CODES.has(String(anyErr.code))) {
    return { category: 'retryable', message: anyErr.message || String(anyErr.code) };
  }

  // HTTP-ish errors that slipped through unclassified.
  const status: number | undefined = anyErr?.response?.status ?? anyErr?.statusCode;
  if (typeof status === 'number') {
    if (status === 429 || status >= 500) {
      return { category: 'retryable', message: anyErr.message || `HTTP ${status}` };
    }
    if (status === 401 || status === 403 || status === 404 || status === 400) {
      return { category: 'permanent', message: anyErr.message || `HTTP ${status}` };
    }
  }

  // RangeError is deterministic (e.g. "Invalid string length" from a payload
  // too large to serialize): a redelivery builds the same thing and fails again.
  if (error instanceof RangeError) {
    return { category: 'permanent', message: error.message };
  }

  const message = error instanceof Error ? error.message : String(error);
  return { category: 'retryable', message };
}

/** HTTP status the worker should return to Cloud Tasks for this outcome. */
export function httpStatusFor(category: ErrorCategory): number {
  return category === 'permanent' ? 200 : 500;
}