// apps/client/src/modules/time/submissions/PaymentWeeksTable.tsx
import type { PaymentPrepWeekTotal, SortAccessor } from '@argos/types';
import SortableHeader from '../shared/SortableHeader';
import { useTableSort } from '../shared/useTableSort';
import { badgeClass, cardClass } from '../shared/timeStyles';

const HEAD_CELL = 'whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-600 dark:text-gray-400';
const BODY_CELL = 'whitespace-nowrap px-3 py-1.5 text-gray-900 dark:text-gray-100';

/**
 * Renders a money amount. Same contract as the other money formatters in this module,
 * duplicated rather than imported: `undefined` means the caller was granted no
 * cost columns, so an em dash, never "$0.00".
 */
function formatMoney(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return '—';
  return `$${amount.toFixed(2)}`;
}

interface PaymentWeeksTableProps {
  weeks: PaymentPrepWeekTotal[];
  /** True when the caller was granted cost columns, gating the two money pairs. */
  showCost: boolean;
}

/**
 * Payment prep's per-week paid-versus-current comparison (Fix 1).
 *
 * Rendered for EVERY batch, not only a diverged one — a clean batch is the
 * normal case, and design D2a promises the entry-derived total is displayed
 * beside the stored figure, not only on divergence.
 *
 * Its own component rather than inline in `PaymentPrepPanel.tsx` so it can hold the
 * sort hook: the panel renders only for the payment-prep view, and a hook
 * inside a conditional branch is not a hook.
 */
export default function PaymentWeeksTable({ weeks, showCost }: PaymentWeeksTableProps) {
  // The version column sorts on the CURRENT version, not on the arrow text —
  // "3 → 5" as a string sorts next to "30 → 5".
  const accessors: Record<string, SortAccessor<PaymentPrepWeekTotal>> = {
    displayName: (week) => week.displayName,
    weekStart: (week) => week.weekStart,
    paidHours: (week) => week.paidHours,
    currentHours: (week) => week.currentHours,
    paidCostAmount: (week) => week.paidCostAmount ?? null,
    currentCostAmount: (week) => week.currentCostAmount ?? null,
    currentSubmissionVersion: (week) => week.currentSubmissionVersion,
  };
  const { sortedRows, sort, toggle } = useTableSort(weeks, accessors);

  return (
    <div className={cardClass}>
      <h2 className="px-3 pt-3 text-sm font-medium text-gray-900 dark:text-gray-100">
        As paid, and as it stands now
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700">
              <SortableHeader
                column="displayName"
                label="Team member"
                sort={sort}
                onToggle={toggle}
                className={`${HEAD_CELL} text-left`}
              />
              <SortableHeader
                column="weekStart"
                label="Week"
                sort={sort}
                onToggle={toggle}
                className={`${HEAD_CELL} text-left`}
              />
              <SortableHeader
                column="paidHours"
                label="Paid hours"
                sort={sort}
                onToggle={toggle}
                align="right"
                className={`${HEAD_CELL} text-right`}
              />
              <SortableHeader
                column="currentHours"
                label="Current hours"
                sort={sort}
                onToggle={toggle}
                align="right"
                className={`${HEAD_CELL} text-right`}
              />
              {showCost && (
                <>
                  <SortableHeader
                    column="paidCostAmount"
                    label="Paid amount"
                    sort={sort}
                    onToggle={toggle}
                    align="right"
                    className={`${HEAD_CELL} text-right`}
                  />
                  <SortableHeader
                    column="currentCostAmount"
                    label="Current amount"
                    sort={sort}
                    onToggle={toggle}
                    align="right"
                    className={`${HEAD_CELL} text-right`}
                  />
                </>
              )}
              <SortableHeader
                column="currentSubmissionVersion"
                label="Version"
                sort={sort}
                onToggle={toggle}
                className={`${HEAD_CELL} text-left`}
              />
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((week, index) => (
              <tr
                key={week.timesheetWeekId}
                className={index % 2 === 1 ? 'bg-gray-50 dark:bg-gray-800/50' : undefined}
              >
                <td className={`${BODY_CELL} text-left`}>
                  {week.displayName}
                  {week.divergedSincePayment && (
                    <span
                      className={`ml-2 ${badgeClass} bg-amber-100 text-amber-900
                               dark:bg-amber-900 dark:text-amber-100`}
                    >
                      changed since paid
                    </span>
                  )}
                </td>
                <td className={`${BODY_CELL} text-left`}>{week.weekStart}</td>
                <td className={`${BODY_CELL} text-right tabular-nums`}>
                  {week.paidHours.toFixed(2)}
                </td>
                <td className={`${BODY_CELL} text-right tabular-nums`}>
                  {week.currentHours.toFixed(2)}
                </td>
                {showCost && (
                  <>
                    <td className={`${BODY_CELL} text-right tabular-nums`}>
                      {formatMoney(week.paidCostAmount)}
                    </td>
                    <td className={`${BODY_CELL} text-right tabular-nums`}>
                      {formatMoney(week.currentCostAmount)}
                    </td>
                  </>
                )}
                <td className={`${BODY_CELL} text-left`}>
                  {week.currentSubmissionVersion !== week.submissionVersionAtLock
                    ? `${week.submissionVersionAtLock} → ${week.currentSubmissionVersion}`
                    : String(week.submissionVersionAtLock)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
