// packages/types/src/time/shared/index.ts

// Moved from apps/client/src/modules/time/shared/ComboSelect.tsx, apps/client/src/modules/time/shared/useTableSort.ts

export interface ComboOption {
  id: number;
  label: string;
  sublabel?: string;
}

/**
 * The value a column sorts on.
 *
 * Deliberately the RAW value, never the formatted cell text: `$1,200.00` sorts
 * before `$9.99` as a string, and `62.3%` sorts before `7%`. Every table using
 * this hook hands over the underlying number, boolean, or string and lets the
 * cell renderer worry about how it reads.
 */
export type SortValue = string | number | boolean | null | undefined;

/** How to read the sort value for one column out of a row. */
export type SortAccessor<T> = (row: T) => SortValue;
