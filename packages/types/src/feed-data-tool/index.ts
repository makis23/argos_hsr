// packages/types/src/feed-data-tool/index.ts
// Re-export all transformer types
import type { BulkTransformerInput, ExportComparisonFieldDiff, ExportComparisonItemStatus, ExportComparisonUnavailableReason, FeedTransformer, FileDestinationConfig, FileExportFormat } from '../index';
import type { HostedLoginKind } from './file-export';
export * from './feed-transformer';
export * from './transformer-dsl';
export * from './data-view-table';
export * from './export-comparison';
export * from './numeric-value';
export * from './date-value';
export * from './condition-arithmetic';
export * from './condition-validation';
export * from './feedonomics-dsl';
export * from './field-placeholder';
export * from './file-export';
export * from './json-column';
export * from './materialize-run';

// ============================================================================
// SOURCE TYPES
// ============================================================================

export type FeedSource = 'shopify' | 'gmc' | 'csv' | 'tsv' | 'sftp' | 'google_sheets' | 'url';
export type FeedImportType = 'data_feed' | 'left_join' | 'full_join';
export type ImportRowHandling = 'none' | 'concatenate' | 'expand';
export type SchemaDiscoveryStatus = 'pending' | 'ok' | 'failed';


// ============================================================================
// URL FETCH PROXY (App Engine → feed-data-tool-worker, POST /fetch/url)
// ============================================================================
//
// Customer feed URLs must be fetched from the worker, because only the worker
// egresses through the Cloud NAT static IP that sites allowlist. The wizard's
// URL check and schema discovery run on App Engine, so they proxy through this
// contract instead of calling axios directly.

/** Body of POST /fetch/url on the worker. */
export interface UrlFetchProxyRequest {
  url: string;
  username?: string;
  password?: string;
  /** Decompressed bytes to read before giving up. Server-side hard cap applies. */
  maxBytes?: number;
}

/**
 * Response of POST /fetch/url. The worker answers 200 even when the remote
 * server rejected the fetch — `status` carries the remote result, so a feed
 * URL returning 403 stays distinguishable from the worker itself failing.
 */
export interface UrlFetchProxyResponse {
  /** Remote HTTP status, NOT the worker's. 0 when `networkError` is set. */
  status: number;
  /** Final URL after redirects, when the HTTP client exposed it. */
  finalUrl: string | null;
  redirectCount: number | null;
  headers: Record<string, string>;
  /** Decompressed body prefix, capped at maxBytes. */
  bodyBase64: string;
  truncated: boolean;
  /** Set when the request never produced a response (DNS, timeout, reset). */
  networkError?: string;
}

// ============================================================================
// SFTP FETCH PROXY (App Engine → feed-data-tool-worker, POST /fetch/sftp)
// ============================================================================
//
// Same rationale as the URL proxy above: merchant SFTP servers are commonly
// IP-allowlisted, so the wizard's connection check and schema discovery must
// go through the worker's Cloud NAT egress rather than connecting directly
// from App Engine.

/** Body of POST /fetch/sftp on the worker. */
export interface SftpFetchProxyRequest {
  host: string;
  port?: number;
  username: string;
  password: string;
  remotePath: string;
  /** Bytes to read before giving up. Server-side hard cap applies. */
  maxBytes?: number;
}

/**
 * Response of POST /fetch/sftp. The worker answers 200 even when the target
 * SFTP server rejected the connection/file — `status` carries that result,
 * so a bad password stays distinguishable from the worker itself failing.
 */
export interface SftpFetchProxyResponse {
  status: 'ok' | 'error';
  /** File prefix, capped at maxBytes. Empty when status is 'error'. */
  bodyBase64: string;
  truncated: boolean;
  /** Human-readable failure reason, set when status is 'error'. */
  networkError?: string;
  /** How the worker classified the failure — lets the caller skip re-parsing the message. */
  category?: 'retryable' | 'permanent';
}


// ============================================================================
// SCHEDULING 
// ============================================================================

/** The only allowed frequencies — no cron expressions */
export type FrequencyHours = 1 | 2 | 4 | 6 | 12 | 24;

export type ImportLastRunStatus = 'idle' | 'running' | 'success' | 'failed' | 'skipped';
export type ExportLastRunStatus = 'idle' | 'running' | 'success' | 'failed' | 'skipped_no_data';

/** Body of PUT /imports/:id/schedule and PUT /exports/:id/schedule. */
export interface RowScheduleInput {
  isScheduleEnabled: boolean;
  frequencyHours?: FrequencyHours | null;
  /** 'HH:MM' */
  anchorTime?: string | null;
  /** IANA timezone, defaults to 'UTC' */
  timezone?: string;
}




/** One import that contributes values to a unified field. */
export interface FieldOrigin {
  importId: number;
  importName: string;
  /** Stable index used to pick a color from IMPORT_COLORS (the import's
   *  position in the collection's imports[] array). */
  colorIndex: number;
}









// ============================================================================
// FEED GROUP
// ============================================================================

export interface FeedGroup {
  id: number;
  client_id: number;
  name: string;
  created_at: string;
  updated_at: string;
}

// ============================================================================
// FEED DATA COLLECTION
// ============================================================================

export interface FeedDataCollection {
  id: number;
  client_id: number;
  group_id: number | null;
  name: string;
  /** Slack failure-notification opt-in (0 | 1) */
  notify_on_failure?: number;
  created_at: string;
  updated_at: string;
  group_name?: string;
  /** Frontend-computed field to indicate if data view is configured */
  has_data_view?: boolean;
}

export type CollectionHealth = 'green' | 'yellow' | 'red';

export interface CollectionHealthResponse {
  health: CollectionHealth;
  reasons: string[];
}

// ============================================================================
// SOURCE CONFIG
// ============================================================================


export interface SourceConfig {
  // GMC
  merchantId?: string;
 
  // ── Shopify ────────────────────────────────────────────────────────────────
  shopName?: string;
  accessToken?: string;
  /**
   * `shopify_store.id` of the store this import was configured against. Purely
   * so the edit wizard can restore the "Connected Store" select exactly rather
   * than re-deriving it from `shopName`. Imports saved before this field
   * existed have no value here, so the wizard still falls back to matching
   * `shopName` against `shopify_store.shop`.
   */
  shopifyStoreId?: number;

  /** connection_info[data_types] */
  dataTypes?: ShopifyDataType[];
  /** connection_info[extra_parent_fields] — product fields not pulled by default */
  extraParentFields?: string[];
  /** connection_info[product_filters] */
  productFilters?: ShopifyProductFilter[];
  /** connection_info[metafields_split_columns] — false = single JSON blob column */
  metafieldsSplitColumns?: boolean;
  /** connection_info[variant_names_split_columns] — false = single JSON blob column */
  variantNamesSplitColumns?: boolean;
  /** connection_info[inventory_level_explode] — false = single JSON blob column */
  inventoryLevelExplode?: boolean;
  /** connection_info[include_presentment_prices] */
  includePresentmentPrices?: boolean;
  /** connection_info[use_gmc_transition_id] */
  useGmcTransitionId?: boolean;
  /** Country used to build the GMC transition ID. Defaults to 'US'. */
  gmcTransitionCountry?: string;
  /** connection_info[tax_rates] — ISO country codes */
  taxRates?: string[];
 
  // CSV
  generatedFileName?: string;
  originalName?: string;
  fileType?: string;
  fileUrl?: string;
 
  // SFTP
  sftpHost?: string;
  sftpPort?: number;
  sftpUser?: string;
  sftpPath?: string;
  sftpPassword?: string;
 
  // Google Sheets
  sheetUrl?: string;
  sheetId?: string;
  gid?: string | null;
  sheetTabName?: string | null;

  // URL / Link
  url?: string;
  urlUsername?: string;
  urlPassword?: string;

  // CSV / Google Sheets — optional stable row-key column
  keyColumn?: string;
  // CSV / TXT / TSV — explicit column delimiter; empty/undefined = auto-detect
  delimiter?: string;

  // CSV / Google Sheets / URL / SFTP — split one source record into many rows
  rowSplit?: RowSplitConfig;
}

/** One column whose delimited value expands into separate rows. */
export interface RowSplitField {
  column: string;
  /** Delimiter separating the values inside that column, e.g. '|'. */
  delimiter: string;
}

