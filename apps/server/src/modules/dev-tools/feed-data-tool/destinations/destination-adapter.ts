// apps/server/src/modules/dev-tools/feed-data-tool/destinations/destination-adapter.ts

// ─── Classified errors (§5.5) ────────────────────────────────────────────────
// Same contract as SourceError: the worker's error-classifier reads
// `category` to decide the Cloud Tasks response (permanent → 200, retryable
// → 500). Per-row destination failures do NOT throw — they're reported in
// PushResult.perRowErrors. Adapters only throw for failures that sink the
// whole run (auth, config, total batch rejection).


import type { DestinationErrorCategory, TransformedRow, RenderedDestinationPayload, DestinationValidationResult, DestinationConfigField, DestinationPushResult } from '@argos/types';

export class DestinationError extends Error {
  readonly category: DestinationErrorCategory;

  constructor(message: string, category: DestinationErrorCategory) {
    super(message);
    this.name = 'DestinationError';
    this.category = category;
  }
}

// ─── Adapter contract (§5.4) ─────────────────────────────────────────────────





export interface DestinationPushInput {
  upserts: AsyncIterable<TransformedRow>;
  deletes: AsyncIterable<{ unifiedRowKey: string }>;
  exportConfig: unknown;
  /** Export-level attribute mapping (internal field → destination field).
   *  Adapters that don't use attribute mapping may ignore it. */
  attributeMapping: Array<{ internalField: string; gmcField?: string; [k: string]: any }>;
  /** Export-level structured "product details" rows (GMC's repeated
   *  {sectionName, attributeName, attributeValue}). Adapters that don't
   *  support a structured attribute may ignore it. */
  productDetails?: Array<{ sectionName?: string; attributeName: string; internalField: string }>;
  /** Every row currently in the feed (changed or not), rendered. Adapters that
   *  reconcile against the destination's live contents read this to decide
   *  what the destination should still hold. */
  currentRows?: Iterable<{ unifiedRowKey: string; renderedPayload: Record<string, any> }>;
  /** Rows this run could not render. Their destination identity is unknown, so
   *  an adapter must not reconcile deletes while any exist. */
  unsendableCount?: number;
  runId: string;
  userId?: number;
  onProgress?: (message: string) => void;
}


export interface DestinationAdapter {
  /** Matches feed_export.destination value ('gmc', future: 'meta', 'bing', ...). */
  readonly key: string;
  readonly displayName: string;
  readonly configFields: DestinationConfigField[];
  /** File-style destinations replace the whole feed every run: the pipeline
   *  forces push_mode 'full' and calls `push` even when nothing changed. */
  readonly alwaysFullPush?: boolean;
  /** Whether `push` must run even when the delta found nothing to send — e.g.
   *  a GMC export that reconciles deletes against the live account every run. */
  pushWithoutChanges?(config: unknown): boolean;
  /** Whether the export has enough mapping to render rows. Absent → the
   *  pipeline checks the export's attribute mapping (GMC behaviour). */
  isMapped?(config: unknown): boolean;
  /** Column order for delimited (CSV/TSV) output of `renderRow` payloads.
   *  Absent → `renderedFeedHeaders` from the attribute mapping. */
  delimitedHeaders?(config: unknown): string[];
  validateConfig(config: unknown): DestinationValidationResult;
  /** Render one row into the destination's wire payload. Pure — no I/O.
   *  The delta hashes this, the test-run preview and feed download serialize it,
   *  and `push` sends it, so change detection, what you download, and what the
   *  destination receives can never disagree. */
  renderRow(
    row: TransformedRow,
    config: unknown,
    attributeMapping: DestinationPushInput['attributeMapping'],
    productDetails?: DestinationPushInput['productDetails'],
  ): RenderedDestinationPayload;
  push(input: DestinationPushInput): Promise<DestinationPushResult>;
}

// ─── Registry ────────────────────────────────────────────────────────────────

const registry = new Map<string, DestinationAdapter>();

export function registerDestinationAdapter(adapter: DestinationAdapter): void {
  registry.set(adapter.key, adapter);
}

export function getDestinationAdapter(key: string): DestinationAdapter {
  const adapter = registry.get(key);
  if (!adapter) {
    throw new DestinationError(`No destination adapter registered for destination '${key}'`, 'permanent');
  }
  return adapter;
}

export function listDestinationAdapters(): DestinationAdapter[] {
  return Array.from(registry.values());
}