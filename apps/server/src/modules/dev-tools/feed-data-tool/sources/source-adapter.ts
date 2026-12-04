// apps/server/src/modules/dev-tools/feed-data-tool/sources/source-adapter.ts

import type { ImportRunMetrics, SourceOperationHandle, SourceConfig, SourceErrorCategory, RawSourceRow, SourceValidationResult, SourceFetchContext } from '@argos/types';

// ─── Classified errors (§5.5) ────────────────────────────────────────────────
// Adapters throw SourceError with a category hint. The worker's
// error-classifier (phase 5) reads `category` to decide the Cloud Tasks
// response code: 'permanent' → HTTP 200 (no retry), 'retryable' → HTTP 500.
// Unclassified errors default to 'retryable' at the classifier level.


export class SourceError extends Error {
  readonly category: SourceErrorCategory;

  constructor(message: string, category: SourceErrorCategory) {
    super(message);
    this.name = 'SourceError';
    this.category = category;
  }
}

/**
 * Not a failure: the source is still working on its own side (a Shopify bulk
 * operation building its result file) and will not be ready within this
 * request. The import pipeline catches it, keeps the run and its import lock,
 * releases the request and schedules a follow-up check after `resumeAfterMs`.
 *
 * Thrown before the adapter yields any row, so nothing has been staged.
 */
export class SourceNotReady extends Error {
  readonly resumeAfterMs: number;

  constructor(reason: string, resumeAfterMs: number) {
    super(reason);
    this.name = 'SourceNotReady';
    this.resumeAfterMs = resumeAfterMs;
  }
}

/**
 * Not a failure either: a hosted import has nothing new to read (no file yet,
 * or no upload since the last run). The pipeline ends the run as skipped.
 * Thrown before the adapter yields any row.
 */
export class SourceSkipped extends Error {
  readonly reason: 'waiting_for_upload' | 'unchanged_upload';

  constructor(reason: 'waiting_for_upload' | 'unchanged_upload', message: string) {
    super(message);
    this.name = 'SourceSkipped';
    this.reason = reason;
  }
}

// ─── Adapter contract (§5.1 Phase A) ─────────────────────────────────────────
// Adapters yield RAW rows only. No field mapping. The import pipeline
// (phase 5) consumes the stream, computes raw_hash, and writes to
// feed_import_staging_<import_id>.




export interface SourceAdapter {
  /** Matches feed_import.source enum value ('shopify', 'gmc', 'csv', 'google_sheets'). */
  readonly key: string;
  readonly displayName: string;
  /** Save-time validation of source_config. Used by imports.service and the Add Import wizard. */
  validateConfig(config: SourceConfig): SourceValidationResult;
  /** Streams raw rows. Must throw SourceError for classifiable failures. */
  fetch(ctx: SourceFetchContext): AsyncGenerator<RawSourceRow, void, undefined>;
}

// ─── Registry ────────────────────────────────────────────────────────────────
// Each adapter module self-registers at import time. Consumers must import
// the adapter modules (side effect) before resolving from the registry —
// the import pipeline does this once at startup.

const registry = new Map<string, SourceAdapter>();

export function registerSourceAdapter(adapter: SourceAdapter): void {
  registry.set(adapter.key, adapter);
}

export function getSourceAdapter(key: string): SourceAdapter {
  const adapter = registry.get(key);
  if (!adapter) {
    // Unknown source on a row is a config problem — retrying won't fix it.
    throw new SourceError(`No source adapter registered for source '${key}'`, 'permanent');
  }
  return adapter;
}

export function listSourceAdapters(): SourceAdapter[] {
  return Array.from(registry.values());
}