/**
 * Expands a single imported record into one row per combination of the
 * configured columns' values. Applied during import, before staging, so the
 * data view, transformers and exports all see the split rows.
 */
export interface RowSplitConfig {
  /** Cross product is taken in this order. Empty = feature off. */
  fields: RowSplitField[];
  /** 'values' → `<key>_<v1>_<v2>`; 'index' → `<key>_1..n`. */
  keyMode: RowSplitKeyMode;
  /**
   * Columns that receive the same suffix as the row key, so their values stay
   * unique across the rows one record produces. The data view keys on a field
   * from the payload, not on the staging row key, so the field it uses as its
   * primary key must be listed here or the split rows collapse back into one.
   */
  suffixFields?: string[];
}

export type RowSplitKeyMode = 'values' | 'index';

/**
 * Sources whose records are flat rows out of a file or sheet, and so can be
 * split. Shopify and GMC fan out inside their own adapters (product → variant,
 * offer → row), so they are deliberately excluded. Shared by the import
 * pipeline and the Add Import wizard so the two cannot drift.
 */
export const ROW_SPLIT_SOURCES = ['csv', 'google_sheets', 'url', 'sftp'] as const;
 
 
export type ShopifyDataType =
  | 'products'
  | 'collections'
  | 'collections_meta'
  | 'inventory_item'
  | 'inventory_level'
  | 'meta';
 
export interface ShopifyProductFilter {
  /** e.g. 'published_status', 'status', 'vendor', 'tag', 'inventory_total' */
  filter: string;
  /** e.g. 'published', 'active', '>0' */
  value: string;
}
// ============================================================================
// FEED IMPORT
// ============================================================================

/**
 * Response of GET /imports/:importId/source-file in production, where the
 * upload is served straight from GCS instead of through the API.
 */
export interface ImportSourceFileResponse {
  success: true;
  data: {
    signedUrl: string;
    fileName: string;
  };
}

/** Sources that store the uploaded file and so can hand it back. */
export const FILE_BACKED_FEED_SOURCES: readonly FeedSource[] = ['csv', 'tsv'];

export interface FeedImport {
  id: number;
  data_collection_id: number;
  name: string;
  source: FeedSource;
  type: FeedImportType;
  row_handling: ImportRowHandling;
  concat_delimiter: string;


  /** @deprecated legacy pre-redesign column — per-row scheduling replaced it */
  schedule: string;
  source_config: SourceConfig | null;

  schema_discovery_status: SchemaDiscoveryStatus | null;
  schema_discovery_error: string | null;
  schema_discovered_at: string | null;

  item_count: number;

  // Row + schedule state 
  is_enabled: number;                     // 0 | 1
  is_schedule_enabled: number;            // 0 | 1
  frequency_hours: FrequencyHours | null;
  anchor_time: string | null;             // 'HH:MM:SS'
  timezone: string;                       // IANA, default 'UTC'
  next_run_at: string | null;

  // Last-run summary (denormalized for row cards)
  last_run_at: string | null;
  last_run_status: ImportLastRunStatus | null;
  last_run_duration_ms: number | null;
  last_run_error: string | null;

  created_at: string;
  updated_at: string;
}

// ============================================================================
// FEED ITEMS
// ============================================================================

export interface FeedItems {
  id: number;
  import_id: number;
  external_id: string;
  data: Record<string, any>;
  created_at: string;
  updated_at: string;
}

// ============================================================================
// DATA VIEW CONFIGURATION
// ============================================================================

/**
 * Column selection for a data view.
 * `columns` contains internal (mapped) field names, not source field names.
 */
export interface DataViewColumnSelection {
  importId: number;
  /** Internal field names (after field mapping is applied) */
  columns: string[];
}

/**
 * Join configuration for a data view.
 * Column names are internal (mapped) field names, not source field names.
 */
export interface DataViewJoin {
  sourceImportId: number;
  /** Internal field name for the source import's join key */
  sourceColumn: string;
  targetImportId: number;
  /** Internal field name for the target import's join key */
  targetColumn: string;
}

/**
 * Data view configuration.
 * All column references use internal (mapped) field names.
 * Since the scheduler redesign these are also the collection's MERGE RULES:
 * the materialize pipeline reads this config to build feed_materialized_row.
 */
export interface DataViewConfig {
  primaryImportId?: number | null;
  primaryKeyField?: string | null;
  selectedColumns: DataViewColumnSelection[];
  joins: DataViewJoin[];
}

export interface FeedDataViewConfig {
  id: number;
  data_collection_id: number;
  config: DataViewConfig;
  created_at: string;
  updated_at: string;
}

// ============================================================================
// FIELD SOURCE METADATA (for display-only disambiguation)
// ============================================================================


export interface FieldSource {
  /** Primary (first) contributing import — kept for single-badge consumers. */
  importId: number;
  importName: string;
  colorIndex: number;
  /** The field name itself (clean unified name — no prefixes exist anymore). */
  rawName: string;
  /** Every import whose data view selection includes this field. */
  sources: FieldOrigin[];
}
export type FieldSourceMap = Record<string, FieldSource>;

// ============================================================================
// FEED EXPORT
// ===========================================================================
export type FeedExportDestination = 'gmc' | 'meta' | 'csv' | 'sftp' | 'api' | 'file';

export interface FeedExportConfig {
  // GMC
  merchantId?: string;
  dataSourceId?: string;
  contentLanguage?: string;
  targetCountry?: string;
  feedLabel?: string;
  channel?: string;
  currency?: string;
  weightUnit?: 'lb' | 'oz' | 'kg' | 'g';
  dimensionUnit?: 'in' | 'cm';
  reconcileDeletes?: boolean;
  // Meta/Facebook
  catalogId?: string;
  accessToken?: string;
  // CSV/SFTP
  fileName?: string;
  sftpHost?: string;
  sftpUser?: string;
  sftpPath?: string;
  // API
  endpoint?: string;
  headers?: Record<string, string>;
}

export interface FeedExport {
  id: number;
  data_collection_id: number;
  name: string;
  destination: FeedExportDestination;
  destination_config: FeedExportConfig | GMCDestinationConfig | string | null;
  attribute_mapping: AttributeMappingConfig | AttributeMappingEntry[] | string | null;

  // Row + schedule state (§3.9)
  is_enabled: number;                     // 0 | 1
  is_schedule_enabled: number;            // 0 | 1
  frequency_hours: FrequencyHours | null;
  anchor_time: string | null;             // 'HH:MM:SS'
  timezone: string;                       // IANA, default 'UTC'
  next_run_at: string | null;

  // Last-run summary
  last_run_at: string | null;
  last_run_status: ExportLastRunStatus | null;
  last_run_duration_ms: number | null;
  last_run_error: string | null;
  /** Set on every successful force-full push (delta baseline reset) */
  last_full_pushed_at: string | null;

  /** @deprecated legacy pre-redesign columns, still present in the DB */
  status: string;
  /** @deprecated */
  last_run_items: number;
  /** @deprecated */
  last_run_errors: number;
  /** @deprecated */
  last_error: string | null;

  created_at: string;
  updated_at: string;
}

/**
 * Body for `POST /exports/:exportId/copy` — duplicates an existing export into
 * the same collection. Only the name and destination config come from the
 * request; attribute mapping, exclusions and schedule are carried over from the
 * source export server-side.
 */
export interface CopyFeedExportRequest {
  name: string;
  destinationConfig: FeedExportConfig | GMCDestinationConfig;
}

export interface GMCDestinationConfig {
  merchantId: string;
  dataSourceId: string;
  contentLanguage: string;
  targetCountry: string;
  feedLabel: string;
  channel: string;
  currency: string;
  weightUnit: 'lb' | 'oz' | 'kg' | 'g';
  dimensionUnit: 'in' | 'cm';
  /** Each run deletes products in this export's data source that are no longer
   *  in the feed. Off by default: only safe when the data source is not shared. */
  reconcileDeletes?: boolean;
}

export interface AttributeMappingEntry {
  internalField: string;
  gmcField: string;
}

/**
 * One row of GMC's structured `productDetails` attribute. Several of these
 * combine into ONE array-valued attribute per product, which is why they are
 * stored apart from the flat `mappings`.
 */
export interface ProductDetailMappingEntry {
  sectionName?: string;
  attributeName: string;
  internalField: string;
}

