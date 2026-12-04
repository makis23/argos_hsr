// apps/client/src/components/ui/table.tsx
// Table parts styled like the Figma table: a framed, rounded table with a grey header
// row, hairline row dividers and a grey footer bar. For a table built from rows + column
// definitions (sorting, pagination, empty/loading states) use DataTable.
import * as React from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fieldClasses, scrollbarThinClasses } from './styles';
import { Pagination } from './pagination';

type SortDirection = 'asc' | 'desc' | false;
type CellAlign = React.TdHTMLAttributes<HTMLTableCellElement>['align'];

const ALIGN: Record<string, string> = { left: 'text-left', right: 'text-right tabular-nums', center: 'text-center' };

interface TableProps extends React.HTMLAttributes<HTMLTableElement> {
  /** Pins the header while the body scrolls. Needs a height on the container (containerClassName). */
  stickyHeader?: boolean;
  /** Classes for the scroll container rather than the <table>. */
  containerClassName?: string;
}

const Table = React.forwardRef<HTMLTableElement, TableProps>(({ className, stickyHeader = false, containerClassName, ...props }, ref) => (
  // The wrapper owns horizontal scrolling and draws the frame. Inside a TableContainer
  // the container owns the frame, so the table drops it rather than doubling up.
  <div
    className={cn(
      'relative w-full overflow-auto rounded-[10px] border border-border bg-container-white',
      '[[data-table-frame]_&]:rounded-none [[data-table-frame]_&]:border-0',
      scrollbarThinClasses,
      // With a pinned header the scroll track starts below it (37px header + inset).
      stickyHeader && '[&::-webkit-scrollbar-track:vertical]:mt-[45px]',
      containerClassName,
    )}
  >
    <table
      ref={ref}
      data-sticky={stickyHeader || undefined}
      className={cn('w-full caption-bottom border-collapse text-body-sm', className)}
      {...props}
    />
  </div>
));
Table.displayName = 'Table';

/** Frame around a Table and its TablePagination, so the pager reads as part of the table. */
const TableContainer = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-table-frame=""
    className={cn('w-full overflow-hidden rounded-[10px] border border-border bg-container-white', className)}
    {...props}
  />
));
TableContainer.displayName = 'TableContainer';

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn(
      'bg-container-grey [&_tr]:border-b [&_tr]:border-border [&_tr]:hover:bg-container-grey',
      // only sticks when the Table was told to
      '[table[data-sticky]_&]:sticky [table[data-sticky]_&]:top-0 [table[data-sticky]_&]:z-10',
      className,
    )}
    {...props}
  />
));
TableHeader.displayName = 'TableHeader';

const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn('[&_tr:last-child]:border-0', className)} {...props} />
));
TableBody.displayName = 'TableBody';

/** Totals row: below the body, on the grey bar. */
const TableFooter = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>(({ className, ...props }, ref) => (
  <tfoot
    ref={ref}
    className={cn('border-t border-border bg-container-grey font-medium text-text-primary [&>tr]:last:border-b-0', className)}
    {...props}
  />
));
TableFooter.displayName = 'TableFooter';

const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn(
      'border-b border-divider transition-colors hover:bg-container-grey/60 data-[state=selected]:bg-container-info-muted',
      className,
    )}
    {...props}
  />
));
TableRow.displayName = 'TableRow';

interface TableHeadProps extends Omit<React.ThHTMLAttributes<HTMLTableCellElement>, 'align'> {
  /** Renders the sort affordance and makes the header a button. */
  sortable?: boolean;
  /** Current direction, or false when this column isn't the active sort. */
  sortDirection?: SortDirection;
  onSort?: () => void;
  align?: CellAlign;
}

/** Header cell: 12px uppercase caption label; sortable headers get a chevron button. */
const TableHead = React.forwardRef<HTMLTableCellElement, TableHeadProps>(
  ({ className, children, sortable, sortDirection = false, onSort, align = 'left', ...props }, ref) => {
    const SortIcon = sortDirection === 'asc' ? ChevronUp : sortDirection === 'desc' ? ChevronDown : ChevronsUpDown;
    return (
      <th
        ref={ref}
        scope="col"
        aria-sort={sortable ? (sortDirection === 'asc' ? 'ascending' : sortDirection === 'desc' ? 'descending' : 'none') : undefined}
        className={cn(
          // leading-4 pins the header to 36px (+1px divider), which the sticky scrollbar inset relies on
          'px-md-2 py-md whitespace-nowrap align-middle',
          'text-body-xs leading-4 font-medium uppercase tracking-[0.04em] text-text-caption',
          align && ALIGN[align],
          className,
        )}
        {...props}
      >
        {sortable ? (
          <button
            type="button"
            onClick={onSort}
            className={cn(
              'inline-flex items-center gap-1 rounded uppercase tracking-[0.04em] transition-colors hover:text-text-subtitle',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary',
              align === 'right' && 'flex-row-reverse',
            )}
          >
            {children}
            <SortIcon className={cn('h-3 w-3 shrink-0', sortDirection ? 'text-text-subtitle' : 'opacity-50')} aria-hidden="true" />
          </button>
        ) : (
          children
        )}
      </th>
    );
  },
);
TableHead.displayName = 'TableHead';

