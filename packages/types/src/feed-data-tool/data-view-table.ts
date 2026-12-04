// packages/types/src/feed-data-tool/data-view-table.ts
//
// Wire + UI contract for the Data View Preview table: filtering operators,
// multi-column sort, per-column statistics and the distinct-value panel.
//
// The preview is the surface analysts spend the most time in, so the table has
// to answer questions ("which rows have no gtin?", "what values does
// availability actually take?") without anyone dropping to SQL. These types are
// the shared vocabulary between that table and the endpoints backing it.

// ============================================================================
// FILTERING
// ============================================================================

/**
 * How a column filter compares. `is_empty`/`is_not_empty` take no operand;
 * `between` takes two; `in`/`not_in` take a newline- or comma-separated list;
 * everything else takes one.
 *
 * A missing key and an empty string are treated as the same thing (empty) by
 * every operator — feed payloads omit keys rather than storing "".
 */
export type DataViewFilterOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'not_equals'
  | 'starts_with'
  | 'ends_with'
  | 'is_empty'
  | 'is_not_empty'
  | 'in'
  | 'not_in'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between';

/** Operators that ignore `value` entirely. */
export const DATA_VIEW_UNARY_OPERATORS: DataViewFilterOperator[] = ['is_empty', 'is_not_empty'];

/** Operators that compare numerically rather than as text. */
export const DATA_VIEW_NUMERIC_OPERATORS: DataViewFilterOperator[] = [
  'gt', 'gte', 'lt', 'lte', 'between',
];

/** Operators whose `value` is a list of terms, one per line (or comma-separated). */
export const DATA_VIEW_LIST_OPERATORS: DataViewFilterOperator[] = ['in', 'not_in'];

/** Human-facing labels, shared by the filter popover and the active-filter chips. */
export const DATA_VIEW_OPERATOR_LABELS: Record<DataViewFilterOperator, string> = {
  contains: 'contains',
  not_contains: 'does not contain',
  equals: 'equals',
  not_equals: 'does not equal',
  starts_with: 'starts with',
  ends_with: 'ends with',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  in: 'is any of',
  not_in: 'is none of',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  between: 'between',
};

/** One column's filter. `value2` is only read by `between`. */
export interface DataViewColumnFilter {
  op: DataViewFilterOperator;
  value?: string;
  value2?: string;
}

/** Column key (prefixed, e.g. `import_12_gtin`) → filter. */
export type DataViewColumnFilters = Record<string, DataViewColumnFilter>;

/**
 * Whether a filter can actually narrow anything, or is an operator still
 * waiting for its operand.
 *
 * Shared by both ends on purpose: the server drops non-actionable filters
 * before querying, so a client that kept them would draw a chip claiming a
 * narrowing that never happened.
 */
export function isDataViewFilterActionable(filter: DataViewColumnFilter | undefined): boolean {
  if (!filter) return false;

  const numeric = (value: string | undefined): boolean => {
    if (value === undefined) return false;
    const trimmed = value.trim();
    return trimmed !== '' && Number.isFinite(Number(trimmed));
  };

  switch (filter.op) {
    case 'is_empty':
    case 'is_not_empty':
      return true;
    case 'between':
      return numeric(filter.value) && numeric(filter.value2);
    case 'in':
    case 'not_in':
      return (filter.value ?? '').split(/[\r\n,]+/).some(v => v.trim() !== '');
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return numeric(filter.value);
    default:
      return (filter.value ?? '').trim() !== '';
  }
}

// ============================================================================
// SORTING
// ============================================================================

export type DataViewSortDirection = 'asc' | 'desc';

export interface DataViewSort {
  column: string;
  direction: DataViewSortDirection;
}

/** How many sort keys the table will hold before dropping the oldest. */
export const DATA_VIEW_MAX_SORTS = 3;

/**
 * A value that should order numerically rather than lexicographically.
 *
 * Both the SQL path and the in-memory post-transform path key their ordering on
 * this same test, so a column sorts the same way regardless of which path
 * answered the request. Written without backslash escapes so it is identical as
 * a MySQL string literal and as a JS RegExp source.
 */
