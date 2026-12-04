// apps/client/src/components/ui/data-table.tsx
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableContainer, TableEmpty, TableHead, TableHeader, TableRow, TableSkeleton } from './table';
import { Pagination } from './pagination';

export interface DataTableColumn<T> {
  header: React.ReactNode;
  /** A field of the row, or a function that renders the cell. */
  accessor: keyof T | ((row: T) => React.ReactNode);
  /** Makes the header clickable. Sorts by `sortValue`, or by the accessor field. */
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  data: T[];
  /**
   * Tops the cells rather than centring them. For rows of uneven height — a
   * wrapped title beside a single chip — where centring leaves the short cells
   * floating in the middle of the row.
   */
  alignTop?: boolean;
  /** Field with a unique value per row, used as the React key. */
  keyField: keyof T;
  loading?: boolean;
  /** Shown when there are no rows. */
  emptyMessage?: React.ReactNode;
  /** Turns on pagination with this many rows per page. */
  pageSize?: number;
  /** Word for the pagination text: "Showing 1 - 8 of 128 campaigns". */
  itemLabel?: string;
  /** Content shown under a row when its chevron is clicked. */
  expandableContent?: (row: T) => React.ReactNode;
  onRowClick?: (row: T) => void;
  /**
   * A last row spanning every column — for a "view all" link that belongs to the
   * table rather than floating beneath it. Not rendered while loading.
   */
  footerRow?: React.ReactNode;
  className?: string;
}

/**
 * Table from rows + column definitions, with sorting, pagination, and empty/loading states.
 *
 *   <DataTable keyField="id" data={rows} pageSize={20} columns={[
 *     { header: 'Campaign', accessor: 'name', sortable: true },
 *     { header: 'Cost', accessor: (r) => formatCurrency(r.cost), sortValue: (r) => r.cost, sortable: true, align: 'right' },
 *   ]} />
 */
export function DataTable<T>({
  columns,
  data,
  keyField,
  alignTop = false,
  loading = false,
  emptyMessage = 'No data to show',
  pageSize,
  itemLabel = 'rows',
  expandableContent,
  onRowClick,
  footerRow,
  className,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ index: number; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const sorted = useMemo(() => {
    const col = sort ? columns[sort.index] : undefined;
    if (!sort || !col) return data;
    const value = (row: T) => (col.sortValue ? col.sortValue(row) : typeof col.accessor === 'function' ? null : (row[col.accessor] as unknown));
    return [...data].sort((a, b) => {
      const av = value(a) as string | number | null | undefined;
      const bv = value(b) as string | number | null | undefined;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [data, columns, sort]);

  const pageCount = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const current = Math.min(page, pageCount);
  const rows = pageSize ? sorted.slice((current - 1) * pageSize, current * pageSize) : sorted;
  const colSpan = columns.length + (expandableContent ? 1 : 0);

  const toggleSort = (index: number) =>
    setSort((s) => (s?.index === index ? (s.dir === 'asc' ? { index, dir: 'desc' } : null) : { index, dir: 'asc' }));

  return (
    <TableContainer className={className}>
      <Table aria-busy={loading || undefined}>
        <TableHeader>
          <TableRow>
            {expandableContent && <TableHead className="w-10" aria-label="Expand" />}
            {columns.map((col, i) => (
              <TableHead
                key={i}
                align={col.align ?? 'left'}
                className={col.className}
                sortable={col.sortable}
                sortDirection={sort?.index === i ? sort.dir : false}
                onSort={() => toggleSort(i)}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableSkeleton rows={Math.min(pageSize ?? 5, 5)} columns={colSpan} />
          ) : rows.length === 0 ? (
            <TableEmpty colSpan={colSpan}>{emptyMessage}</TableEmpty>
          ) : (
            rows.map((row) => {
              const key = String(row[keyField]);
              const isOpen = !!expanded[key];
              const toggle = () => setExpanded((e) => ({ ...e, [key]: !e[key] }));
              return (
                <React.Fragment key={key}>
                  <TableRow
                    className={cn((onRowClick || expandableContent) && 'cursor-pointer', isOpen && 'border-b-0')}
                    aria-expanded={expandableContent ? isOpen : undefined}
                    tabIndex={onRowClick || expandableContent ? 0 : undefined}
                    onClick={() => (onRowClick ? onRowClick(row) : expandableContent && toggle())}
                    onKeyDown={(e) => {
                      if ((onRowClick || expandableContent) && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        if (onRowClick) onRowClick(row);
                        else toggle();
                      }
                    }}
                  >
                    {expandableContent && (
                      <TableCell className="w-10 text-icon-control">
                        {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </TableCell>
                    )}
                    {columns.map((col, i) => (
                      <TableCell
                        key={i}
                        align={col.align ?? 'left'}
                        className={cn(alignTop && 'align-top', col.className)}
                      >
                        {typeof col.accessor === 'function' ? col.accessor(row) : String(row[col.accessor] ?? '')}
                      </TableCell>
                    ))}
                  </TableRow>
                  {expandableContent && isOpen && (
                    <TableRow className="bg-container-grey hover:bg-container-grey">
                      <TableCell colSpan={colSpan}>{expandableContent(row)}</TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              );
            })
          )}
          {footerRow && !loading && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={colSpan} className="p-0">
                {footerRow}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {pageSize && !loading && sorted.length > pageSize && (
        <Pagination page={current} pageCount={pageCount} onPageChange={setPage} totalItems={sorted.length} pageSize={pageSize} itemLabel={itemLabel} />
      )}
    </TableContainer>
  );
}