/**
 * What `feed_export.attribute_mapping` actually holds. Rows saved before
 * `productDetails` existed hold a bare AttributeMappingEntry[] instead, so
 * every reader has to accept both shapes.
 */
export interface AttributeMappingConfig {
  mappings: AttributeMappingEntry[];
  productDetails: ProductDetailMappingEntry[];
}

/**
 * Two or more internal fields mapped to the SAME destination attribute. Only
 * one of them reaches the destination — the payload is built by assigning into
 * a keyed object, so the last non-empty entry wins and the others are dead
 * config. Reported so that stays visible instead of silently discarding a
 * mapping the user believes is in effect.
 */
export interface DuplicateGmcFieldWarning {
  gmcField: string;
  /** Every internal field competing for `gmcField`, in mapping order. */
  internalFields: string[];
}

/**
 * One selectable GMC attribute in the export Attribute Mapping UI. `field` is
 * the Merchant API attribute key sent on the wire; `format` is the feed-spec
 * shape a single column must be written in, shown as a hint for the
 * structured attributes where an unhinted free-text value would be rejected.
 */
export interface GMCProductFieldDef {
  field: string;
  label: string;
  required: boolean;
  format?: string;
}

// ============================================================================
// COLLECTION EXPORT / IMPORT (full collection config transfer)
// ============================================================================
//
// A downloadable snapshot of everything needed to recreate a collection's
// setup elsewhere: imports, field mappings, data view/merge config,
// transformers (with enabled/disabled state), field execution order, and
// exports. Deliberately excludes actual feed item rows and any credentials
// embedded in source/destination config — those are stripped on export and
// flagged in `secretsStripped` so the importer knows what to re-enter.
//
// `importRef`/`exportRef` below are positions in this bundle's `imports`/
// `exports` arrays, not database ids — real ids only exist once the bundle
// is re-imported, so anything that points at an import/export (data view
// column selections/joins, transformer export scope) must reference the
// bundle-local index instead.

export interface CollectionExportImport {
  ref: number;
  name: string;
  source: FeedSource;
  type: FeedImportType;
  rowHandling: ImportRowHandling;
  concatDelimiter: string;
  sourceConfig: SourceConfig | null;
  /** Keys present in the original sourceConfig but omitted here, e.g. ['accessToken']. */
  secretsStripped: string[];
  fieldMapping: FieldMapping[];
  isEnabled: boolean;
  schedule: RowScheduleInput;
}

export interface CollectionExportDataViewConfig {
  primaryImportRef?: number | null;
  primaryKeyField?: string | null;
  selectedColumns: { importRef: number; columns: string[] }[];
  joins: {
    sourceImportRef: number;
    sourceColumn: string;
    targetImportRef: number;
    targetColumn: string;
  }[];
}

export interface CollectionExportTransformer {
  name?: string;
  isEnabled: boolean;
  condition: TransformerConditionConfig;
  actionConfig: TransformerActionConfig;
  actionConfigs?: TransformerActionConfig[];
  /** 'all' or a list of exportRefs (bundle-local, not database export ids). */
  exportScope: 'all' | number[];
  sortOrder: number;
}

export interface CollectionExportExport {
  ref: number;
  name: string;
  destination: FeedExportDestination;
  destinationConfig: FeedExportConfig | GMCDestinationConfig | null;
  secretsStripped: string[];
  attributeMapping: {
    mappings: AttributeMappingEntry[];
    productDetails: { sectionName?: string; attributeName: string; internalField: string }[];
  };
  exportFilter: TransformerConditionConfig | null;
  isEnabled: boolean;
  schedule: RowScheduleInput;
}

export interface CollectionExportBundle {
  formatVersion: 1;
  exportedAt: string;
  collectionName: string;
  /** Informational only — import never auto-joins a group by name. */
  groupName: string | null;
  imports: CollectionExportImport[];
  dataViewConfig: CollectionExportDataViewConfig | null;
  fieldExecutionOrder: FieldExecutionOrderItem[];
  transformers: CollectionExportTransformer[];
  exports: CollectionExportExport[];
}

export interface ImportCollectionOptions {
  name?: string;
  groupId?: number | null;
}

export interface ImportCollectionResult {
  collection: FeedDataCollection;
  /** e.g. "Import \"Shopify Feed\" needs its access token re-entered" */
  warnings: string[];
}

export type CollectionExportResponse = ApiResponse<CollectionExportBundle>;
export type ImportCollectionResponse = ApiResponse<ImportCollectionResult>;

// ============================================================================
// RUNS (§3.7 / §3.11 / §9.5 — Runs tab)
// ============================================================================

export type ImportTriggeredBy = 'scheduled' | 'manual' | 'manual_force_full';
export type ExportTriggeredBy = 'scheduled' | 'manual' | 'manual_test' | 'manual_force_full';

export type ImportRunStatus = 'queued' | 'running' | 'success' | 'failed' | 'abandoned';
export type ExportRunStatus =
  | 'queued' | 'running' | 'success' | 'failed' | 'skipped_no_data' | 'abandoned'
  | 'skipped_unchanged';

export type ImportPhaseStatus = 'pending' | 'running' | 'success' | 'failed';
export type MaterializePhaseStatus =
  | 'pending' | 'waiting_for_lock' | 'running' | 'success' | 'failed';

export type RunErrorCategory = 'retryable' | 'permanent';

/** FEED_INCREMENTAL_STAGING on the worker — see pipelines/staging-delta.ts. */
export type IncrementalStagingMode = 'off' | 'shadow' | 'on';
export type StagingApplyStrategy = 'unchanged' | 'append' | 'swap';

/** One live staging row as the incremental-staging diff sees it: no payload. */
export interface LiveStagingRow {
  stagingId: number;
  key: string;
  hash: string | null;
}

export interface StagingDiffResult {
  /** Incoming rows seen. */
  rowsSeen: number;
  /** Incoming rows with no identical live row: they have to be written. */
  rowsChanged: number;
  /** Live rows an incoming row matched: they stay as they are. */
  keptIds: number[];
  /** Live rows nothing matched: gone from the source, or replaced by a changed row. */
  removedIds: number[];
}

/** What incremental staging decided for one import run. */
export interface IncrementalStagingMetrics {
  /** 'shadow' recorded the decision but still rewrote staging in full. */
  mode: Exclude<IncrementalStagingMode, 'off'>;
  strategy: StagingApplyStrategy;
  /** Source rows not already in staging. */
  rowsChanged: number;
  /** Staging rows no source row matched. */
  rowsRemoved: number;
  /** Staging rows left as they were. */
  rowsKept: number;
}

export interface ImportRunMetrics {
  source?: string;
  rowsFetched?: number;
  rowsStaged?: number;
  /**
   * Time Phase A spent queued behind another bulk export on the same Shopify
   * shop. Shopify allows one per app+shop, so imports sharing a store take
   * turns rather than failing. Absent when the shop was free.
   */
  shopBulkWaitMs?: number;
  /** The bulk operation GID we queued behind. */
  shopBulkWaitedForOperationId?: string;
  /** True when that operation was left behind by a finished run (or too old to be live) and was cancelled. */
  shopBulkCancelledStaleOperation?: boolean;
  /** ISO time this run first found the shop's bulk slot taken. Carried across continuations. */
  shopBulkQueuedAt?: string;
  /** The Shopify bulk operation this run submitted. */
  shopBulkOperationId?: string;
  /** ISO time the bulk operation was submitted. */
  shopBulkSubmittedAt?: string;
  /** Last status read from Shopify (CREATED, RUNNING, COMPLETED, ...). */
  shopBulkStatus?: string;
  /** Objects Shopify had written to the bulk result at the last check. */
  shopBulkObjectCount?: number;
  /**
   * Set while the run is suspended between checks (status 'queued', import
   * phase 'running'): what the source is still doing. Cleared once Phase A
   * moves on.
   */
  sourceWaitReason?: string | null;
  /** How many times Phase A released its request and checked back later. */
  sourceContinuations?: number;
  rowsMaterialized?: number;
  rowsUnchangedByHash?: number;
  rowsDeletedFromView?: number;
  totalUnifiedRows?: number;
  /** Absent when FEED_INCREMENTAL_STAGING is 'off' or the run staged nothing. */
  incrementalStaging?: IncrementalStagingMetrics;
  /** Hosted imports: the GCS object generation this run read. */
  hostedGeneration?: string;
  /** Set when the run ended without reading a file. */
  skipped?: 'waiting_for_upload' | 'unchanged_upload';
  [key: string]: unknown;
}