interface TableCellProps extends Omit<React.TdHTMLAttributes<HTMLTableCellElement>, 'align'> {
  /** right also switches to tabular figures, for numbers. */
  align?: CellAlign;
}

const TableCell = React.forwardRef<HTMLTableCellElement, TableCellProps>(({ className, align, ...props }, ref) => (
  <td
    ref={ref}
    className={cn('px-md-2 py-md-2 align-middle text-body-sm text-text-primary', align && ALIGN[align], className)}
    {...props}
  />
));
TableCell.displayName = 'TableCell';

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn('mt-md-2 text-body-xs text-text-caption', className)} {...props} />
));
TableCaption.displayName = 'TableCaption';

/** A full-width "nothing here" row. */
const TableEmpty = ({ colSpan, children = 'No results.', className }: { colSpan: number; children?: React.ReactNode; className?: string }) => (
  <tr>
    <td colSpan={colSpan} className={cn('px-md-2 py-xxxxl text-center text-body-sm text-text-caption', className)}>
      {children}
    </td>
  </tr>
);
TableEmpty.displayName = 'TableEmpty';

/** Placeholder rows while data loads, so the layout doesn't jump. */
const TableSkeleton = ({ rows = 4, columns }: { rows?: number; columns: number }) => (
  <>
    {Array.from({ length: rows }).map((_, r) => (
      <TableRow key={r} className="hover:bg-transparent">
        {Array.from({ length: columns }).map((__, c) => (
          <TableCell key={c}>
            <div className="h-3 rounded bg-container-grey motion-safe:animate-pulse" style={{ width: c === 0 ? '60%' : '40%' }} />
          </TableCell>
        ))}
      </TableRow>
    ))}
  </>
);
TableSkeleton.displayName = 'TableSkeleton';

/** The bar above a table: search on the left, actions on the right. */
const TableToolbar = ({
  value,
  onSearch,
  placeholder = 'Search…',
  children,
  className,
}: {
  value?: string;
  onSearch?: (value: string) => void;
  placeholder?: string;
  children?: React.ReactNode;
  className?: string;
}) => (
  <div className={cn('flex w-full items-center justify-between gap-md-2', className)}>
    {onSearch ? (
      <div className="relative w-full max-w-[280px]">
        <Search className="pointer-events-none absolute left-md-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-inactive" aria-hidden="true" />
        <input type="search" value={value} onChange={(e) => onSearch(e.target.value)} placeholder={placeholder} className={cn(fieldClasses, 'pl-xxxxxl')} />
      </div>
    ) : (
      <div />
    )}
    {children && <div className="flex shrink-0 items-center gap-sm">{children}</div>}
  </div>
);
TableToolbar.displayName = 'TableToolbar';

/**
 * The bar under a table inside TableContainer: result count, optional page size, pager.
 * Same look as Pagination (it is Pagination, driven by a total instead of a page count).
 */
const TablePagination = ({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions,
  className,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}) => (
  <Pagination
    page={page}
    pageCount={Math.max(1, Math.ceil(total / pageSize))}
    onPageChange={(n) => onPageChange?.(n)}
    totalItems={total}
    pageSize={pageSize}
    itemLabel="results"
    onPageSizeChange={onPageSizeChange}
    pageSizeOptions={pageSizeOptions}
    className={className}
  />
);
TablePagination.displayName = 'TablePagination';

/** Replaces the toolbar while rows are selected: the count and the bulk actions that apply. */
const TableBulkActions = ({ count, onClear, children, className }: { count: number; onClear?: () => void; children?: React.ReactNode; className?: string }) => {
  if (count === 0) return null;
  return (
    <div
      role="status"
      className={cn(
        'flex w-full flex-wrap items-center justify-between gap-md-2 rounded-lg px-md-2 py-sm bg-container-info-muted text-body-sm text-text-primary',
        className,
      )}
    >
      <span className="font-medium">{count} selected</span>
      <div className="flex items-center gap-sm">
        {children}
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="rounded text-body-sm text-text-subtitle underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
};
TableBulkActions.displayName = 'TableBulkActions';

/**
 * Classes that pin a cell to the left edge while the table scrolls sideways. Put them on
 * the identifier column's header (stickyColumn(true)) and cells (stickyColumn()).
 */
const stickyColumn = (isHeader = false) =>
  cn(
    'sticky left-0 z-10',
    isHeader ? 'bg-container-grey' : 'bg-container-white',
    // a right edge so the pinned column reads as separate from what slides under it
    'after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border',
  );

export {
  Table,
  TableContainer,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
  TableEmpty,
  TableSkeleton,
  TableToolbar,
  TablePagination,
  TableBulkActions,
  stickyColumn,
};
export type { SortDirection };
