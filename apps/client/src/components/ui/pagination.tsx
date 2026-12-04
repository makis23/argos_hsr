// apps/client/src/components/ui/pagination.tsx
import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Dropdown } from './Dropdown';

interface PaginationProps {
  /** 1-based current page. */
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  /** With pageSize, shows "Showing 1 to 8 of 128 items". */
  totalItems?: number;
  pageSize?: number;
  itemLabel?: string;
  /** Adds a "N per page" picker next to the range text. */
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}

/** Page numbers to show: all of them up to 7, else first, last and the current page's neighbours with gaps. */
function pageItems(page: number, pageCount: number): (number | 'gap')[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  let start = Math.max(2, Math.min(page - 1, pageCount - 4));
  let end = Math.min(pageCount - 1, Math.max(page + 1, 5));
  // A gap that would hide a single page shows that page instead.
  if (start === 3) start = 2;
  if (end === pageCount - 2) end = pageCount - 1;
  const middle = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  return [1, ...(start > 2 ? ['gap' as const] : []), ...middle, ...(end < pageCount - 1 ? ['gap' as const] : []), pageCount];
}

const pageButtonClasses = cn(
  'inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-sm text-body-sm transition-colors',
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
  'disabled:pointer-events-none disabled:text-text-disabled-label',
);

/** The bar under a paged list: range text, optional page size, and the pager. */
export const Pagination: React.FC<PaginationProps> = ({
  page,
  pageCount,
  onPageChange,
  totalItems,
  pageSize,
  itemLabel = 'items',
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50],
  className,
}) => {
  const count = Math.max(pageCount, 1);
  const first = totalItems && pageSize ? (page - 1) * pageSize + 1 : 0;
  const last = totalItems && pageSize ? Math.min(page * pageSize, totalItems) : 0;

  return (
    <div
      className={cn(
        'flex w-full flex-wrap items-center justify-between gap-md-2 px-md-2 py-md',
        'border-t border-border bg-container-grey text-body-sm text-text-subtitle',
        className,
      )}
    >
      <div className="flex items-center gap-md-2">
        <span>{totalItems !== undefined && pageSize ? `Showing ${first} to ${last} of ${totalItems} ${itemLabel}` : ''}</span>
        {onPageSizeChange && pageSize && (
          <Dropdown
            className="w-[140px]"
            options={pageSizeOptions.map((n) => ({ value: String(n), label: `${n} per page` }))}
            value={String(pageSize)}
            onChange={(v) => onPageSizeChange(Number(v))}
          />
        )}
      </div>

      <nav aria-label="Pagination" className="flex items-center gap-1">
        <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className={cn(pageButtonClasses, 'px-0 hover:bg-ui-background')}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pageItems(page, count).map((n, i) =>
          n === 'gap' ? (
            <span key={`gap-${i}`} aria-hidden="true" className="inline-flex h-8 min-w-8 items-center justify-center">
              …
            </span>
          ) : (
            <button
              key={n}
              type="button"
              aria-label={`Page ${n}`}
              aria-current={n === page ? 'page' : undefined}
              onClick={() => onPageChange(n)}
              className={cn(
                pageButtonClasses,
                n === page ? 'bg-ui-background ring-1 ring-inset ring-border font-medium text-text-primary' : 'hover:bg-ui-background',
              )}
            >
              {n}
            </button>
          ),
        )}
        <button type="button" aria-label="Next page" disabled={page >= count} onClick={() => onPageChange(page + 1)} className={cn(pageButtonClasses, 'px-0 hover:bg-ui-background')}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </nav>
    </div>
  );
};