export interface FeedImportRun {
  run_id: string;
  import_id: number;
  data_collection_id: number;
  triggered_by: ImportTriggeredBy;
  triggered_by_user_id: number | null;
  status: ImportRunStatus;
  started_at: string | null;
  finished_at: string | null;
  total_duration_ms: number | null;

  import_status: ImportPhaseStatus;
  import_started_at: string | null;
  import_finished_at: string | null;
  import_error: string | null;

  materialize_status: MaterializePhaseStatus;
  materialize_wait_ms: number | null;
  materialize_started_at: string | null;
  materialize_finished_at: string | null;
  materialize_error: string | null;

  metrics: ImportRunMetrics | null;
  /**
   * Durable handle on work the source is doing on its own side for this run —
   * for Shopify, the bulk operation GID. Lets a continuation or retry re-attach
   * to the same operation instead of submitting another.
   */
  source_operation_id: string | null;
  error_category: RunErrorCategory | null;
  worker_instance_id: string | null;
  created_at: string;

  // Joined for the Runs tab
  import_name?: string | null;
  source?: FeedSource | null;
  /** LEFT(error, 300) from the list endpoint */
  error_preview?: string | null;
  /** metrics.shopBulkWaitMs, surfaced on the list endpoint for the Runs table badge. */
  shop_bulk_wait_ms?: number | null;
  /** metrics.sourceWaitReason, surfaced on the list endpoint while the run is suspended. */
  source_wait_reason?: string | null;
}

/**
 * Who submitted a Shopify bulk operation, resolved from feed_import_run.
 * 'live_run' is still in progress and must not be cancelled; 'dead_run'
 * finished or lost its lock, so nothing will read its result; 'unknown' was
 * not submitted by an import run.
 */
export type BulkOperationOwner =
  | { kind: 'live_run'; runId: string; importId: number; importName: string | null }
  | { kind: 'dead_run'; runId: string; importId: number; importName: string | null }
  | { kind: 'unknown' };

/** One step of a resumable Shopify bulk query (shopify-bulk.ts driveBulkQuery). */
export type BulkQueryStep =
  | {
      kind: 'completed';
      /** The JSONL result URL, or null when the operation matched zero objects. */
      url: string | null;
      operationId: string;
    }
  | {
      kind: 'pending';
      /** How soon the caller should check back. */
      resumeAfterMs: number;
      /** What is still in progress, for the run detail. */
      reason: string;
    };

export interface DriveBulkQueryOptions {
  /** The operation this run already submitted, or null to submit one. */
  operationId: string | null;
  /** Persists the operation ID on the run; null clears it after a terminal failure. */
  saveOperationId: (operationId: string | null) => Promise<void>;
  /** How long to poll inline before returning 'pending'. */
  pollWindowMs: number;
  /** The run's metrics so far, carried across continuations. */
  metrics?: Readonly<ImportRunMetrics>;
  onProgress?: (message: string) => void;
  onMetric?: (patch: Partial<ImportRunMetrics>) => void;
}

/**
 * Handed to a source adapter so it can record, and later re-attach to, work
 * the source is doing on its own side (feed_import_run.source_operation_id).
 */
export interface SourceOperationHandle {
  /** The operation recorded on this run by an earlier request, if any. */
  id: string | null;
  save: (operationId: string | null) => Promise<void>;
}

/** GET /collections/:id/imports row health, derived from feed_import_run. */
export interface ImportRunHealth {
  /** finished_at of the most recent successful run, or null if none. */
  last_success_at: string | null;
  /** Failed runs since the most recent success. */
  consecutive_failed_runs: number;
}

export interface ExportRunMetrics {
  destination?: string;
  transformersApplied?: number;
  rowsExcludedByTransformers?: number;
  perRowErrors?: Array<{ unifiedRowKey: string; error: string }>;
  perRowErrorCount?: number;
  externalResponseSummary?: unknown;
  [key: string]: unknown;
}

export interface FeedExportRun {
  run_id: string;
  export_id: number;
  data_collection_id: number;
  source_materialize_run_id: string | null;
  triggered_by: ExportTriggeredBy;
  triggered_by_user_id: number | null;
  status: ExportRunStatus;
  started_at: string | null;
  finished_at: string | null;
  total_duration_ms: number | null;

  push_mode: 'delta' | 'full' | null;
  rows_evaluated: number | null;
  rows_upserted: number | null;
  rows_deleted: number | null;
  rows_unchanged: number | null;

  test_run_preview_gcs_path: string | null;
  error: string | null;
  error_category: RunErrorCategory | null;
  metrics: ExportRunMetrics | null;
  worker_instance_id: string | null;
  created_at: string;

  // Joined for the Runs tab
  export_name?: string | null;
  destination?: string | null;
  /** LEFT(error, 300) from the list endpoint */
  error_preview?: string | null;
}

/** Result of the manual-trigger endpoints (POST /imports/:id/run etc.) */
export interface TriggerRunResult {
  enqueued: boolean;
  runId?: string;
  reason?: 'not_found' | 'disabled' | 'already_running';
  name?: string;
}

// ============================================================================
// API RESPONSE TYPES
// ============================================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// Group responses
export type FeedGroupsResponse = ApiResponse<FeedGroup[]>;
export type FeedGroupResponse = ApiResponse<FeedGroup>;

// Collection responses
export type FeedDataCollectionsResponse = ApiResponse<FeedDataCollection[]>;
export type FeedDataCollectionResponse = ApiResponse<FeedDataCollection>;
export type CollectionHealthApiResponse = ApiResponse<CollectionHealthResponse>;

// Import responses
export type FeedImportsResponse = ApiResponse<FeedImport[]>;
export type FeedImportResponse = ApiResponse<FeedImport>;

// Items responses
export type FeedItemsResponse = ApiResponse<FeedItems[]>;
export type FeedItemsPreviewResponse = ApiResponse<Record<string, any>[]>;

// Data view responses
export type DataViewConfigResponse = ApiResponse<DataViewConfig | null>;
export type MergedDataViewResponse = ApiResponse<Record<string, any>[]>;

/** Returns internal (mapped) field names */
export type ImportColumnsResponse = ApiResponse<string[]>;

// Export responses
export type FeedExportsResponse = ApiResponse<FeedExport[]>;
export type FeedExportResponse = ApiResponse<FeedExport>;

// Run responses (Runs tab)
export type FeedImportRunsResponse = ApiResponse<FeedImportRun[]>;
export type FeedImportRunResponse = ApiResponse<FeedImportRun>;
export type FeedExportRunsResponse = ApiResponse<FeedExportRun[]>;
export type FeedExportRunResponse = ApiResponse<FeedExportRun>;
export type TriggerRunResponse = ApiResponse<TriggerRunResult>;
export type TriggerRunAllResponse = ApiResponse<TriggerRunResult[]>;

// Google Sheets wizard support (POST /google-sheets/inspect)
export interface GoogleSheetInspectResult {
  valid: boolean;
  error?: string;
  sheetId?: string;
  gid?: string | null;
  headers?: string[];
  sampleRows?: Record<string, any>[];
}
export type GoogleSheetInspectResponse = ApiResponse<GoogleSheetInspectResult>;

// Export freshness (GET /exports/:id/freshness)
export interface ExportFreshness {
  lastMaterializedAt: string | null;
  frequencyHours: FrequencyHours | null;
}
export type ExportFreshnessResponse = ApiResponse<ExportFreshness>;

// Original data view responses (using types from feed-transformer.ts)
import type {
  OriginalDataViewResponse,
  TransformationCheckResponse,
  FieldMapping,
  FieldExecutionOrderItem,
  TransformerConditionConfig,
  TransformerActionConfig,
} from './feed-transformer';
export type OriginalDataViewApiResponse = ApiResponse<OriginalDataViewResponse>;
export type TransformationCheckApiResponse = ApiResponse<TransformationCheckResponse>;

// ============================================================================
// STREAM EVENT TYPES
// @deprecated — the SSE import streaming path was removed by the scheduler
// redesign (runs are enqueued to the worker; progress lives in the Runs tab).
// Kept only until every consumer is migrated, then delete.
// ============================================================================

