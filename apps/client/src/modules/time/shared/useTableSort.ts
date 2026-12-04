// apps/client/src/modules/time/shared/useTableSort.ts
import { useMemo, useState } from 'react';
import type { SortDirection, TableSortState, SortValue, SortAccessor } from '@argos/types';



/** A value with nothing in it: rendered as an em dash or N/A by every table here. */
function isBlank(value: SortValue): boolean {
  return value === null || value === undefined || value === '';
}

/**
 * Orders blanks against non-blanks, and returns 0 when the two are comparable.
 *
 * Blanks always come LAST, in BOTH directions — which is why this is separate
 * from `compareValues` and is applied BEFORE the ascending/descending factor
 * rather than being negated along with it. The asymmetry is the point: a
 * missing cost rate is unknown, not zero, and sorting cost descending to find
 * the expensive weeks must not bury them under every row that has no rate at
 * all. Negating a single blanks-last comparator would do exactly that.
 */
export function compareBlanks(a: SortValue, b: SortValue): number {
  const aBlank = isBlank(a);
  const bBlank = isBlank(b);
  if (aBlank === bBlank) return 0;
  return aBlank ? 1 : -1;
}

/**
 * Compares two NON-BLANK sort values, ascending. Blanks are `compareBlanks`'s
 * business; passing one here is harmless but meaningless.
 *
 * Text uses a numeric-aware, case-insensitive collation, so `v2` sorts before
 * `v10` and `alpha` sorts beside `Alpha` rather than after every capital.
 */
export function compareValues(a: SortValue, b: SortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

interface UseTableSortResult<T> {
  /**
   * The rows in display order. Identical to the input array (same order, a
   * fresh array) while no column is sorted.
   */
  sortedRows: T[];
  sort: TableSortState;
  /**
   * Advances one column through asc → desc → unsorted. Clicking a different
   * column starts that column at ascending rather than inheriting the
   * previous column's direction, which is what makes the first click on any
   * header predictable.
   */
  toggle: (key: string) => void;
}

/**
 * Client-side single-column sorting for a table whose rows are already all in
 * the browser.
 *
 * Every table in the time module loads its full result set — the reports cap
 * the screen at 25k rows precisely so it can — so there is no server round
 * trip here and no page to re-fetch. A table that ever grows pagination needs
 * server-side ordering instead, not this hook.
 *
 * `accessors` maps a column key to the value that column sorts on. A key
 * absent from `accessors` is not sortable, and `toggle` on it does nothing —
 * that is how the Actions and Flags columns stay inert.
 *
 * The sort survives a change of `rows` (a filter re-run, a poll) because it
 * lives in state keyed by column name, not by row identity.
 */
export function useTableSort<T>(
  rows: T[],
  accessors: Record<string, SortAccessor<T>>,
): UseTableSortResult<T> {
  const [sort, setSort] = useState<TableSortState>({ key: null, direction: null });

  function toggle(key: string): void {
    if (accessors[key] === undefined) return;
    setSort((current) => {
      if (current.key !== key) return { key, direction: 'asc' };
      if (current.direction === 'asc') return { key, direction: 'desc' };
      // Third click: back to the order the caller passed in.
      return { key: null, direction: null };
    });
  }

  const sortedRows = useMemo(() => {
    const { key, direction } = sort;
    if (key === null || direction === null) return rows;
    const accessor = accessors[key];
    if (accessor === undefined) return rows;

    // Index-carrying decoration rather than a bare `.sort` comparator: it
    // gives the sort a guaranteed tiebreak on the caller's original order, so
    // equal values never shuffle between renders regardless of what the
    // engine's sort does with them.
    const factor = direction === 'asc' ? 1 : -1;
    return rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const aValue = accessor(a.row);
        const bValue = accessor(b.row);
        // Blanks first, and NOT multiplied by `factor` — they stay at the
        // bottom whichever way the column is sorted.
        const blanks = compareBlanks(aValue, bValue);
        if (blanks !== 0) return blanks;
        const compared = compareValues(aValue, bValue) * factor;
        if (compared !== 0) return compared;
        return a.index - b.index;
      })
      .map((entry) => entry.row);
    // `accessors` is rebuilt inline by every caller on each render, so it is
    // deliberately not a dependency — including it would re-sort on every
    // render and defeat the memo. The accessor for a given key never changes
    // behaviour within a table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  return { sortedRows, sort, toggle };
}

/** The `aria-sort` value for a header, given the table's current sort. */
export function ariaSortFor(column: string, sort: TableSortState): 'ascending' | 'descending' | 'none' {
  if (sort.key !== column || sort.direction === null) return 'none';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}

export type { SortDirection };
