// apps/client/src/modules/dev-tools/feed-data-tool/utils/dataViewLayout.ts
//
// Column arrangement for the Data View preview table.
//
// The available columns come from the saved view config and change under the
// analyst's feet — a new import, a transformer that invents a field, a switch
// to previewing an export. The layout is therefore stored as intent (this
// column is hidden, these are pinned, this is the order) and reconciled against
// whatever columns actually exist on each render, rather than as a fixed list
// that would go stale.

import type { DataViewTableLayout, ResolvedLayout } from '@argos/types';

/** Left-edge width of the row-number gutter. */
export const ROW_NUMBER_WIDTH = 56;

/** Left-edge width of the original-vs-transformed compare button gutter. */
export const COMPARE_WIDTH = 36;

/**
 * Height the import-source legend row falls back to when it has not been
 * measured yet. The real height is observed, but the column-name row is offset
 * by this value and an offset of 0 makes the two sticky rows overlap — the
 * source names vanish behind the column names the moment you scroll. Guessing
 * slightly wrong only shifts the column row a pixel or two; guessing 0 hides a
 * whole row, so an approximate default is the safer failure.
 */
export const SOURCE_ROW_FALLBACK_HEIGHT = 25;

export const DEFAULT_COLUMN_WIDTH = 150;

/** Fallback width used for offset maths before a column has been resized. */
export const columnWidth = (
  column: string,
  widths: Record<string, number>
): number => widths[column] ?? DEFAULT_COLUMN_WIDTH;

/**
 * Applies a saved order to the live column list.
 *
 * Columns named in `order` come first, in that order; anything the layout has
 * never seen keeps its natural position after them, so a newly-added feed
 * column shows up rather than silently disappearing.
 */
export function orderColumns(available: string[], order: string[]): string[] {
  const live = new Set(available);
  const known = order.filter(c => live.has(c));
  const knownSet = new Set(known);
  return [...known, ...available.filter(c => !knownSet.has(c))];
}


/**
 * Turns the stored intent plus the live column list into what to render.
 *
 * Hiding every column would leave an empty table with no way back other than
 * the columns panel, so that is allowed — the panel stays reachable from the
 * toolbar and the empty state points at it.
 */
export function resolveLayout(available: string[], layout: DataViewTableLayout): ResolvedLayout {
  const ordered = orderColumns(available, layout.order);
  const hidden = new Set(layout.hidden.filter(c => available.includes(c)));
  const pinnedSet = new Set(layout.pinned.filter(c => available.includes(c) && !hidden.has(c)));

  // Pin order is the analyst's, not the column order's: the first column they
  // pinned stays leftmost even if a later pin sits earlier in the table.
  const pinned = layout.pinned.filter(c => pinnedSet.has(c));
  const visibleOrdered = ordered.filter(c => !hidden.has(c));
  const unpinned = visibleOrdered.filter(c => !pinnedSet.has(c));

  return {
    pinned,
    unpinned,
    visible: [...pinned, ...unpinned],
    ordered: visibleOrdered,
    hidden,
    pinnedSet,
  };
}

/**
 * Distance from the table's left edge to each pinned column, so the sticky
 * offsets stack instead of every frozen column landing on top of the first.
 */
export function pinnedOffsets(
  pinned: string[],
  widths: Record<string, number>,
  gutterWidth: number
): Record<string, number> {
  const offsets: Record<string, number> = {};
  let running = gutterWidth;
  for (const column of pinned) {
    offsets[column] = running;
    running += columnWidth(column, widths);
  }
  return offsets;
}

/** Total width of the frozen region, gutters included. */
export function pinnedRegionWidth(
  pinned: string[],
  widths: Record<string, number>,
  gutterWidth: number
): number {
  return pinned.reduce((sum, column) => sum + columnWidth(column, widths), gutterWidth);
}

/** Moves `column` to sit at `toIndex` within the visible order. */
export function reorderColumn(order: string[], column: string, toIndex: number): string[] {
  const next = order.filter(c => c !== column);
  const clamped = Math.max(0, Math.min(toIndex, next.length));
  next.splice(clamped, 0, column);
  return next;
}

/**
 * A layout with nothing hidden, nothing pinned and the natural column order —
 * what "Reset layout" restores.
 */
export const emptyLayout = (): DataViewTableLayout => ({ order: [], hidden: [], pinned: [] });
