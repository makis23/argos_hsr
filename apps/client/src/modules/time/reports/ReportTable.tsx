// apps/client/src/modules/time/reports/ReportTable.tsx
import type { ReportCellValue, ReportRow, SortAccessor, SortValue } from '@argos/types';
import SortableHeader from '../shared/SortableHeader';
import { useTableSort } from '../shared/useTableSort';

/**
 * Column names as headers a person can read.
 *
 * The underlying names are the PUBLISHED, machine-readable ones (EX-05) and
 * must not change to suit the screen — so the prettifying happens here, at the
 * last possible moment, and the CSV keeps the real names.
 */
function headerLabel(column: string): string {
  return column
    .replace(/_/g, ' ')
    .replace(/\butc\b/i, 'UTC')
    .replace(/^./, (first) => first.toUpperCase());
}

/** Columns rendered right-aligned, because they are quantities being scanned
 *  down a column rather than read across a row. */
const NUMERIC_COLUMNS = new Set([
  'duration_hours', 'total_hours', 'billable_hours', 'expected_weekly_hours',
  'paid_leave_hours', 'adjusted_expected_hours', 'utilization', 'cost_rate_snapshot',
  'labor_cost', 'billable_rate_snapshot', 'billable_amount', 'submission_version',
  'specialist_hours', 'other_hours', 'specialist_pct', 'avg_cost_rate',
  'forecast_invoice', 'cost_to_invoice_pct', 'expected_hours', 'hours_diff',
]);

const MONEY_COLUMNS = new Set([
  'cost_rate_snapshot', 'labor_cost', 'billable_rate_snapshot', 'billable_amount',
  'forecast_invoice', 'avg_cost_rate',
]);

/** Columns whose value is a 4-decimal FRACTION (e.g. 0.6234) that renders as a
 *  rounded percent (e.g. 62.3%), not a raw number. */
const PERCENT_COLUMNS = new Set(['utilization', 'specialist_pct', 'cost_to_invoice_pct']);

/**
 * One cell's text.
 *
 * Every column in PERCENT_COLUMNS is null exactly when its denominator is
 * zero, and renders as N/A rather than 0% — a week entirely consumed by paid
 * leave is not an unproductive week (design invariant I5), and the same logic
 * applies to `specialist_pct` and `cost_to_invoice_pct`: a null there means
 * the denominator was zero, which is unknown, not zero percent. It is
 * deliberately NOT capped: a 130% week (or a 130% cost-to-invoice ratio)
 * shows as 130%.
 */
function cellText(column: string, value: ReportCellValue): string {
  if (PERCENT_COLUMNS.has(column)) {
    return value === null ? 'N/A' : `${Math.round(Number(value) * 1000) / 10}%`;
  }
  if (value === null || value === undefined || value === '') return '—';
  if (MONEY_COLUMNS.has(column)) return `$${Number(value).toFixed(2)}`;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/**
 * The value one cell sorts on.
 *
 * A numeric column is coerced to a number because MySQL hands decimals back as
 * strings: `duration_hours` arrives as "9.50", and sorting those as text puts
 * 10.00 before 9.50. A null in a numeric column stays null so the hook can put
 * it last rather than treating it as zero — the same distinction `cellText`
 * makes when it renders N/A instead of 0%.
 */
function sortValue(column: string, value: ReportCellValue): SortValue {
  if (value === null || value === undefined || value === '') return null;
  if (NUMERIC_COLUMNS.has(column)) {
    const asNumber = Number(value);
    return Number.isNaN(asNumber) ? String(value) : asNumber;
  }
  return typeof value === 'boolean' ? value : String(value);
}

interface ReportTableProps {
  columns: string[];
  rows: ReportRow[];
  /**
   * The Grand Total row, exactly as the server computed it. Null when there is
   * nothing to total.
   *
   * Deliberately NOT derived here from `rows`: the CSV carries the same row,
   * and a second implementation in the browser is how a screen and its export
   * come to disagree. This component only renders what it was sent.
   */
  totals?: ReportRow | null;
}

/**
 * The result table, driven entirely by the `columns` the server sent.
 *
 * This component knows nothing about which view it is rendering or which
 * columns a caller is entitled to. A cost column absent from `columns` is
 * absent from the table — there is no per-column capability check here to get
 * wrong, and no blank column where a withheld value would be.
 */
export default function ReportTable({ columns, rows, totals = null }: ReportTableProps) {
  // Every column the server sent is sortable, so the accessor map is derived
  // from `columns` rather than listed by hand — a view that gains a column
  // gains a sortable header with it, and one whose cost columns were withheld
  // has no accessor for them to reach.
  const accessors: Record<string, SortAccessor<ReportRow>> = {};
  for (const column of columns) {
    accessors[column] = (row) => sortValue(column, row[column] ?? null);
  }
  const { sortedRows, sort, toggle } = useTableSort(rows, accessors);

  if (rows.length === 0) {
    return (
      <p className="px-3 py-6 text-sm text-gray-500 dark:text-gray-400">
        No time matches these filters.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            {columns.map((column) => (
              <SortableHeader
                key={column}
                column={column}
                label={headerLabel(column)}
                sort={sort}
                onToggle={toggle}
                align={NUMERIC_COLUMNS.has(column) ? 'right' : 'left'}
                className={`whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-600 dark:text-gray-400 ${
                  NUMERIC_COLUMNS.has(column) ? 'text-right' : 'text-left'
                }`}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row, index) => (
            <tr
              // Report rows have no natural key — they are an aggregate of
              // several tables and two views are not even entry-grain. The
              // index is the position in the CURRENT sort, so a re-sort
              // rebuilds these cells rather than moving them; that is correct
              // here because a row carries no state of its own to lose.
              key={index}
              className={index % 2 === 1 ? 'bg-gray-50 dark:bg-gray-800/50' : undefined}
            >
              {columns.map((column) => (
                <td
                  key={column}
                  className={`whitespace-nowrap px-3 py-1.5 text-gray-900 dark:text-gray-100 ${
                    NUMERIC_COLUMNS.has(column) ? 'text-right tabular-nums' : 'text-left'
                  }`}
                >
                  {cellText(column, row[column] ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {totals !== null && (
          // A `tfoot` rather than one more `tbody` row: it is a summary of the
          // table, not another record in it, and a screen reader announces it
          // as such. The heavier top border and semibold weight are what stop
          // it reading as data at a glance.
          <tfoot>
            <tr className="border-t-2 border-gray-300 font-semibold dark:border-gray-600">
              {columns.map((column) => (
                <td
                  key={column}
                  className={`whitespace-nowrap px-3 py-2 text-gray-900 dark:text-gray-100 ${
                    NUMERIC_COLUMNS.has(column) ? 'text-right tabular-nums' : 'text-left'
                  }`}
                >
                  {/* Same `cellText` as the body, so a total is formatted the
                      way the column above it is — dollars stay dollars,
                      fractions stay percentages. A column with no meaningful
                      total is null and renders as the usual em dash. */}
                  {cellText(column, totals[column] ?? null)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
