// apps/server/src/modules/dev-tools/feed-data-tool/dataview-query.ts
//
// Filter, search and sort semantics for the Data View preview table.
//
// The preview answers a request one of two ways: in SQL against the stored
// `mapped_payload`, or — when the previewed transformer chain rewrites a column
// a filter or sort names — by transforming every row in memory first. Both
// paths have to agree on what "contains", "is empty" or "sorted by price" mean,
// otherwise the same filter returns different rows depending on whether a
// transformer happens to touch the column, which is invisible from the table.
//
// So the two implementations live side by side in this file: `build*Predicate`
// emits the SQL, `matches*` is its in-memory twin, and `compareSortValues`
// mirrors `buildOrderClause` key for key.

import {
  DATA_VIEW_NUMERIC_VALUE_PATTERN,
  isDataViewFilterActionable,
  type DataViewColumnFilter,
  type DataViewColumnFilters,
  type DataViewFilterOperator,
  type DataViewSort,
  SqlFragment,
} from '@argos/types';

/** The stored payload value for one column, as text. NULL when the key is absent. */
const EXTRACT = `JSON_UNQUOTE(JSON_EXTRACT(mapped_payload, CONCAT('$."', ?, '"')))`;

/** Ordered numerically rather than lexicographically. Shared with the JS side. */
const NUMERIC_RE = new RegExp(DATA_VIEW_NUMERIC_VALUE_PATTERN);


/** Drops the `import_<id>_` prefix the table uses to namespace columns. */
export const stripImportPrefix = (col: string): string => col.replace(/^import_\d+_/, '');

/**
 * Feed column names come straight from the source headers, so they can hold
 * spaces, dots, dashes or a leading digit ("Printer SKU", "3M Code"). A bare
 * `$.<name>` path is only correct for identifier-shaped names, and it fails two
 * different ways otherwise: a space or a leading digit throws
 * ER_INVALID_JSON_PATH, while a dot silently parses as a nested path (`$.a.b`
 * looks for `b` inside `a`) and yields NULL rather than the column. Quoting the
 * member name is legal for every name, so it is always safe to apply.
 * Backslashes are escaped before quotes, otherwise a name containing `\` would
 * produce a stray escape sequence inside the segment.
 */
export const jsonPathKey = (col: string): string =>
  stripImportPrefix(col).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * Neutralises the LIKE wildcards in an analyst's search term. Without this a
 * filter for a literal `50%_off` silently matches far more than it should.
 */
const escapeLike = (term: string): string =>
  term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

/** Splits an `in`/`not_in` operand: one term per line, or comma-separated. */
export const splitListOperand = (value: string): string[] =>
  value
    .split(/[\r\n,]+/)
    .map(v => v.trim())
    .filter(v => v !== '');

const asNumber = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
};

/** Text as the payload holds it. Missing, null and "" are all the empty value. */
const valueText = (raw: unknown): string => {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'object') return JSON.stringify(raw);
  return String(raw);
};

// ─── Filters ──────────────────────────────────────────────────────────────────

/**
 * A filter that cannot narrow anything — an operator still waiting for its
 * operand. Treated as absent so a half-typed filter does not blank the table.
 * The test itself is shared with the client, which uses it to decide whether a
 * filter is worth drawing a chip for.
 */
export function isFilterEmpty(filter: DataViewColumnFilter | undefined): boolean {
  return !isDataViewFilterActionable(filter);
}

/** Drops filters that are not yet actionable, and strips the column prefixes. */
export function normalizeFilters(
  filters: DataViewColumnFilters | undefined
): { key: string; filter: DataViewColumnFilter }[] {
  return Object.entries(filters ?? {})
    .filter(([, filter]) => !isFilterEmpty(filter))
    .map(([column, filter]) => ({ key: stripImportPrefix(column), filter }));
}

const NUMERIC_COMPARATORS: Partial<Record<DataViewFilterOperator, string>> = {
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
};

/**
 * SQL for one column filter. Returns null when the filter has no operand yet.
 *
 * Every `?` in the emitted SQL is matched positionally by `params`, and each
 * occurrence of the JSON extract needs its own copy of the column key — the
 * key is analyst-supplied, so it stays a bound parameter rather than being
 * spliced into the statement.
 */