export interface StreamChunkEvent {
  type: 'chunk';
  dataType: string;
  items?: any[];
  count?: number;
  totalFetched?: number;
}

export interface StreamCompleteEvent {
  type: 'complete';
  message: string;
  totalFetched: number;
}

export interface StreamErrorEvent {
  type: 'error';
  message: string;
}

export interface StreamWarningEvent {
  type: 'warning';
  message: string;
}

export type StreamEvent =
  | StreamChunkEvent
  | StreamCompleteEvent
  | StreamErrorEvent
  | StreamWarningEvent;

// ============================================================================
// UPLOAD PROGRESS (for CSV import wizard)
// ============================================================================

export type UploadStatus = 'idle' | 'uploading' | 'confirming' | 'complete' | 'error';

export interface UploadProgress {
  status: UploadStatus;
  progress: number;
  message?: string;
}

// ============================================================================
// WIZARD CONFIG TYPES
// ============================================================================

export type ConfigTab = 'connection' | 'data-types' | 'preprocessing';


export interface ImportWizardConfig {
  name: string;
  source: FeedSource;
  type: FeedImportType;
  rowHandling: ImportRowHandling;
  concatDelimiter: string;
  sourceConfig: SourceConfig;
  /** @deprecated legacy column — per-row scheduling replaced it */
  schedule: string;
  dataTypes: string[];
}

// ============================================================================
// TRANSFORMER TAB PROPS
// ============================================================================
export interface TransformersTabProps {
  collectionId: number;
  availableFields: string[];
  fieldSources: FieldSourceMap;

  onAfterRevert?: () => void;
}

// ============================================================================
// COLLECTION DETAIL VIEW
// ============================================================================

export type CollectionActiveTab =
  | 'overview' | 'imports' | 'data-view' | 'transformers' | 'exports' | 'runs';
export type CollectionViewMode =
  | 'list'
  | 'add-import'
  | 'edit-import'
  | 'build-data-view'
  | 'preview-data-view'
  | 'import-settings'
  | 'gmc-comparison';

// ============================================================================
// MAIN PAGE VIEW STATE
// ============================================================================

export type FeedDataToolViewState = 'overview' | 'collection-detail' | 'quick-data-view';

/* ─── Shopify bulk-query connection budget ──────────────────────────────────
 * Shopify rejects a bulk query carrying more than 5 connections (fields that
 * page). The importer counts them from the query it would actually send; this
 * is the shape the config panel renders and the save guard checks.
 * ------------------------------------------------------------------------ */

/** Shopify's ceiling. Not ours, and not configurable. */
export const SHOPIFY_CONNECTION_LIMIT = 5;

/** The option a connection is charged to, or 'baseline' if it is unavoidable. */
export type ShopifyConnectionCause =
  | 'baseline'
  | 'meta'
  | 'collections'
  | 'collections_meta'
  | 'inventory_level'
  | 'inventory_item'
  | 'includePresentmentPrices';

export interface ShopifyConnection {
  /** GraphQL field name, e.g. 'inventoryLevels'. */
  name: string;
  cause: ShopifyConnectionCause;
}

export interface ShopifyConnectionBudget {
  total: number;
  limit: number;
  /** Connections still available; 0 when exactly at the ceiling. */
  remaining: number;
  isOverLimit: boolean;
  /** How far past the limit, 0 when within it. */
  overBy: number;
  connections: ShopifyConnection[];
  /** Field names in query order, duplicates included (metafields appears twice). */
  names: string[];
}

// Moved from apps/server/src/modules/dev-tools/feed-data-tool/activity.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-artifact.ts, apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-compute.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-fingerprint.ts, apps/server/src/modules/dev-tools/feed-data-tool/comparison/comparison-trigger.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/comparison/gmc-field-compare.ts, apps/server/src/modules/dev-tools/feed-data-tool/dataview-query.ts, apps/server/src/modules/dev-tools/feed-data-tool/destinations/destination-adapter.ts, apps/server/src/modules/dev-tools/feed-data-tool/destinations/gmc-live-reader.ts, apps/server/src/modules/dev-tools/feed-data-tool/destinations/hosted-sftp.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/export-cascade.ts, apps/server/src/modules/dev-tools/feed-data-tool/exports.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/imports.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/manual-trigger.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/cloud-tasks-client.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/export-pipeline.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/export-render.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/import-pipeline.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize-pipeline.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/materialize.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-fingerprint.ts, apps/server/src/modules/dev-tools/feed-data-tool/pipelines/staging-projection.ts, apps/server/src/modules/dev-tools/feed-data-tool/runs.service.ts, apps/server/src/modules/dev-tools/feed-data-tool/shopify-bulk.ts, apps/server/src/modules/dev-tools/feed-data-tool/shopify-flatten.ts, apps/server/src/modules/dev-tools/feed-data-tool/shopify-graphql.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/csv.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/google-sheets.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/sftp.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/shopify-store-token.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/source-adapter.ts, apps/server/src/modules/dev-tools/feed-data-tool/sources/url.ts, apps/server/src/modules/dev-tools/feed-data-tool/test-run/test-run-preview-writer.ts, apps/server/src/modules/dev-tools/feed-data-tool/transformers/execution-order.ts, apps/server/src/modules/dev-tools/feed-data-tool/transformers/reference-audit.ts, apps/server/src/modules/dev-tools/feed-data-tool/transformers/scope-filter.ts, apps/server/src/services/feed-data-tool-worker/lib/error-classifier.ts, apps/client/src/modules/dev-tools/feed-data-tool/components/ExportRunsTable.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/GoogleSheetsSourceForm.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/ImportRunsTable.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/SftpSourceForm.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/ShopifySourceOptions.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/TokenInput.tsx, apps/client/src/modules/dev-tools/feed-data-tool/components/UrlSourceForm.tsx, apps/client/src/modules/dev-tools/feed-data-tool/utils/dataViewLayout.ts, apps/client/src/modules/dev-tools/feed-data-tool/utils/feedonomicsCsv.ts, apps/client/src/modules/dev-tools/feed-data-tool/utils/fieldNameMatch.ts, apps/client/src/modules/dev-tools/feed-data-tool/utils/importColors.ts, apps/client/src/modules/dev-tools/feed-data-tool/utils/transformerCsv.ts

export type ActivityType = 
  | 'import_completed'
  | 'import_failed'
  | 'import_deleted'
  | 'import_schema_changed'
  | 'export_completed'
  | 'export_failed'
  | 'transformer_created'
  | 'transformer_modified'
  | 'transformer_deleted'
  | 'import_pipeline_completed'
  | 'import_pipeline_failed'
  | 'export_pipeline_completed'
  | 'export_pipeline_failed'
  | 'materialize_pipeline_completed'
  | 'materialize_pipeline_failed'
  | 'transform_pipeline_completed'
  | 'transform_pipeline_failed';

export interface ActivityLogEntry {
  id: number;
  dataCollectionId: number;
  activityType: ActivityType;
  description: string;
  itemCount: number | null;
  status: 'completed' | 'failed';
  userId: number | null;
  userName: string | null;
  userPicture: string | null;
  createdAt: Date;
}

/**
 * One line of index.ndjson.gz. Keys are single letters because this is written
 * once per item — at 100k items the difference is megabytes on the wire.
 *
 * `f` holds one character per managed field, positionally against
 * `manifest.fields`: '=' same, '~' changed, '+' added, '-' removed, '.' absent.
 */
export interface ComparisonIndexLine {
  /** Item id, original case. */
  i: string;
  /** Status code — see COMPARISON_STATUS_CODES. */
  s: number;
  /** Changed field count. */
  c: number;
  /** Of which cosmetic-only. */
  m: number;
  /** Per-field state characters. */
  f: string;
  /** Detail shard index. */
  d: number;
}

/** One line of a details shard. */
export interface ComparisonDetailLine {
  itemId: string;
  status: ExportComparisonItemStatus;
  skipReason?: string;
  caseMismatch?: boolean;
  fields: Array<{
    field: string;
    state: string;
    reason?: string;
    liveValue: string | null;
    nextValue: string | null;
    truncated?: boolean;
  }>;
  unmanagedLiveFields: Array<{ field: string; liveValue: string }>;
}

