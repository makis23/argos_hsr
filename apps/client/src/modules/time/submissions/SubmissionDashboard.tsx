// apps/client/src/modules/time/submissions/SubmissionDashboard.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WeekOutstandingRow, SortAccessor } from '@argos/types';
import {
  AlertCircle, AlertTriangle, CalendarClock, ClipboardList, History, Lock,
  Repeat, RotateCcw, Send, TrendingUp, Wallet,
} from 'lucide-react';
import { getJson } from '../apiClient';
import DayPicker from '../daily/DayPicker';
import ForceSubmitDialog from './ForceSubmitDialog';
import PaymentBatchDialog from './PaymentBatchDialog';
import PaymentPrepPanel from './PaymentPrepPanel';
import ReopenDialog from './ReopenDialog';
import {
  badgeClass, cardClass, primaryButtonClass, secondaryButtonClass,
} from '../shared/timeStyles';
import SortableHeader from '../shared/SortableHeader';
import { useTableSort } from '../shared/useTableSort';

/** A LocalDate shifted by whole days, using UTC purely as a calendar substrate
 *  so the arithmetic cannot be shifted by a DST transition. Duplicated from
 *  `weekly/WeeklyView.tsx` (itself duplicated from `daily/DailyLog.tsx`) rather
 *  than imported: the module boundary runs through `daily/`/`weekly/`, and this
 *  screen is free to change its own date handling without touching either. */
function shiftDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1, d! + days));
  return shifted.toISOString().slice(0, 10);
}

/** The browser's own local calendar date, used only to seed the initial
 *  range before an admin has picked one. Same reasoning `WeeklyView` gives for
 *  its own `todayLocalDate`: a boundary only moves for someone within hours of
 *  midnight, and any later navigation goes through explicit picker input. */
function todayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Built from the string's own components, never parsed as an instant — the
 *  same hazard `DayPicker.tsx` and `WeeklyView.tsx` document. */
