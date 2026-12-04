// apps/client/src/modules/time/weekly/WeekTotals.tsx
import type { WeekCategoryTotal, WeekClientTotal } from '@argos/types';
import { cardClass, labelClass } from '../shared/timeStyles';

interface WeekTotalsProps {
  byClient: WeekClientTotal[];
  byCategory: WeekCategoryTotal[];
}

function formatTotal(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * The "where did the hours go" breakdown on the review-and-submit screen.
 *
 * Purely presentational — both lists arrive fully computed on `WeekView`
 * (`byClient`, `byCategory`), so this component owns no state and issues no
 * requests. Kept as two side-by-side lists rather than a single client-by-
 * category matrix because that is the shape the server already sends: the two
 * groupings answer different questions ("which clients" vs "which kind of
 * work"), not a cross of both.
 */
export default function WeekTotals({ byClient, byCategory }: WeekTotalsProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className={`${cardClass} p-3`}>
        <h3 className={`${labelClass} mb-2 uppercase tracking-wide`}>By client</h3>
        {byClient.length === 0
          ? <p className="text-sm text-gray-500 dark:text-gray-400">No time recorded.</p>
          : (
            <ul className="space-y-1">
              {byClient.map((row) => (
                <li
                  key={row.clientRecordId ?? 'unassigned'}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span className="truncate text-gray-900 dark:text-gray-100">
                    {row.clientName ?? 'Unassigned'}
                  </span>
                  <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-300">
                    {formatTotal(row.totalMinutes)}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </div>

      <div className={`${cardClass} p-3`}>
        <h3 className={`${labelClass} mb-2 uppercase tracking-wide`}>By category</h3>
        {byCategory.length === 0
          ? <p className="text-sm text-gray-500 dark:text-gray-400">No time recorded.</p>
          : (
            <ul className="space-y-1">
              {byCategory.map((row) => (
                <li key={row.categoryId} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate text-gray-900 dark:text-gray-100">
                    {row.categoryDisplayName}
                  </span>
                  <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-300">
                    {formatTotal(row.totalMinutes)}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