export interface RunComparisonParams {
  exportId: number;
  collectionId: number;
  comparisonId: string;
  userId?: number;
}

/**
 * The database-derived half of the fingerprint. Returned to the caller rather
 * than kept private so the read side can reuse it to name *what* changed,
 * instead of issuing the same four queries a second time.
 */
export interface ComparisonFingerprintInputs {
  mappingConfig: AttributeMappingConfig;
  exportFilter: TransformerConditionConfig | null;
  /** [transformer id, updated_at] pairs, in id order. */
  transformers: Array<[number, string]>;
  /** Empty string when the collection has never been materialized. */
  lastMaterialized: string;
  /**
   * Today's UTC day when this export's rule set depends on it, otherwise the
   * empty string.
   *
   * A rule like `[created_at] date_within_last_days "7"` produces a different
   * row set tomorrow with nobody having edited anything, so none of the four
   * inputs above move and a stored comparison would keep reporting itself
   * fresh while the numbers it shows have quietly stopped being true. Stamping
   * the day makes it go stale once per UTC day, which is exactly as often as
   * the answer actually changes.
   *
   * Empty for every export that has no such rule — see fingerprintOf for why
   * that distinction is what keeps existing comparisons valid.
   */
  todayDependentDay: string;
}

export interface TriggerComparisonResult {
  ok: boolean;
  comparisonId?: string;
  /** An existing run is still in flight; its id is returned instead. */
  alreadyRunning?: boolean;
  reason?: ExportComparisonUnavailableReason;
  message?: string;
}

export type FieldComparisonResult = ExportComparisonFieldDiff;

export interface ProductComparisonResult {
  fields: FieldComparisonResult[];
  /** Attributes GMC holds that this export does not manage. Shown, never diffed. */
  unmanagedLiveFields: Array<{ field: string; liveValue: string }>;
}

export interface SqlFragment {
  sql: string;
  params: any[];
}

export type DestinationErrorCategory = 'retryable' | 'permanent';

/** A materialized row after export-scoped transformers were applied. */
export interface TransformedRow {
  unifiedRowKey: string;
  payload: Record<string, any>;
  /** Wire payload already produced by `renderRow`. The export pipeline renders
   *  every row up front to compute the delta, so `push` reuses this instead of
   *  rendering a second time. Absent → the adapter renders it itself. */
  renderedPayload?: Record<string, any>;
}

/** One row rendered into the destination's wire format. */
export interface RenderedDestinationPayload {
  /** The exact object the adapter will send, or null if this row can't be sent. */
  payload: Record<string, any> | null;
  /** Why it can't be sent. Surfaced to the user — never silently dropped. */
  skipReason?: string;
}

export interface DestinationValidationResult {
  valid: boolean;
  errors: string[];
}

export interface DestinationPushResult {
  upserted: number;
  deleted: number;
  perRowErrors: Array<{ unifiedRowKey: string; error: string }>;
  externalResponseSummary: unknown;
  /** Keys the destination positively confirmed. The pipeline records a pushed-state
   *  hash for these and ONLY these — a row the destination never acknowledged must
   *  not inherit a baseline, or the delta skips it forever. */
  confirmedKeys: string[];
  /** Delete keys the destination confirmed (2xx, or already-gone). */
  confirmedDeleteKeys: string[];
  /** Rows the adapter could not render or send, with reasons. Never silent. */
  skipped: Array<{ unifiedRowKey: string; reason: string }>;
}

/** The identity tuple encoded in a product resource name. */
export interface GmcProductIdentity {
  /** null when the name carries no channel — the normal case for Merchant API v1 products. */
  channel: string | null;
  contentLanguage: string;
  feedLabel: string;
  offerId: string;
}

export interface LiveGmcProduct extends GmcProductIdentity {
  /** accounts/{account}/products/{lang}~{label}~{offerId}, or with a leading {channel}~ on older products */
  name: string;
  dataSource?: string;
  productAttributes: Record<string, any>;
  customAttributes?: Array<{ name: string; value?: string }>;
}

export type LiveGmcSkipReason = 'unparseable_name' | 'out_of_scope' | 'other_data_source';

export interface LiveGmcListOptions {
  accountId: string;
  /** Only yield products whose identity tuple matches this export's. */
  scope?: { channel: string; contentLanguage: string; feedLabel: string };
  /** Full data source resource name; only applied when the product exposes one. */
  dataSource?: string;
  pageSize?: number;
  onProgress?: (scanned: number) => void;
  onSkipped?: (reason: LiveGmcSkipReason) => void;
}

/** A hosted-SFTP login owner: an export (`sb_` login) or an import (`sbi_` login). */
export interface HostedLoginCandidate {
  kind: HostedLoginKind;
  /** feed_export.id or feed_import.id, depending on `kind`. */
  id: number;
  isEnabled: boolean;
  password: string;
  sshPublicKey?: string;
}

export type HostedLoginResult =
  | { ok: true; candidate: HostedLoginCandidate }
  | { ok: false; reason: string };

/** The subset of a pool connection these helpers need. */
export interface CascadeConnection {
  query<T = any>(sql: string, params?: any[]): Promise<[T, any]>;
}

export type DestinationConfig = GMCDestinationConfig | FileDestinationConfig;

/**
 * Where an import's original upload can be read from, or why it cannot be.
 *
 * The three delivery kinds are not environments — they are answers to two
 * separate questions: where the bytes are, and whether this server can hand
 * out a signed URL for them. 'unsupported' and 'missing' are both permanent
 * for a given import, but they read differently to the user, so the caller
 * keeps them apart.
 */
export type SourceFileRef =
  | { kind: 'gcs-url'; signedUrl: string; downloadName: string }
  | { kind: 'gcs-stream'; objectName: string; downloadName: string }
  | { kind: 'local'; filePath: string; downloadName: string }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'missing'; reason: string };

export interface TriggerResult {
  enqueued: boolean;
  runId?: string;
  reason?: 'not_found' | 'disabled' | 'already_running';
  name?: string;
  /** Materialize only: an equivalent run was already pending, and runId is that run. */
  collapsed?: boolean;
}

export type MaterializeTriggeredBy = 'scheduled' | 'manual';

export interface ExportRunRequest {
  exportId: number;
  collectionId: number;
  runId: string;
  workerInstanceId: string;
}

export interface ExportPipelineOutcome {
  httpStatus: number;
  runId: string;
  status: string;
  message?: string;
}

export interface RenderedExportRow {
  /** Unified row key, including any `::n` suffix an expansion transformer added. */
  unifiedRowKey: string;
  /** The post-transformer unified payload, kept for previews and diagnostics. */
  unifiedPayload: Record<string, any>;
  rendered: RenderedDestinationPayload;
  /** Hash of the rendered wire payload. Null when the row can't be rendered. */
  hash: string | null;
}

export interface ExportRenderStats {
  rowsEvaluated: number;
  rowsExcludedByTransformers: number;
  rowsExcludedByFilter: number;
  rowsGeneratedByExpansion: number;
  /** transformer id → rows matched. */
  transformerMatchCounts: Map<number, number>;
}

export interface ImportRunRequest {
  importId: number;
  collectionId: number;
  runId: string;
  workerInstanceId: string;
}

export interface PipelineOutcome {
  httpStatus: number;
  runId: string;
  status: string;
  message?: string;
}

export interface MaterializeRunRequest {
  collectionId: number;
  runId: string;
  workerInstanceId: string;
}

export type MaterializeErrorCategory = 'retryable' | 'permanent';

export interface MaterializeResult {
  rowsRead: number;
  totalUnifiedRows: number;
  rowsUpserted: number;
  rowsUnchangedByHash: number;
  rowsDeleted: number;
  rowsAddedByFullJoin: number;
  rowsAddedByExpansion: number;
  unmatchedSupplementary: Array<{ importId: number; importName: string; unmatchedCount: number }>;
  /** True when every input was identical to the last successful run and nothing was read or written. */
  skipped: boolean;
  /** Recorded by the caller so the next run has something to compare against. Null when it could not be computed. */
  collectionFingerprint: string | null;
  /** How many passes the merge was split into. 1 is the whole collection at once. */
  buckets: number;
}

export interface MaterializeOptions {
  /** Materialize even when the fingerprint says nothing changed. Manual rebuilds set this. */
  force?: boolean;
}

