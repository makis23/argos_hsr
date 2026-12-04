// apps/client/src/modules/clients/client-forecasts/components/ForecastTable.tsx
import type { ForecastListRow } from '@argos/types';

/** `forecastMonth` is 'YYYY-MM-DD'; rendered as e.g. "Jul 2026". */
function formatMonth(forecastMonth: string): string {
  const [year, month] = forecastMonth.split('-').map(Number);
  const date = new Date(year!, (month ?? 1) - 1, 1);
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

function formatAmount(amount: number): string {
  return amount.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
}

/** 'YYYY-MM-DD' rendered as e.g. "Jul 15, 2026". Parsed as local components so
 *  it never shifts a day from timezone conversion. */
function formatLoadedOn(recordedOn: string): string {
  const [year, month, day] = recordedOn.split('-').map(Number);
  const date = new Date(year!, (month ?? 1) - 1, day ?? 1);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

interface ForecastTableProps {
  rows: ForecastListRow[];
  totalAmount: number;
  showSuperseded: boolean;
}

/**
 * Its own small table rather than the Time Tracking `ReportTable`: that
 * component's money/percent formatting maps are keyed to time-report column
 * names, and this page's columns and placeholder-row rule don't fit that shape.
 */
export default function ForecastTable({ rows, totalAmount, showSuperseded }: ForecastTableProps) {
  if (rows.length === 0) {
    return (
      <p className="px-3 py-6 text-sm text-gray-500 dark:text-gray-400">
        No clients match these filters.
      </p>
    );
  }

  const columnCount = showSuperseded ? 9 : 8;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Client</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Status</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Month</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Service</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-text-caption">Website</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-right text-xs font-medium text-gray-600 dark:text-gray-400">Amount</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Loaded on</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">Loaded by</th>
            {showSuperseded && (
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-400">State</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            // A row with `forecastMonth === null` is a placeholder: this
            // client has no forecast matching the filter. This is the point
            // of the page, not an edge case — it must read unmistakably as
            // missing data, never as zero.
            const isPlaceholder = row.forecastMonth === null;

            // EVERY cell states its own light/dark colour pair. Relying on an
            // inherited colour is what made Month, Service, Amount, Loaded on
            // and Loaded by unreadable in dark mode: this page sets no body
            // text colour, so those cells fell back to the app shell's
            // light-mode default, which has no dark counterpart.
            // `time/reports/ReportTable.tsx` sets a pair on every cell for the
            // same reason.
            //
            // On a placeholder row both roles collapse to the muted pair, so
            // the WHOLE row reads as missing data — previously the client name
            // and status kept their normal colours and only the empty cells
            // looked muted, which is not what D6 asks for.
            const cell = 'whitespace-nowrap px-3 py-1.5';
            const primary = isPlaceholder
              ? 'text-gray-500 dark:text-gray-400'
              : 'text-gray-900 dark:text-gray-100';
            const secondary = isPlaceholder
              ? 'text-gray-500 dark:text-gray-400'
              : 'text-gray-700 dark:text-gray-300';

            return (
              <tr
                key={`${row.clientRecordId}-${row.forecastMonth ?? 'none'}-${row.service ?? 'none'}-${row.websiteId ?? 'none'}-${index}`}
                className={isPlaceholder
                  ? 'italic text-gray-500 dark:text-gray-400'
                  : (index % 2 === 1 ? 'bg-gray-50 dark:bg-gray-800/50' : undefined)}
              >
                <td className={`${cell} ${primary}`}>
                  {row.clientName}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {row.clientStatus}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {row.forecastMonth !== null ? formatMonth(row.forecastMonth) : ''}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {row.service ?? ''}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {/* Website 0 is a client-level row from before forecasts were per website. */}
                  {row.websiteName ?? (row.websiteId === 0 ? 'Client-level' : '')}
                </td>
                <td className={`${cell} ${primary} text-right tabular-nums`}>
                  {isPlaceholder ? 'No forecast data' : formatAmount(row.amount ?? 0)}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {row.recordedOn !== null ? formatLoadedOn(row.recordedOn) : ''}
                </td>
                <td className={`${cell} ${secondary}`}>
                  {row.recordedByName ?? ''}
                </td>
                {showSuperseded && (
                  <td className={`${cell} ${secondary}`}>
                    {isPlaceholder ? '' : (row.isCurrent ? 'Current' : 'Superseded')}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          {/* Total lands under the Amount column specifically (D6): the
              other columns (Loaded on/by, State) describe individual loads
              and have no meaningful sum. */}
          <tr className="border-t-2 border-gray-300 font-semibold text-gray-900 dark:border-gray-600 dark:text-gray-100">
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" colSpan={5}>
              {showSuperseded ? 'Total (current loads)' : 'Total'}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {formatAmount(totalAmount)}
            </td>
            <td className="whitespace-nowrap px-3 py-2" colSpan={columnCount - 6} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