export function buildFilterPredicate(
  key: string,
  filter: DataViewColumnFilter
): SqlFragment | null {
  if (isFilterEmpty(filter)) return null;
  const pathKey = jsonPathKey(key);
  const raw = (filter.value ?? '').trim();

  switch (filter.op) {
    case 'contains':
      return { sql: `${EXTRACT} LIKE ? ESCAPE '\\\\'`, params: [pathKey, `%${escapeLike(raw)}%`] };

    case 'not_contains':
      // A row missing the column does not contain the term, so it matches.
      return {
        sql: `(${EXTRACT} IS NULL OR ${EXTRACT} NOT LIKE ? ESCAPE '\\\\')`,
        params: [pathKey, pathKey, `%${escapeLike(raw)}%`],
      };

    case 'equals':
      return { sql: `${EXTRACT} = ?`, params: [pathKey, raw] };

    case 'not_equals':
      return {
        sql: `(${EXTRACT} IS NULL OR ${EXTRACT} <> ?)`,
        params: [pathKey, pathKey, raw],
      };

    case 'starts_with':
      return { sql: `${EXTRACT} LIKE ? ESCAPE '\\\\'`, params: [pathKey, `${escapeLike(raw)}%`] };

    case 'ends_with':
      return { sql: `${EXTRACT} LIKE ? ESCAPE '\\\\'`, params: [pathKey, `%${escapeLike(raw)}`] };

    case 'is_empty':
      return { sql: `(${EXTRACT} IS NULL OR ${EXTRACT} = '')`, params: [pathKey, pathKey] };

    case 'is_not_empty':
      return { sql: `(${EXTRACT} IS NOT NULL AND ${EXTRACT} <> '')`, params: [pathKey, pathKey] };

    case 'in': {
      const list = splitListOperand(raw);
      return { sql: `${EXTRACT} IN (?)`, params: [pathKey, list] };
    }

    case 'not_in': {
      const list = splitListOperand(raw);
      return {
        sql: `(${EXTRACT} IS NULL OR ${EXTRACT} NOT IN (?))`,
        params: [pathKey, pathKey, list],
      };
    }

    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      // The REGEXP guard matters: MySQL casts a non-numeric string to 0, so
      // without it every text value would satisfy `< 10`.
      const comparator = NUMERIC_COMPARATORS[filter.op]!;
      return {
        sql: `(${EXTRACT} REGEXP ? AND CAST(${EXTRACT} AS DECIMAL(40,10)) ${comparator} ?)`,
        params: [pathKey, DATA_VIEW_NUMERIC_VALUE_PATTERN, pathKey, asNumber(raw)],
      };
    }

    case 'between': {
      const lo = asNumber(filter.value);
      const hi = asNumber(filter.value2);
      const [low, high] = (lo as number) <= (hi as number) ? [lo, hi] : [hi, lo];
      return {
        sql: `(${EXTRACT} REGEXP ? AND CAST(${EXTRACT} AS DECIMAL(40,10)) BETWEEN ? AND ?)`,
        params: [pathKey, DATA_VIEW_NUMERIC_VALUE_PATTERN, pathKey, low, high],
      };
    }

    default:
      return null;
  }
}

/** In-memory twin of `buildFilterPredicate`, for the post-transform path. */
export function matchesFilter(rawValue: unknown, filter: DataViewColumnFilter): boolean {
  if (isFilterEmpty(filter)) return true;

  const text = valueText(rawValue);
  const lower = text.toLowerCase();
  const term = (filter.value ?? '').trim();
  const termLower = term.toLowerCase();
  const isEmpty = text === '';

  switch (filter.op) {
    case 'contains':      return !isEmpty && lower.includes(termLower);
    case 'not_contains':  return isEmpty || !lower.includes(termLower);
    case 'equals':        return !isEmpty && lower === termLower;
    case 'not_equals':    return isEmpty || lower !== termLower;
    case 'starts_with':   return !isEmpty && lower.startsWith(termLower);
    case 'ends_with':     return !isEmpty && lower.endsWith(termLower);
    case 'is_empty':      return isEmpty;
    case 'is_not_empty':  return !isEmpty;

    case 'in': {
      const list = splitListOperand(term).map(v => v.toLowerCase());
      return !isEmpty && list.includes(lower);
    }
    case 'not_in': {
      const list = splitListOperand(term).map(v => v.toLowerCase());
      return isEmpty || !list.includes(lower);
    }

    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (!NUMERIC_RE.test(text)) return false;
      const value = Number(text.trim());
      const operand = asNumber(term);
      if (operand === null) return true;
      if (filter.op === 'gt') return value > operand;
      if (filter.op === 'gte') return value >= operand;
      if (filter.op === 'lt') return value < operand;
      return value <= operand;
    }

    case 'between': {
      if (!NUMERIC_RE.test(text)) return false;
      const value = Number(text.trim());
      const lo = asNumber(filter.value);
      const hi = asNumber(filter.value2);
      if (lo === null || hi === null) return true;
      const [low, high] = lo <= hi ? [lo, hi] : [hi, lo];
      return value >= low && value <= high;
    }

    default:
      return true;
  }
}

