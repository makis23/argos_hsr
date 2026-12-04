// packages/types/src/feed-transformer.ts

import type { ConditionArithmetic } from './condition-arithmetic';

// ============================================================================
// OPERATOR & ACTION TYPES
// ============================================================================


export type TransformerOperator =
  | 'contains'
  | 'not_contains'
  | 'contains_any'
  | 'contains_all'
  | 'not_contains_any'
  | 'not_contains_all'
  | 'equals'
  | 'not_equals'
  | 'numeric_equals'
  | 'numeric_not_equals'
  | 'equal_any'
  | 'not_equal_any'
  | 'begins_with'
  | 'not_begins_with'
  | 'ends_with'
  | 'not_ends_with'
  | 'is_empty'
  | 'is_not_empty'
  | 'greater_than'
  | 'less_than'
  | 'greater_than_or_equal'
  | 'less_than_or_equal'
  | 'str_len_greater_than'
  | 'str_len_less_than'
  | 'str_len_equals'
  | 'is_valid_gtin'
  | 'is_invalid_gtin'
  // Date operators compare whole UTC calendar days, never instants, and never
  // via the numeric operators above — parseNumericValue reads
  // '2026-09-08T14:23:11Z' as 2026 and would compare years while looking like
  // it worked. See date-value.ts for the parsing and timezone contract.
  | 'date_within_last_days'
  | 'date_older_than_days'
  | 'date_before'
  | 'date_after'
  | 'date_equals'
  | 'is_valid_date'
  | 'is_invalid_date';



export type TransformerAction =
  | 'replace'
  | 'replace_pattern'
  | 'deduplicate_words'
  | 'copy'
  | 'prepend'
  | 'append'
  | 'set'
  | 'remove_html'
  | 'decode_html_entities'
  | 'delete_row'
  | 'lowercase'
  | 'uppercase'
  | 'capitalize'
  | 'trim'
  | 'trim_left'
  | 'trim_right'
  | 'lowercase_first'
  | 'uppercase_first'
  | 'collapse_spaces'
  | 'substring'
  | 'left'
  | 'right'
  | 'mid'
  | 'clear'
  | 'round_number'
  | 'math_add'
  | 'math_subtract'
  | 'math_multiply'
  | 'math_divide'
  | 'expand_row';

// ============================================================================
// CONDITION TYPES
// ============================================================================


export interface TransformerCondition {
  field: string;
  operator: TransformerOperator;
  value?: string;
  values?: string[];
  caseSensitive?: boolean;
  wholeWord?: boolean;
  /** Arithmetic applied to `field` before the comparison. */
  fieldArithmetic?: ConditionArithmetic;
  /** Arithmetic applied to `value` before the comparison. */
  valueArithmetic?: ConditionArithmetic;
}

export type ConditionLogicOperator = 'AND' | 'OR';

export interface CompoundCondition {
  logic: ConditionLogicOperator;
  conditions: (TransformerCondition | CompoundCondition)[];
}


/**
 * Sentinel condition meaning "always run — no condition".
 * The transformer applies to every row unconditionally.
 */
export interface AlwaysCondition {
  logic: 'ALWAYS';
}

export type TransformerConditionConfig =
  | TransformerCondition
  | CompoundCondition
  | AlwaysCondition;


// ============================================================================
// TYPE GUARDS
// ============================================================================

export function isCompoundCondition(
  condition: TransformerConditionConfig
): condition is CompoundCondition {
  return (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    (condition as any).logic !== 'ALWAYS' &&
    'conditions' in condition &&
    Array.isArray((condition as CompoundCondition).conditions)
  );
}

export function isAlwaysCondition(
  condition: TransformerConditionConfig
): condition is AlwaysCondition {
  return (
    condition !== null &&
    typeof condition === 'object' &&
    'logic' in condition &&
    (condition as any).logic === 'ALWAYS'
  );
}

export function isSimpleCondition(
  condition: TransformerConditionConfig
): condition is TransformerCondition {
  return (
    condition !== null &&
    typeof condition === 'object' &&
    'field' in condition &&
    'operator' in condition
  );
}
// ============================================================================
// ACTION CONFIG
// ============================================================================



export interface ExpandVariantField {
  targetField: string;
  template: string;
}





export interface TransformerActionConfig {
  action: TransformerAction;
  targetField: string;
  value?: string;
  sourceField?: string;
  findValue?: string;
  replaceValue?: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  startIndex?: number;
  length?: number;
  startDelimiter?: string;
  endDelimiter?: string;
  includeDelimiters?: boolean;
  listDelimiter?: string;
  includeParent?: boolean;
  variantFields?: ExpandVariantField[];
  roundMode?: 'nearest' | 'up' | 'down';
  /**
   * set/prepend/append only. When true, a {{token}} that resolves to nothing
   * takes its surrounding separators with it, so "A - {{b}} - {{c}}" with an
   * empty c renders "A - b" instead of "A - b - ". Defaults to false: the
   * delta hashes the rendered payload, so flipping this for existing rules
   * would rewrite live feed output and force a full re-push.
   */
  skipEmptyTokens?: boolean;
}
 

