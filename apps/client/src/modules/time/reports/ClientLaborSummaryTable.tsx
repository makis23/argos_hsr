// apps/client/src/modules/time/reports/ClientLaborSummaryTable.tsx
import type { ReportClientTotal, SortAccessor } from '@argos/types';
import SortableHeader from '../shared/SortableHeader';
import { useTableSort } from '../shared/useTableSort';
import { cardClass } from '../shared/timeStyles';

const HEAD_CELL = 'whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-600 dark:text-gray-400';
const BODY_CELL = 'whitespace-nowrap px-3 py-1.5 text-gray-900 dark:text-gray-100';

/** Same contract as `Reports.tsx`'s `formatMoney`: `undefined`/null is an em
 *  dash, because 0 is a real amount and must not stand in for "not allowed". */
function formatMoney(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—';
  return `$${amount.toFixed(2)}`;
}

interface ClientLaborSummaryTableProps {
  rows: ReportClientTotal[];
  showLaborCost: boolean;
  showBillableAmount: boolean;
}

/**
 * Client labor's per-client roll-up (Fix 4, design §2).
 *
 * Computed server-side from the rows already read; the server's own ordering
 * is the table's default, and the third click on any header returns to it.
 * Money columns appear only when the caller was granted cost columns.
 */
export default function ClientLaborSummaryTable({
  rows,
  showLaborCost,
  showBillableAmount,
}: ClientLaborSummaryTableProps) {
  const accessors: Record<string, SortAccessor<ReportClientTotal>> = {
    clientName: (row) => row.clientName,
    hours: (row) => row.hours,
    laborCost: (row) => row.laborCost,
    billableAmount: (row) => row.billableAmount,
  };
  const { sortedRows, sort, toggle } = useTableSort(rows, accessors);

  return (
    <div className={cardClass}>
      <h2 className="px-3 pt-3 text-sm font-medium text-gray-900 dark:text-gray-100">By client</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700">
              <SortableHeader
                column="clientName"
                label="Client"
                sort={sort}
                onToggle={toggle}
                className={`${HEAD_CELL} text-left`}
              />
              <SortableHeader
                column="hours"
                label="Hours"
                sort={sort}
                onToggle={toggle}
                align="right"
                className={`${HEAD_CELL} text-right`}
              />
              {showLaborCost && (
                <SortableHeader
                  column="laborCost"
                  label="Labor cost"
                  sort={sort}
                  onToggle={toggle}
                  align="right"
                  className={`${HEAD_CELL} text-right`}
                />
              )}
              {showBillableAmount && (
                <SortableHeader
                  column="billableAmount"
                  label="Billable amount"
                  sort={sort}
                  onToggle={toggle}
                  align="right"
                  className={`${HEAD_CELL} text-right`}
                />
              )}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row, index) => (
              <tr
                key={row.clientRecordId}
                className={index % 2 === 1 ? 'bg-gray-50 dark:bg-gray-800/50' : undefined}
              >
                <td className={`${BODY_CELL} text-left`}>{row.clientName ?? '—'}</td>
                <td className={`${BODY_CELL} text-right tabular-nums`}>{row.hours.toFixed(2)}</td>
                {showLaborCost && (
                  <td className={`${BODY_CELL} text-right tabular-nums`}>
                    {formatMoney(row.laborCost)}
                  </td>
                )}
                {showBillableAmount && (
                  <td className={`${BODY_CELL} text-right tabular-nums`}>
                    {formatMoney(row.billableAmount)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