function formatDayLabel(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Renders a labor-cost amount. `null` means the caller may not see cost — a
 * dash, never "$0.00" — because $0.00 is a real (if unusual) amount and
 * conflating the two would tell an admin a week cost nothing when in fact
 * they were simply not allowed to know (see `WeekOutstandingRow.laborCost`'s
 * own doc comment in packages/types).
 */
function formatCost(laborCost: number | null): string {
  if (laborCost === null) return '—';
  return `$${laborCost.toFixed(2)}`;
}

interface StatusMeta {
  label: string;
  className: string;
  icon: typeof Send;
}

/** One legible presentation per `TimesheetWeekStatus`, so the four states are
 *  told apart by colour AND icon AND label rather than only one of the three —
 *  the dashboard's whole job is admins scanning many rows at a glance. */
function statusMeta(status: WeekOutstandingRow['status']): StatusMeta {
  switch (status) {
    case 'open':
      return {
        label: 'Not submitted',
        className: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
        icon: ClipboardList,
      };
    case 'submitted':
      return {
        label: 'Submitted',
        className: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
        icon: Send,
      };
    case 'resubmission_required':
      return {
        label: 'Resubmission required',
        className: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
        icon: AlertTriangle,
      };
    case 'payment_locked':
      return {
        label: 'Payment locked',
        className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
        icon: Lock,
      };
  }
}

function rowKey(row: WeekOutstandingRow): string {
  return `${row.profileId}|${row.weekStart}`;
}

/**
 * The submission dashboard (TS-08, §5.4-§5.5): every profile's every week in
 * a chosen period, with status, hours, version and exception flags, plus the
 * entry point into locking a pay period for payment.
 *
 * This is the one screen in the module that can LOCK weeks against further
 * editing (via `PaymentBatchDialog`) and REOPEN a locked week (via
 * `ReopenDialog`) — both consequential, both gated server-side on
 * `canLockPayment`, and both built to show what they are about to do before
 * doing it rather than after.
 *
 * The Payment preparation tab is the payment-prep report for one batch and
 * its exports (entry CSV, QBO bills), moved here from Reports so a batch is
 * created, reviewed and exported in one place.
 *
 * D2 (TS-12, HM-08): imported Harvest history must never generate an
 * outstanding-submission task. `isHistorical` rows stay VISIBLE in the table
 * — an admin scanning a member's history should see the whole shape of it —
 * but they are visually muted, offered no actions, and excluded from every
 * count below, filter or no filter.
 */
export default function SubmissionDashboard() {
  const [from, setFrom] = useState(() => shiftDate(todayLocalDate(), -55));
  const [to, setTo] = useState(() => todayLocalDate());
  const [pendingFrom, setPendingFrom] = useState(from);
  const [pendingTo, setPendingTo] = useState(to);
  const [rows, setRows] = useState<WeekOutstandingRow[]>([]);
  const [hideHistorical, setHideHistorical] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reopening, setReopening] = useState<WeekOutstandingRow | null>(null);
  const [forceSubmitting, setForceSubmitting] = useState<WeekOutstandingRow | null>(null);
  const [showBatchDialog, setShowBatchDialog] = useState(false);
  const [tab, setTab] = useState<'weeks' | 'payment'>('weeks');
  // Bumped after a batch is created so the payment tab reloads its batch list.
  const [batchesVersion, setBatchesVersion] = useState(0);

  const load = useCallback(async (rangeFrom: string, rangeTo: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getJson<WeekOutstandingRow[]>(
        `/weeks/outstanding?from=${rangeFrom}&to=${rangeTo}`,
      );
      setRows(data);
    } catch (err) {
      setRows([]);
      setError(err instanceof Error ? err.message : 'Failed to load submissions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(from, to);
    // Deliberately scoped to the applied range only — `pendingFrom`/`pendingTo`
    // change on every keystroke in the pickers and must NOT trigger a fetch
    // until "Apply" commits them, or a mid-edit date would fire a doomed
    // request (e.g. an incomplete or out-of-order pair).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  function applyRange() {
    setFrom(pendingFrom);
    setTo(pendingTo);
  }

  // The screen's default order — newest week first, then name — kept as the
  // order handed to the sort hook rather than as a starting sort state, so the
  // third click on any header comes back to exactly this and not to whatever
  // order the endpoint happened to return.
  //
  // Filtering and ordering share one memo because `.filter` returns a fresh
  // array every render: as two steps, the filtered array's new identity would
  // bust the sort's memo on every render and re-sort the whole list for
  // nothing.
  const defaultOrderedRows = useMemo(() => {
    const visible = hideHistorical ? rows.filter((row) => !row.isHistorical) : rows;
    return [...visible].sort((a, b) => (
      b.weekStart.localeCompare(a.weekStart) || a.displayName.localeCompare(b.displayName)
    ));
  }, [rows, hideHistorical]);

  const accessors: Record<string, SortAccessor<WeekOutstandingRow>> = {
    displayName: (row) => row.displayName,
    weekStart: (row) => row.weekStart,
    // The status label as it reads on screen, not the raw enum or a
    // workflow rank: a person clicking Status is grouping the rows they can
    // see, and 'resubmission_required' sorting under R while the badge says
    // "Resubmission required" would be the same thing by luck, not design.
    status: (row) => statusMeta(row.status).label,
    submissionVersion: (row) => row.submissionVersion,
    totalMinutes: (row) => row.totalMinutes,
    laborCost: (row) => row.laborCost,
    // How many exception flags the week carries, so sorting Flags descending
    // brings the weeks that need a look to the top. Counting is the only
    // ordering that means anything here — the flags are three independent
    // booleans with no rank between them.
    exceptions: (row) => (
      Number(row.exceptions.hasLongEntry)
      + Number(row.exceptions.isHighWeek)
      + Number(row.exceptions.hasOverCapDay)
    ),
  };
  const { sortedRows, sort, toggle } = useTableSort(defaultOrderedRows, accessors);

  // The whole point of D2: historical rows are never counted as outstanding,
  // submitted, or locked "tasks" — they are imported history, not something
  // anyone did or needs to do anything about.
  const outstandingCount = rows.filter(
    (row) => !row.isHistorical && (row.status === 'open' || row.status === 'resubmission_required'),
  ).length;
  const submittedCount = rows.filter((row) => !row.isHistorical && row.status === 'submitted').length;
  const lockedCount = rows.filter((row) => !row.isHistorical && row.status === 'payment_locked').length;
  const historicalCount = rows.filter((row) => row.isHistorical).length;

  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-[#346ED9] dark:text-[#4A88FB]" />
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Submissions &amp; Payment</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowBatchDialog(true)}
          className={primaryButtonClass}
        >
          <Wallet className="h-4 w-4" />
          New payment batch
        </button>
      </div>

      <div className="flex gap-1" role="tablist">
        {([['weeks', 'Weeks'], ['payment', 'Payment preparation']] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={tab === key ? primaryButtonClass : secondaryButtonClass}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'payment' && <PaymentPrepPanel refreshKey={batchesVersion} />}

      {tab === 'weeks' && (<>
        <div className={`${cardClass} flex flex-wrap items-end gap-3 p-3`}>
          <div className="flex items-center gap-1">
            <DayPicker value={pendingFrom} onChange={setPendingFrom} disabled={loading} />
            <span className="text-sm text-gray-500 dark:text-gray-400">to</span>
            <DayPicker value={pendingTo} onChange={setPendingTo} disabled={loading} />
          </div>
          <button type="button" onClick={applyRange} disabled={loading} className={secondaryButtonClass}>
            Apply
          </button>
          <label className="flex items-center gap-1 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={hideHistorical}
              onChange={(event) => setHideHistorical(event.target.checked)}
              className="rounded border-gray-300 text-[#346ED9] focus:outline-none focus:ring-2 focus:ring-[#346ED9] dark:border-gray-600 dark:focus:ring-[#4A88FB]"
            />
            Hide historical weeks
          </label>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <span className={`${badgeClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200`}>
            {outstandingCount} outstanding
          </span>
          <span className={`${badgeClass} bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200`}>
            {submittedCount} submitted
          </span>
          <span className={`${badgeClass} bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200`}>
            {lockedCount} locked
          </span>
          {historicalCount > 0 && (
            <span
              className={`${badgeClass} bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400`}
              title="Imported history before each member's tracking start date. Never counted as outstanding."
            >
              <History className="mr-1 h-3 w-3" />
              {historicalCount} historical (excluded)
            </span>
          )}
        </div>

        <div className={`${cardClass} overflow-x-auto`}>
          {/* No declared floor: 860px was 2.3x a 375px viewport and forced a
              scroll even when the content did not need one. The wrapper's
              `overflow-x-auto` still handles whatever width the cells demand. */}
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500 dark:border-gray-700 dark:text-gray-400">
              <tr>
                <SortableHeader
                  column="displayName"
                  label="Member"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="weekStart"
                  label="Week"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="status"
                  label="Status"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="submissionVersion"
                  label="Version"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="totalMinutes"
                  label="Hours"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="laborCost"
                  label="Cost"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                <SortableHeader
                  column="exceptions"
                  label="Flags"
                  sort={sort}
                  onToggle={toggle}
                  className="whitespace-nowrap px-3 py-2"
                />
                {/* Not sortable: a column of buttons has no order. */}
                <th className="whitespace-nowrap px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading
                ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
                      Loading…
                    </td>
                  </tr>
                )
                : sortedRows.length === 0
                  ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
                        No weeks in this range.
                      </td>
                    </tr>
                  )
                  : sortedRows.map((row) => {
                    const meta = statusMeta(row.status);
                    const StatusIcon = meta.icon;
                    return (
                      <tr
                        key={rowKey(row)}
                        className={`border-b border-gray-100 last:border-b-0 dark:border-gray-800 ${
                          row.isHistorical ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="whitespace-nowrap px-3 py-2 text-gray-900 dark:text-gray-100">{row.displayName}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-700 dark:text-gray-300">
                          <div className="flex items-center gap-1">
                            {formatDayLabel(row.weekStart)}
                            {row.isHistorical && (
                              <span
                                className={`${badgeClass} bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400`}
                                title="Imported history from before this member's tracking start date. Not an outstanding task."
                              >
                                <History className="mr-1 h-3 w-3" />
                                History
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={`${badgeClass} ${meta.className}`}>
                              <StatusIcon className="mr-1 h-3 w-3" />
                              {meta.label}
                            </span>
                            {/* A reopened week returns to 'submitted' — re-payable —
                                and `payment_batch_week`'s primary key does not stop
                                a second batch from paying it again. This is the
                                only signal on this screen that it was paid before
                                (see `WeekOutstandingRow.previouslyLockedInBatch`'s
                                doc comment in packages/types). Shown only while the
                                week is 'submitted': once it is locked again the row
                                already reads as locked, and while it is open or
                                needs resubmission a new batch would not touch it. */}
                            {row.status === 'submitted' && row.previouslyLockedInBatch && (
                              <span
                                className={`${badgeClass} bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200`}
                                title="This week was locked in a payment batch before and was reopened since. It is submitted again, and a new payment batch would pay it a second time."
                              >
                                <Repeat className="mr-1 h-3 w-3" />
                                Paid before
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-700 dark:text-gray-300">
                          {/* `open` has no `timesheet_week` row, so its version is
                              null — rendered as a dash, never "Version 0" or
                              "Version null". */}
                          {row.submissionVersion === null ? '—' : `v${row.submissionVersion}`}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-700 dark:text-gray-300">
                          {formatHours(row.totalMinutes)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-700 dark:text-gray-300">
                          {formatCost(row.laborCost)}
                          {!row.isPaidHourly && (
                            <span className="ml-1 text-xs text-gray-400 dark:text-gray-500">(salaried)</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <div className="flex gap-1">
                            {row.exceptions.hasLongEntry && (
                              <span title="Long entry">
                                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                              </span>
                            )}
                            {row.exceptions.isHighWeek && (
                              <span title="High week">
                                <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                              </span>
                            )}
                            {row.exceptions.hasOverCapDay && (
                              <span title="Over-cap day">
                                <CalendarClock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {/* Reopen only ever makes sense for a locked week, and
                              Force submit only for a week the member has not
                              (or no longer has) submitted — the remaining state
                              ('submitted') has nothing actionable here, and a
                              historical row is never actionable regardless of
                              status (D2). */}
                          {!row.isHistorical && row.status === 'payment_locked' && (
                            <button
                              type="button"
                              onClick={() => setReopening(row)}
                              className={secondaryButtonClass}
                            >
                              <RotateCcw className="h-4 w-4" />
                              Reopen
                            </button>
                          )}
                          {!row.isHistorical
                            && (row.status === 'open' || row.status === 'resubmission_required') && (
                            <button
                              type="button"
                              onClick={() => setForceSubmitting(row)}
                              className={secondaryButtonClass}
                            >
                              <Send className="h-4 w-4" />
                              Force submit
                            </button>
                          )}
                          {(row.isHistorical || row.status === 'submitted') && (
                            <span className="text-gray-300 dark:text-gray-700">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      </>)}

      {reopening && (
        <ReopenDialog
          row={reopening}
          onClose={() => setReopening(null)}
          onDone={async () => { setReopening(null); await load(from, to); }}
        />
      )}

      {forceSubmitting && (
        <ForceSubmitDialog
          row={forceSubmitting}
          onClose={() => setForceSubmitting(null)}
          onDone={async () => { setForceSubmitting(null); await load(from, to); }}
        />
      )}

      {showBatchDialog && (
        <PaymentBatchDialog
          onClose={() => setShowBatchDialog(false)}
          onDone={async () => {
            setShowBatchDialog(false);
            setBatchesVersion((version) => version + 1);
            await load(from, to);
          }}
        />
      )}
    </div>
  );
}