/** Everything about one import that can change what materialize writes. */
export interface FingerprintImportInput {
  importId: number;
  type: string | null;
  rowHandling: string | null;
  concatDelimiter: string | null;
  isEnabled: number;
  selectedColumns: string[];
  /** internal field name -> source field name, as the merge will resolve them */
  internalToSource: Map<string, string>;
}

export interface FeedDataToolSqlFragment {
  sql: string;
  params: unknown[];
}

export interface RunListFilters {
  status?: string;
  triggeredBy?: string;
  rowId?: number;       // importId or exportId
  from?: string;        // ISO date
  to?: string;          // ISO date
  limit?: number;
}

export interface BulkQueryOutcome {
  /** The JSONL result URL, or null when the operation matched zero objects. */
  url: string | null;
  /** Time spent queued behind another operation on this shop. 0 when the slot was free. */
  waitedMs: number;
  /** The operation we queued behind, for the run detail. Null when nothing was in the way. */
  waitedForOperationId: string | null;
  /** True when that operation was old enough to be judged abandoned and was cancelled. */
  cancelledStaleOperation: boolean;
}

export interface RunBulkQueryOptions {
  /** Ceiling on the pre-flight queue wait. */
  maxWaitMs?: number;
}

export interface AssembledProduct {
  id: string;
  [key: string]: any;
  variants: any[];
  images: any[];
  metafields: any[];
  collections: any[];
}

export interface FlatVariantRow {
  externalRowKey: string;
  payload: Record<string, any>;
}

export interface ColumnProjectionInput {
  opts: ShopifyPullOptions;
  locations: Array<{ id: string; name: string }>;
  metafieldDefinitions: Array<{ namespace: string; key: string; ownerType: string }>;
  optionNames: string[];
  presentmentCurrencies: string[];
}

export interface ShopifyPullOptions {
  dataTypes: ShopifyDataType[];
  extraParentFields: string[];
  productFilters: ShopifyProductFilter[];
  metafieldsSplitColumns: boolean;
  variantNamesSplitColumns: boolean;
  inventoryLevelExplode: boolean;
  includePresentmentPrices: boolean;
  useGmcTransitionId: boolean;
  gmcTransitionCountry: string;
  taxRates: string[];
}

export interface ShopifyCapabilities {
  grantedScopes: string[] | null;
  canReadProducts: boolean;
  canReadInventory: boolean;
  canReadLocations: boolean;
}

export interface ShopifyMissingScope {
  dataType: ShopifyDataType;
  missingScopes: string[];
}

export interface ShopifyGraphQLClientOpts {
  shopName: string;
  accessToken: string;
  /**
   * Re-reads the store's current access token, or null if there is nothing
   * fresher to read. Supply this whenever the client will outlive a single
   * request: these are expiring offline tokens (60-minute lifetime, rotated on
   * a schedule), so a bulk import that holds one for twenty minutes can watch
   * it die mid-run. Called on 401/403, at most MAX_TOKEN_REFRESHES times per
   * request, before the error is allowed to propagate.
   */
  refreshAccessToken?: () => Promise<string | null>;
}

export interface ShopifyRequestOptions {
  tolerateAccessDenied?: boolean;
}

export interface ShopifyRequestResult {
  data: any;
  cost: any;
  deniedPaths: string[];
}

export interface ShopifyShopSummary {
  shopName: string;
  shopDomain: string;
  currencyCode: string;
  enabledPresentmentCurrencies: string[];
  productCount: number | null;
  locations: ShopifyLocationSummary[];
  metafieldDefinitions: ShopifyMetafieldDefinition[];
  productOptionNames: string[];
  grantedScopes: string[] | null;
  canReadProducts: boolean;
  canReadInventory: boolean;
  canReadLocations: boolean;
  deniedFields: string[];
}

export interface CsvStreamOptions {
  delimiter: string;
  /** Optional config-declared key column. When absent or missing on a row,
   *  falls back to a positional key `<keyPrefix><rowIndex>`. */
  keyColumn?: string;
  keyPrefix: string;
}

// Config stored on feed_import.source_config for source='google_sheets' (§1a.3):
// { sheetUrl, sheetId, gid, sheetTabName }
export interface GoogleSheetsSourceConfig extends SourceConfig {
  sheetUrl?: string;
  sheetId?: string;
  gid?: string | null;
  sheetTabName?: string | null;
  keyColumn?: string;
}

export interface ParsedSheetUrl {
  sheetId: string;
  gid: string | null;
}

export interface SftpSourceConfig extends SourceConfig {
  sftpHost?: string;
  sftpPort?: number;
  sftpUser?: string;
  sftpPath?: string;
  sftpPassword?: string;
  /** 'statbid_hosted': read the file from StatBid's hosted SFTP bucket instead of connecting out. */
  sftpMode?: 'statbid_hosted';
  sshPublicKey?: string;
}

/** The source config of a StatBid SFTP import, as the import wizard sends it (plus delimiter/rowSplit). */
export interface HostedSftpSourceValue {
  sftpMode: 'statbid_hosted';
  sftpHost: string;
  sftpPort: 22;
  sftpUser: string;
  sftpPassword: string;
  sshPublicKey?: string;
  sftpPath: string;
}

/**
 * The file name inside a StatBid SFTP import's folder; returns an error message,
 * or null when it is fine. Shared by the server (save + read) and the import wizard.
 */
export function validateHostedFileName(name: string | undefined): string | null {
  const stripped = (name ?? '').trim().replace(/^(\.\/|\/)/, '');
  if (!stripped) return 'File name is not configured';
  if (stripped.length > 255) return 'File name is too long';
  if (stripped.includes('/') || stripped.includes('\\')) return 'File name may not contain folders';
  if (stripped.includes('..')) return 'File name may not contain ".."';
  if (stripped.startsWith('.')) return 'File name may not start with "."';
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\x00-\x1f\x7f]/.test(stripped)) return 'File name contains invalid characters';
  return null;
}

/** GET /imports/:importId/hosted-file — the uploaded file behind a StatBid SFTP import. */
export interface HostedImportFileStatus {
  objectPath: string;      // 'imports/<user>/<file>'
  exists: boolean;
  size: number | null;
  updatedAt: string | null; // ISO
}

export interface LiveShopifyToken {
  accessToken: string;
  /**
   * From shopify_sessions.expires. Non-null means this is an expiring offline
   * token on a 60-minute lifetime, rotated by the shopify-token-refresh task.
   * Callers holding one for the length of a long import must expect it to die
   * mid-run. Null means a legacy non-expiring token with nothing to track.
   */
  expiresAt: Date | null;
}

export type SourceErrorCategory = 'retryable' | 'permanent';

export interface RawSourceRow {
  /** The source's primary identifier for this row (Shopify product/variant
   *  key, GMC offer ID, CSV key column, etc.). Lands in
   *  feed_import_staging.external_row_key. */
  externalRowKey: string;
  /** The row as returned by the source. Full fidelity. */
  payload: Record<string, any>;
}

export interface SourceValidationResult {
  valid: boolean;
  errors: string[];
}

export interface SourceFetchContext {
  importId: number;
  runId: string;
  config: SourceConfig;
  /** Optional progress sink — the pipeline forwards these to run metrics/logs. */
  onProgress?: (message: string) => void;
  /**
   * How long this request may wait on the source before the adapter should
   * throw SourceNotReady and let a later check pick it up. What remains of the
   * request after this window is reserved for downloading and staging.
   */
  budgetMs?: number;
  /**
   * Optional metrics sink. Merged into the run's `metrics` JSON, which is how
   * an adapter reports something worth showing in the Runs tab — a queue wait,
   * say — without a schema change.
   */
  onMetric?: (patch: Record<string, unknown>) => void;
  /** The run's metrics so far. Carried across continuations of the same run. */
  metrics?: Readonly<ImportRunMetrics>;
  /** feed_import_run.triggered_by of this run. */
  triggeredBy?: ImportTriggeredBy;
  /** Hosted imports only: the GCS generation the last successful real import read, or null. */
  lastImportedGeneration?: string | null;
  /**
   * Durable handle on work the source does on its own side. Only adapters
   * that can throw SourceNotReady need it.
   */
  sourceOperation?: SourceOperationHandle;
}