// ============================================================================
// EXPORT SCOPE (scheduler redesign §3.8)
// ============================================================================

/**
 * Which exports a transformer applies to (feed_transformer.export_scope).
 * 'all' → every enabled export of the collection; number[] → only those
 * export IDs. Replaces the pre-redesign exportIds field — transformers now
 * run at export time, scoped per export, in sort order.
 */
export type TransformerExportScope = 'all' | number[];

/** Runtime check used by the export pipeline and the UI's view filter. */
export function transformerAppliesToExport(
  scope: TransformerExportScope | null | undefined,
  exportId: number
): boolean {
  if (scope === null || scope === undefined || scope === 'all') return true;
  return Array.isArray(scope) && scope.includes(exportId);
}

// ============================================================================
// TRANSFORMER ENTITY
// ============================================================================


export interface FeedTransformer {
  id: number;
  dataCollectionId: number;
  name?: string;
  isEnabled: boolean;
  condition: TransformerConditionConfig;
  actionConfig: TransformerActionConfig;
  actionConfigs?: TransformerActionConfig[];
  exportScope: TransformerExportScope;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// TRANSFORMER TRACE (Data View row comparison)
// ============================================================================

/**
 * One transformer's outcome for a single row, in execution order. Unlike the
 * export pipeline's matched-ids counter this records rules that did NOT match
 * too — "why didn't my replace fire?" is only answerable if the rule that
 * stayed silent is visible alongside the ones that ran.
 */
export interface TransformerTraceEntry {
  transformerId: number;
  transformerName?: string;
  action: TransformerAction;
  /** Field the action writes to — how the UI groups entries per column. */
  targetField: string;
  /** False when the condition evaluated false and the action was skipped. */
  matched: boolean;
  /** Value of targetField before this rule. Absent when the rule didn't match. */
  beforeValue?: unknown;
  /** Value after this rule, or '__DELETED__' when the rule dropped the row. */
  afterValue?: unknown;
  /**
   * Fields referenced as {{tokens}} by a set/prepend/append template that
   * resolved to nothing on this row. A dangling separator in the output is
   * otherwise indistinguishable from a rule that never ran — this names the
   * token so the answer is readable instead of inferred.
   */
  emptyPlaceholders?: string[];
}

// ============================================================================
// FIELD EXECUTION ORDER
// ============================================================================

export interface FieldExecutionOrder {
  id: number;
  dataCollectionId: number;
  fieldName: string;
  executionOrder: number;
}

/** Lightweight version for frontend state (without id/dataCollectionId) */
export interface FieldExecutionOrderItem {
  fieldName: string;
  executionOrder: number;
}

// ============================================================================
// CRUD INPUT TYPES
// ============================================================================

export interface CreateTransformerInput {
  name?: string;
  condition: TransformerConditionConfig;
  actionConfig: TransformerActionConfig;
  actionConfigs?: TransformerActionConfig[];  // ← optional array for multiple actions
  /** Defaults to 'all' when omitted. */
  exportScope?: TransformerExportScope;
  isEnabled?: boolean;
  /**
   * Explicit position. Omitted, the rule appends at MAX(sort_order)+1 as it
   * always has — a spreadsheet import sets it so the file's row order is the
   * order the rules run in.
   */
  sortOrder?: number;
}

export interface UpdateTransformerInput {
  name?: string;
  condition?: TransformerConditionConfig;
  actionConfig?: TransformerActionConfig;
  actionConfigs?: TransformerActionConfig[];  // ← optional array for multiple actions
  exportScope?: TransformerExportScope;
  isEnabled?: boolean;
  sortOrder?: number;
}

// ============================================================================
// BULK UPSERT (spreadsheet import)
// ============================================================================

/**
 * One row of a bulk import. `id` present updates that rule in place, absent
 * creates a new one — so exporting, editing and re-importing a file is a round
 * trip rather than a duplication. Rules missing from the payload are left
 * alone; a bulk import never deletes.
 */
export interface BulkTransformerInput extends CreateTransformerInput {
  id?: number;
  /** Spreadsheet row this came from, echoed back on error. */
  rowNumber?: number;
}

/**
 * What an import does with each rule's on/off state, chosen on the review
 * screen before anything is written.
 *
 * - `file`   — honour the flag in the file; a rule the file says nothing about
 *              is created paused, and one being updated in place keeps whatever
 *              state it already has in the collection.
 * - `enable` — every imported rule lands live and applies on the next export.
 * - `pause`  — every imported rule lands paused.
 */
export type TransformerImportEnabledPolicy = 'file' | 'enable' | 'pause';

export interface BulkTransformerResult {
  created: number;
  updated: number;
  errors: { rowNumber?: number; message: string }[];
}

// ============================================================================
// ACTION EXECUTION PARAMS
// ============================================================================


export interface ActionParams {
  value?: string;
  sourceField?: string;
  findValue?: string;
  replaceValue?: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  startIndex?: number;
  length?: number;
  startDelimiter?: string;
  endDelimiter?: string;
  includeDelimiters?: boolean;
  roundMode?: 'nearest' | 'up' | 'down';
  skipEmptyTokens?: boolean;
}



export interface TransformLogEntry {
  transformerId: number;
  transformerName?: string;
  action: string;
  targetField: string;
  beforeValue: any;
  afterValue: any;
}





// ============================================================================
// REGISTRY TYPES (for backend transformer engine)
// ============================================================================

export type EvaluatorFn = (
  fieldValue: any,
  conditionValue?: any,
  options?: Record<string, any>
) => boolean;

export type ExecutorFn = (
  currentValue: any,
  actionConfig: ActionParams,
  row: Record<string, any>
) => any;

export interface ConditionEvaluatorRegistry {
  register: (operator: string, fn: EvaluatorFn) => void;
  evaluate: (
    operator: string,
    fieldValue: any,
    conditionValue?: any,
    options?: Record<string, any>
  ) => boolean;
  has: (operator: string) => boolean;
}

export interface ActionExecutorRegistry {
  register: (action: string, fn: ExecutorFn) => void;
  execute: (
    action: string,
    currentValue: any,
    actionConfig: ActionParams,
    row: Record<string, any>
  ) => any;
  has: (action: string) => boolean;
}

// ============================================================================
// SPECIAL MARKERS
// ============================================================================

export const DELETE_ROW_MARKER = '__ARGOS_DELETE_ROW__';

/**
 * Sentinel previewExportId meaning "preview every export_scope: 'all'
 * transformer, with no export-specific exclusion filter." Never a real
 * feed_export.id (those are positive auto-increment ints), so it can flow
 * unchanged through the same previewExportId plumbing every other Data View
 * preview path already uses — it just never matches a real export's
 * scope array or export_filter row. Lets users validate the transformer
 * chain before any GMC export exists.
 */
export const PREVIEW_ALL_TRANSFORMERS_EXPORT_ID = -1;

// ============================================================================
// FIELD MAPPING
// ============================================================================

export interface FieldMapping {
  sourceField: string; // Can be '__custom__:fieldName' for custom fields
  internalField: string;
  /**
   * true = the field is deliberately kept out of the data collection: it is not
   * materialized, not offered as a data view column, and not exported.
   * Optional so every previously stored mapping stays valid and defaults to included.
   */
  excluded?: boolean;
}

export interface FieldMappingConfig {
  mappings: FieldMapping[];
}

export interface FieldMappingResponse {
  importId: number;
  sourceFields: string[];
  mappings: FieldMapping[];
  customFields: string[];
  /**
   * Internal names of mappings auto-removed on this load because their source
   * field no longer exists in the import. Surfaced as a notice in the UI.
   */
  prunedFields?: string[];
}

export interface ColumnInfo {
  sourceField: string;
  internalField: string;
  isCustom?: boolean;
}

// ============================================================================
// DATA VIEW STREAMING
// ============================================================================

export interface MergeReportUnmatched {
  importId: number;
  importName: string;
  unmatchedKeys: string[];
}

export interface MergeReport {
  totalPrimaryRows: number;
  matchedRows: number;
  unmatchedSupplementary: MergeReportUnmatched[];
}

export interface DataViewStreamChunk {
  type: 'meta' | 'batch' | 'report' | 'complete' | 'error';
  totalCount?: number;
  rows?: Record<string, any>[];
  mergeReport?: MergeReport;
  message?: string;
}

export interface DataViewPaginatedResponse {
  rows: Record<string, any>[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

// ============================================================================
// ORIGINAL DATA VIEW TYPES
// ============================================================================

export interface OriginalDataViewResponse {
  rows: Record<string, any>[];
  hasOriginalData: boolean;
}

export interface TransformationCheckResponse {
  hasTransformations: boolean;
}
// ============================================================================
// TRANSFORMER REFERENCE AUDIT
// ============================================================================

/**
 * Why a field reference inside a rule is suspect.
 *
 * `missing_field` — the name appears nowhere in the collection: not as an
 * import column, not as any rule's target. Reading it yields undefined, and an
 * action that returns its input unchanged on undefined (`replace` does) will
 * then write that undefined straight over its own target.
 *
 * `written_later` — the field exists, but the only rule producing it sorts
 * after the rule reading it. Custom fields are initialized to '' at materialize
 * time, so the read succeeds and silently returns empty.
 */
export type TransformerReferenceIssueKind = 'missing_field' | 'written_later';

/** Where in a rule the suspect reference appears, for the UI to point at. */
export type TransformerReferenceLocation = 'condition' | 'source_field' | 'template';

export interface TransformerReferenceIssue {
  transformerId: number;
  transformerName: string | null;
  kind: TransformerReferenceIssueKind;
  /** The referenced field, spelled as the rule spells it. */
  field: string;
  location: TransformerReferenceLocation;
  /** `written_later` only: the rule that writes the field further down the chain. */
  writtenByTransformerId?: number;
}
