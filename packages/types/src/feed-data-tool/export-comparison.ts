// packages/types/src/feed-data-tool/export-comparison.ts
//
// Types for comparing an export's rendered output against what Merchant Center
// is currently serving.
//
// The export pipeline's own "what will change" answer comes from comparing each
// row's hash to `feed_export_pushed_state` — a value Argos recorded when it last
// pushed. That says nothing about what GMC actually holds now: an edit made in
// the Merchant Center UI, a supplemental feed, or a half-failed push all leave
// the stored hash claiming "unchanged" while the live product has drifted. This
// comparison is the check against reality.

import type { DataViewSort, DataViewColumnFilters } from './data-view-table';

// ============================================================================
// CLASSIFICATION
// ============================================================================

export type ExportComparisonItemStatus =
  | 'unchanged'
  | 'changed'
  | 'new'
  | 'missing_in_export'
  | 'not_sendable';

export const EXPORT_COMPARISON_STATUS_LABELS: Record<ExportComparisonItemStatus, string> = {
  unchanged: 'No change',
  changed: 'Will change',
  new: 'Will be added',
  missing_in_export: 'Will be removed',
  not_sendable: 'Cannot be sent',
};

/**
 * Per-field outcome, stored as a single character so one line of the index can
 * carry the whole row's field states for a 40-field feed.
 */
export type ExportComparisonFieldState =
  | '=' // same on both sides
  | '~' // differs
  | '+' // empty in GMC, has a value after export
  | '-' // has a value in GMC, empty after export
  | '.'; // empty on both sides

export const EXPORT_COMPARISON_FIELD_STATE_LABELS: Record<ExportComparisonFieldState, string> = {
  '=': 'Same',
  '~': 'Changed',
  '+': 'Added',
  '-': 'Removed',
  '.': 'Not set',
};

/**
 * Why two values differ when the difference is cosmetic rather than material.
 * Surfaced rather than normalized away, so "12 fields changed" can be narrowed
 * to the ones that actually matter without hiding anything.
 */
export type ExportComparisonDiffReason =
  | 'whitespace'
  | 'case'
  | 'order'
  | 'precision'
  | 'representation';

export const EXPORT_COMPARISON_MINOR_REASONS: readonly ExportComparisonDiffReason[] = [
  'whitespace',
  'case',
  'order',
  'precision',
  'representation',
];

// ============================================================================
// RUN METADATA
// ============================================================================

export interface ExportComparisonCounts {
  totalItems: number;
  unchanged: number;
  changed: number;
  new: number;
  missingInExport: number;
  notSendable: number;
  /** Of `changed`, those whose every difference is cosmetic. */
  changedMinorOnly: number;
  /** Offer ids our render produced more than once — a real GMC collision. */
  duplicateOfferIds: number;
  liveScanned: number;
  liveOutOfScope: number;
  liveOtherDataSource: number;
}

export interface ExportComparisonFieldSummary {
  field: string;
  same: number;
  changed: number;
  added: number;
  removed: number;
  absent: number;
}

export interface ExportComparisonScope {
  merchantId: string;
  dataSourceId: string;
  channel: string;
  contentLanguage: string;
  feedLabel: string;
  /**
   * True when the live side is the processed product — what Merchant Center
   * serves after supplemental feeds and its own rules — rather than this
   * export's own input. Differences may then be Google's doing, not ours, and
   * the UI must say so.
   */
  processedProducts: boolean;
}

export interface ExportComparisonManifest {
  comparisonId: string;
  exportId: number;
  exportName: string;
  dataCollectionId: number;
  status: 'running' | 'completed' | 'failed';
  phase?: 'fetching_live' | 'rendering' | 'writing' | 'done';
  startedAt: string;
  heartbeatAt: string;
  finishedAt?: string;
  error?: string;
  scope: ExportComparisonScope;
  /** Managed field column order. Index field-state strings are positional against this. */
  fields: string[];
  fieldSummary: ExportComparisonFieldSummary[];
  counts: ExportComparisonCounts;
  shardCount: number;
  shardSize: number;
  truncated?: boolean;
  /** sha1 of mapping + destination config + exclusions + transformers + last materialize. */
  sourceFingerprint: string;
  schemaVersion: 1;
}

export type ExportComparisonUnavailableReason =
  | 'not_gmc'
  | 'no_attribute_mapping'
  | 'incomplete_destination_config'
  /**
   * The export row is gone. Its own reason because the read path used to
   * report a deleted export as 'not_gmc', which told the user their export
   * does not send to Merchant Center — true of no export that ever existed.
   */
  | 'export_not_found';

export interface ExportComparisonStatus {
  available: boolean;
  manifest: ExportComparisonManifest | null;
  /** The export's configuration or data changed since this comparison ran. */
  stale: boolean;
  staleReasons: string[];
  unavailableReason?: ExportComparisonUnavailableReason;
}

// ============================================================================
// TABLE
// ============================================================================

/**
 * One table row. Field states are keyed by field name so the DataView filter
 * and sort helpers can address them as ordinary columns.
 */
export interface ExportComparisonRow {
  itemId: string;
  status: ExportComparisonItemStatus;
  changedCount: number;
  minorCount: number;
  fieldStates: Record<string, ExportComparisonFieldState>;
}

export interface ExportComparisonQuery {
  page: number;
  pageSize: number;
  sorts: DataViewSort[];
  filters?: DataViewColumnFilters;
  search?: string;
  statuses?: ExportComparisonItemStatus[];
  /** Drop items whose only differences are cosmetic. */
  excludeMinorOnly?: boolean;
}

export interface ExportComparisonPage {
  rows: ExportComparisonRow[];
  fields: string[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: ExportComparisonCounts;
}

// ============================================================================
// ITEM DETAIL
// ============================================================================

export interface ExportComparisonFieldDiff {
  field: string;
  state: ExportComparisonFieldState;
  reason?: ExportComparisonDiffReason;
  liveValue: string | null;
  nextValue: string | null;
  truncated?: boolean;
}

export interface ExportComparisonItemDetail {
  itemId: string;
  status: ExportComparisonItemStatus;
  /** Set when status is `not_sendable`. */
  skipReason?: string;
  /** The two sides matched only after lower-casing the offer id. */
  caseMismatch?: boolean;
  fields: ExportComparisonFieldDiff[];
  /** Fields GMC holds that this export does not manage — shown, never diffed. */
  unmanagedLiveFields: Array<{ field: string; liveValue: string }>;
}

// ============================================================================
// COLUMN KEYS
// ============================================================================

export const EXPORT_COMPARISON_ITEM_ID_COLUMN = 'itemId';
export const EXPORT_COMPARISON_STATUS_COLUMN = 'status';
export const EXPORT_COMPARISON_CHANGED_COLUMN = 'changedCount';