export interface UrlSourceConfig extends SourceConfig {
  url?: string;
  urlUsername?: string;
  urlPassword?: string;
}

export interface UrlResponseContext {
  requestedUrl?: string;
  finalUrl?: string | null;
  redirectCount?: number | null;
}

export interface TestRunPreviewPayload {
  runId: string;
  exportId: number;
  dataCollectionId: number;
  pushMode: 'delta' | 'full';
  generatedAt: string;
  counts: {
    /** Rows actually serialized below (post-cap). */
    upserts: number;
    deletes: number;
    unchanged: number;
  };
  /** Rows the run planned before TEST_RUN_PREVIEW_MAX_ROWS was applied. */
  plannedUpserts?: number;
  /** True when upserts were capped — never let a partial file read as complete. */
  truncated?: boolean;
  /** Each row carries `renderedPayload`: the exact object the destination would
   *  receive. The download serializes that, so what you inspect is what would
   *  be pushed rather than a second, drifting approximation of it. */
  upserts: TransformedRow[];
  deletes: Array<{ unifiedRowKey: string }>;
  /** Rows the destination could not render — neither pushed nor deleted. */
  unsendable?: Array<{ unifiedRowKey: string; reason: string }>;
}

/**
 * Formats "Download feed" can write: a file export's own formats, plus JSON
 * (the destination's wire payloads, unflattened). XML only for file exports
 * set to XML, which carry the root element and Record/field headers it needs.
 */
export type FeedDownloadFormat = FileExportFormat | 'json';

/** A full test run's downloadable feed, recorded as `metrics.testRunFeedFile`. */
export interface TestRunFeedFile {
  /** Storage path, relative to the bucket (dev: to UPLOADS_DIR/feed-data-tool). */
  path: string;
  format: FeedDownloadFormat;
  rows: number;
  bytes: number;
}

/**
 * Ranks keyed on the lowercased field name, matching the ci collation the
 * table stores them under: one row covers every case variant, so a rank saved
 * as `SKU` must also order a rule targeting `sku`.
 */
export type FieldRankMap = Map<string, number>;

export interface TransformerReferenceAuditInput {
  /** Every rule in the collection; disabled ones are ignored. */
  transformers: FeedTransformer[];
  /**
   * Import columns that carry actual source data. These arrive populated with
   * the row, so reading one is never an ordering mistake.
   */
  sourceFields: string[];
  /**
   * Import columns declared as custom: no source data behind them, initialized
   * to '' at materialize time and filled only by rules. They exist on the row
   * (so reading one is not `missing_field`) but reading one before its writer
   * runs returns empty — which is exactly the bug this audit is for. Treating
   * these as ordinary import columns hid every ordering issue in collection 68.
   */
  customFields?: string[];
  /** feed_field_execution_order rows for the collection. */
  fieldOrder: { fieldName: string; executionOrder: number }[];
}

export interface ScopedTransformerLike {
  export_scope?: unknown;
}

export type ErrorCategory = 'retryable' | 'permanent';

export interface ClassifiedError {
  category: ErrorCategory;
  message: string;
}

export interface ExportRunRow {
  run_id: string;
  export_id: number;
  export_name: string | null;
  destination: string | null;
  triggered_by: string;
  status: string;
  started_at: string | null;
  total_duration_ms: number | null;
  push_mode: 'delta' | 'full' | null;
  rows_upserted: number | null;
  rows_deleted: number | null;
  rows_unchanged: number | null;
  source_materialize_run_id: string | null;
  test_run_preview_gcs_path: string | null;
  error_preview: string | null;
}

export interface GoogleSheetsFormValue {
  sheetUrl: string;
  sheetId?: string;
  gid?: string | null;
  sheetTabName?: string | null;
}

export interface SheetInspectResult {
  valid: boolean;
  error?: string;
  sheetId?: string;
  gid?: string | null;
  headers?: string[];
  sampleRows?: Record<string, any>[];
}

export interface ImportRunRow {
  run_id: string;
  import_id: number;
  import_name: string | null;
  source: string | null;
  triggered_by: string;
  status: string;
  started_at: string | null;
  total_duration_ms: number | null;
  import_status: string;
  materialize_status: string;
  materialize_wait_ms: number | null;
  /** metrics.shopBulkWaitMs — Phase A queued behind another bulk operation on the same Shopify shop. */
  shop_bulk_wait_ms?: number | null;
  /** metrics.sourceWaitReason — set only while the run is suspended waiting on its source. */
  source_wait_reason?: string | null;
  /** metrics.skipped — a hosted SFTP import run that ended without reading a file. */
  skipped?: 'waiting_for_upload' | 'unchanged_upload' | null;
  error_preview: string | null;
}

export interface SftpFormValue {
  sftpHost: string;
  sftpPort?: number;
  sftpUser: string;
  sftpPath: string;
  sftpPassword: string;
}

export interface SftpInspectResult {
  valid: boolean;
  error?: string;
  headers?: string[];
  sampleRows?: Record<string, any>[];
}

export interface ShopifyOptionsValue {
  dataTypes: ShopifyDataType[];
  extraParentFields: string[];
  productFilters: ShopifyProductFilter[];
  metafieldsSplitColumns: boolean;
  variantNamesSplitColumns: boolean;
  inventoryLevelExplode: boolean;
  includePresentmentPrices: boolean;
  useGmcTransitionId: boolean;
  gmcTransitionCountry: string;
  taxRates: string[];
}

export interface TokenSegment {
  type: 'text' | 'field';
  value: string;
}

export interface UrlFormValue {
  url: string;
  urlUsername?: string;
  urlPassword?: string;
}

export interface UrlInspectResult {
  valid: boolean;
  error?: string;
  headers?: string[];
  sampleRows?: Record<string, any>[];
}

export interface ResolvedLayout {
  /** Pinned columns, in pin order — rendered frozen at the left edge. */
  pinned: string[];
  /** Everything else that is visible, in layout order. */
  unpinned: string[];
  /** `pinned` followed by `unpinned` — the render order for a row. */
  visible: string[];
  /** Visible columns in layout order, ignoring pinning. Used by the panel. */
  ordered: string[];
  hidden: Set<string>;
  pinnedSet: Set<string>;
}

export interface ParsedFeedonomicsFile {
  rows: ParsedCsvRow[];
  fileErrors: string[];
  /**
   * Field execution order, taken from the order each field_name first appears.
   * Feedonomics groups its export by field in execution order, and FDT models
   * the same concept in feed_field_execution_order.
   */
  fieldOrder: string[];
  /** Distinct non-zero Feedonomics export ids seen in the file. */
  unresolvedExportIds: number[];
  /**
   * Rules that parsed cleanly but were skipped solely because their
   * Feedonomics export id is unknown, keyed by row number. Mapping the id
   * turns one of these into an importable row.
   */
  rowsByNumber: Map<number, BulkTransformerInput>;
}

export interface FieldMatch {
  targetField: string;
  autoMatched: boolean;
}

export interface FieldLookups {
  /** rawName (post `stripPrefix`) → full prefixed name(s) sharing that raw name */
  rawToAvailable: Map<string, string[]>;
  /** normalizeFieldName(name) → full prefixed name(s) sharing that normalized name */
  normToAvailable: Map<string, string[]>;
}

export interface ImportColor {
    bg: string;
    text: string;
    border: string;
    dot: string;
  }

export interface ExportOption {
  id: number;
  name: string;
}

export interface ParsedCsvRow {
  /** Spreadsheet row number — the header is row 1, so data starts at 2. */
  rowNumber: number;
  errors: string[];
  /** Present only when errors is empty. */
  transformer?: BulkTransformerInput;
}

export interface ParsedCsvFile {
  rows: ParsedCsvRow[];
  /** Problems with the file as a whole — a missing column, an unreadable file. */
  fileErrors: string[];
}

/** Self-declared config field, consumed by the "Add export" wizard so new
 *  adapters surface in the UI without frontend changes. */
export interface DestinationConfigField {
  key: string;
  label: string;
  required: boolean;
}

export interface ShopifyLocationSummary {
  id: string;
  name: string;
}

export interface ShopifyMetafieldDefinition {
  namespace: string;
  key: string;
  name: string;
  type: string;
  ownerType: 'PRODUCT' | 'PRODUCTVARIANT' | 'COLLECTION';
}
