// apps/client/src/modules/time/shared/SortableHeader.tsx
import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import type { TableSortState } from '@argos/types';
import { ariaSortFor } from './useTableSort';

interface SortableHeaderProps {
  /** The column key — the same key used in the table's `accessors` map. */
  column: string;
  label: string;
  sort: TableSortState;
  onToggle: (column: string) => void;
  /** Right-aligned for quantities, matching the cells below it. */
  align?: 'left' | 'right';
  /** Classes for the `th` itself, so each table keeps its own header styling. */
  className?: string;
}

/**
 * A table header a person can click to sort.
 *
 * The interactive element is a real `<button>` inside the `<th>`, not a click
 * handler on the cell: it is reachable by keyboard and announced as a control,
 * and `aria-sort` on the `th` tells a screen reader which way the table is
 * currently ordered. A `th` with no sort available renders as a plain `th` at
 * the call site instead of passing a flag here — an inert button that looks
 * like the sortable ones is worse than no button.
 *
 * The chevron is always present, faint until the column is the sorted one, so
 * headers do not change width as the sort moves between them.
 */
export default function SortableHeader({
  column,
  label,
  sort,
  onToggle,
  align = 'left',
  className = '',
}: SortableHeaderProps) {
  const active = sort.key === column && sort.direction !== null;
  const Icon = !active ? ChevronsUpDown : sort.direction === 'asc' ? ChevronUp : ChevronDown;

  return (
    <th scope="col" aria-sort={ariaSortFor(column, sort)} className={className}>
      <button
        type="button"
        onClick={() => onToggle(column)}
        title={`Sort by ${label}`}
        className={`group inline-flex w-full items-center gap-1 rounded focus:outline-none
                    focus:ring-2 focus:ring-[#346ED9] dark:focus:ring-[#4A88FB] ${
                      align === 'right' ? 'justify-end' : 'justify-start'
                    }`}
      >
        <span>{label}</span>
        <Icon
          aria-hidden="true"
          className={`h-3 w-3 shrink-0 ${
            active
              ? 'text-[#346ED9] dark:text-[#4A88FB]'
              : 'text-gray-300 group-hover:text-gray-500 dark:text-gray-600 dark:group-hover:text-gray-400'
          }`}
        />
      </button>
    </th>
  );
}