export function matchesAllFilters(
  payload: Record<string, any>,
  filters: { key: string; filter: DataViewColumnFilter }[]
): boolean {
  return filters.every(({ key, filter }) => matchesFilter(payload[key], filter));
}

// ─── Global search ────────────────────────────────────────────────────────────

/**
 * "Find this anywhere" across the columns the view actually shows.
 *
 * Deliberately an OR of per-column tests rather than a LIKE over the serialized
 * payload: the latter would also match column *names* and any JSON punctuation,
 * so searching for `id` would return every row in the collection.
 */
export function buildGlobalSearchPredicate(columns: string[], term: string): SqlFragment | null {
  const trimmed = term.trim();
  if (trimmed === '' || columns.length === 0) return null;

  const like = `%${escapeLike(trimmed)}%`;
  const parts: string[] = [];
  const params: any[] = [];
  for (const column of columns) {
    parts.push(`${EXTRACT} LIKE ? ESCAPE '\\\\'`);
    params.push(jsonPathKey(column), like);
  }
  return { sql: `(${parts.join(' OR ')})`, params };
}

/** In-memory twin of `buildGlobalSearchPredicate`. */
export function matchesGlobalSearch(
  payload: Record<string, any>,
  columns: string[],
  term: string
): boolean {
  const trimmed = term.trim().toLowerCase();
  if (trimmed === '') return true;
  const keys = columns.length > 0 ? columns.map(stripImportPrefix) : Object.keys(payload);
  return keys.some(key => valueText(payload[key]).toLowerCase().includes(trimmed));
}

// ─── Sorting ──────────────────────────────────────────────────────────────────

/**
 * ORDER BY for a multi-key sort, numeric-aware.
 *
 * Each key expands to three terms. The first partitions numeric-looking values
 * ahead of everything else; the second orders that partition by numeric value;
 * the third orders the remainder as text. A column holding 2, 10 and 100 sorts
 * 2, 10, 100 rather than 10, 100, 2 — and, because `compareSortValues` mirrors
 * these same three terms, it sorts that way on the post-transform path too.
 *
 * `materialized_id` is appended as a final tiebreak so paging through a sorted
 * result never repeats or skips a row.
 */
export function buildOrderClause(sorts: DataViewSort[]): SqlFragment {
  if (sorts.length === 0) {
    return { sql: 'ORDER BY materialized_id ASC', params: [] };
  }

  const terms: string[] = [];
  const params: any[] = [];

  for (const sort of sorts) {
    const pathKey = jsonPathKey(sort.column);
    const dir = sort.direction === 'desc' ? 'DESC' : 'ASC';

    terms.push(`(${EXTRACT} REGEXP ?) DESC`);
    params.push(pathKey, DATA_VIEW_NUMERIC_VALUE_PATTERN);

    terms.push(`CASE WHEN ${EXTRACT} REGEXP ? THEN CAST(${EXTRACT} AS DECIMAL(40,10)) END ${dir}`);
    params.push(pathKey, DATA_VIEW_NUMERIC_VALUE_PATTERN, pathKey);

    terms.push(`${EXTRACT} ${dir}`);
    params.push(pathKey);
  }

  terms.push('materialized_id ASC');
  return { sql: `ORDER BY ${terms.join(', ')}`, params };
}

/**
 * In-memory twin of `buildOrderClause`: same three terms per key, same order.
 * `a`/`b` hold one value per sort key, already stripped to text.
 */
export function compareSortValues(a: string[], b: string[], sorts: DataViewSort[]): number {
  for (let i = 0; i < sorts.length; i++) {
    const dir = sorts[i]!.direction === 'desc' ? -1 : 1;
    const left = a[i] ?? '';
    const right = b[i] ?? '';

    // Term 1: numeric-looking values first, in both directions — matching the
    // unconditional DESC on the SQL side.
    const leftNumeric = NUMERIC_RE.test(left);
    const rightNumeric = NUMERIC_RE.test(right);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;

    // Term 2: numeric ordering within the numeric partition.
    if (leftNumeric && rightNumeric) {
      const diff = Number(left.trim()) - Number(right.trim());
      if (diff !== 0) return diff < 0 ? -dir : dir;
    }

    // Term 3: text ordering. Case- and accent-insensitive to line up with the
    // case-insensitive collation the SQL path compares under.
    const text = left.localeCompare(right, undefined, { sensitivity: 'base' });
    if (text !== 0) return text < 0 ? -dir : dir;
  }
  return 0;
}