export const DATA_VIEW_NUMERIC_VALUE_PATTERN = '^ *-?[0-9]+([.][0-9]+)? *$';

// ============================================================================
// COLUMN STATISTICS
// ============================================================================

/**
 * Per-column profile over the whole collection (after the previewed transformer
 * chain, when one is selected). `distinct` stops counting past
 * `distinctCap` — high-cardinality columns like `id` are not worth an exact
 * count, and an unbounded map over every value would not fit in memory.
 */
export interface DataViewColumnStats {
  column: string;
  /** Rows scanned — the same for every column in one response. */
  total: number;
  /** Rows where the value is neither missing nor an empty string. */
  filled: number;
  distinct: number;
  /** True when `distinct` hit the cap and is a floor, not an exact count. */
  distinctCapped: boolean;
  /** Set only when effectively every non-empty value parses as a number. */
  numeric: {
    min: number;
    max: number;
    /** Mean over the non-empty numeric values. */
    avg: number;
  } | null;
}

export interface DataViewColumnStatsResult {
  /** Rows scanned. Zero when the collection has not been materialized. */
  total: number;
  /** The cap applied to every column's distinct count. */
  distinctCap: number;
  stats: DataViewColumnStats[];
}

// ============================================================================
// DISTINCT VALUE PANEL
// ============================================================================

export interface DataViewColumnValue {
  /** The raw value as text. Empty string means missing-or-blank. */
  value: string;
  count: number;
}

export interface DataViewColumnValuesResult {
  column: string;
  /** Rows scanned. */
  total: number;
  /** Distinct values found, capped — see `capped`. */
  distinctTotal: number;
  /** True when the scan stopped taking new distinct values. */
  capped: boolean;
  /** Top values by count, after any `search` narrowing. */
  values: DataViewColumnValue[];
}

// ============================================================================
// TABLE LAYOUT (client-owned, persisted with the view)
// ============================================================================

/**
 * Which columns show, in what order, and which are frozen to the left. Held
 * alongside the rest of the preview's persisted state so navigating to another
 * tab and back does not reset an analyst's arrangement.
 */
export interface DataViewTableLayout {
  /** Explicit order. Columns absent from this list keep their natural order after it. */
  order: string[];
  /** Columns the analyst turned off. */
  hidden: string[];
  /** Frozen to the left edge, in the order given. */
  pinned: string[];
}

export const EMPTY_DATA_VIEW_TABLE_LAYOUT: DataViewTableLayout = {
  order: [],
  hidden: [],
  pinned: [],
};

// ============================================================================
// PREVIEW PERSISTED STATE
// ============================================================================

export interface DataViewPaginationInfo {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DataViewMergeReport {
  totalPrimaryRows: number;
  matchedRows: number;
  unmatchedSupplementary: {
    importId: number;
    importName: string;
    unmatchedKeys: string[];
  }[];
}

export interface DataViewPreviewImport {
  id: number;
  name: string;
  source: string;
}

/**
 * Everything the preview restores when the analyst navigates away and back:
 * the fetched page plus the whole arrangement around it (layout, filters,
 * sorts, widths). Held by the parent collection view rather than the table so
 * unmounting the table does not throw the arrangement away.
 */
export interface DataViewPreviewPersistedState {
  data: any[];
  pagination: DataViewPaginationInfo;
  mergeReport: DataViewMergeReport | null;
  currentPage: number;
  itemsPerPage: number;
  sorts: DataViewSort[];
  /** Applied filters. The header popover holds its own draft until Apply. */
  columnFilters: DataViewColumnFilters;
  /** What is typed in the search box. */
  globalSearch: string;
  /** What was last submitted from it — the term the current rows answer to. */
  committedGlobalSearch: string;
  configColumns: string[];
  imports: DataViewPreviewImport[];
  hasTransformations: boolean;
  columnWidths: Record<string, number>;
  layout: DataViewTableLayout;
  wrapCells: boolean;
  hydrated: boolean;
}
